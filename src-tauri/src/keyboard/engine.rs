//! Key press engine. Generic over [`KeyboardInput`] so tests can use a fake device.
//!
//! Ownership rule: every key-down that succeeds is recorded in `held`. Keys are
//! released only by popping that list, so each key is released exactly once and
//! in reverse press order, on every exit path (completion, stop, or error).

use super::combo::{KeyCombo, Modifier, PrimaryKey};
use crate::clicker::engine::{interruptible_sleep_checked, RunOutcome, RunStats};
use crate::input::InputError;
use std::sync::atomic::AtomicBool;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

/// One physical key the engine can press or release.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeyRef {
    Modifier(Modifier),
    Primary(PrimaryKey),
}

/// Device abstraction for keyboard events. The enigo adapter implements this.
pub trait KeyboardInput: Send {
    fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError>;
    fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError>;
    /// Checked during a hold so a lost target releases the key instead of holding it in
    /// whatever window is now focused. Fakes and unlocked devices accept by default.
    fn check_hold(&self) -> Result<(), InputError> {
        Ok(())
    }
}

/// What the Key Presser should do. Times are in milliseconds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PressPlan {
    pub combo: KeyCombo,
    pub hold_ms: u64,
    pub interval_ms: u64,
    pub start_delay_ms: u64,
    /// `None` runs until stopped.
    pub repeat_count: Option<u64>,
}

/// Keys the engine has pressed but not yet released, in press order.
#[derive(Default)]
struct Held {
    keys: Vec<KeyRef>,
}

impl Held {
    /// Releases every held key in reverse order. Each key is popped before its
    /// release is sent, so it can never be released twice. Returns the first error,
    /// but still attempts every remaining release.
    fn release_all(&mut self, input: &mut dyn KeyboardInput) -> Result<(), InputError> {
        let mut first_error = None;
        while let Some(key) = self.keys.pop() {
            if let Err(e) = input.key_up(&key) {
                first_error.get_or_insert(e);
            }
        }
        match first_error {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }
}

/// Presses the combination once: modifiers down, primary down, hold, primary up,
/// modifiers up in reverse. Returns `Ok(false)` if stopped during the hold.
fn press_once(
    input: &mut dyn KeyboardInput,
    plan: &PressPlan,
    held: &mut Held,
    stop: &AtomicBool,
) -> Result<bool, InputError> {
    // Press in order, recording each success so a later failure still releases it.
    for m in &plan.combo.modifiers {
        press_key(input, KeyRef::Modifier(*m), held)?;
    }
    press_key(input, KeyRef::Primary(plan.combo.key.clone()), held)?;

    let completed = interruptible_sleep_checked(Duration::from_millis(plan.hold_ms), stop, || {
        input.check_hold()
    })?;
    // Release the primary first, then modifiers in reverse, whatever happened.
    held.release_all(input)?;
    Ok(completed)
}

/// Presses one key and records it as held only after the device confirms the press.
fn press_key(
    input: &mut dyn KeyboardInput,
    key: KeyRef,
    held: &mut Held,
) -> Result<(), InputError> {
    input.key_down(&key)?;
    held.keys.push(key);
    Ok(())
}

/// Runs the press loop until the count is reached, stop is requested, or an input error occurs.
/// All keys are released before this returns.
pub fn run_presses(
    input: &mut dyn KeyboardInput,
    plan: &PressPlan,
    stop: &Arc<AtomicBool>,
) -> RunOutcome {
    let mut stats = RunStats::default();
    let mut held = Held::default();

    match interruptible_sleep_checked(Duration::from_millis(plan.start_delay_ms), stop, || {
        input.check_hold()
    }) {
        Ok(true) => {}
        Ok(false) => return RunOutcome::Stopped(stats),
        Err(e) => {
            stats.failed_clicks += 1;
            return RunOutcome::Failed {
                stats,
                message: e.to_string(),
            };
        }
    }

    let mut attempted: u64 = 0;
    loop {
        if stop.load(Ordering::Relaxed) {
            return RunOutcome::Stopped(stats);
        }
        if plan.repeat_count.is_some_and(|limit| attempted >= limit) {
            return RunOutcome::Completed(stats);
        }
        attempted += 1;

        match press_once(input, plan, &mut held, stop) {
            Ok(true) => stats.successful_clicks += 1,
            Ok(false) => return RunOutcome::Stopped(stats),
            Err(e) => {
                stats.failed_clicks += 1;
                // Release anything still held before reporting the failure.
                let _ = held.release_all(input);
                return RunOutcome::Failed {
                    stats,
                    message: e.to_string(),
                };
            }
        }

        match interruptible_sleep_checked(Duration::from_millis(plan.interval_ms), stop, || {
            input.check_hold()
        }) {
            Ok(true) => {}
            Ok(false) => return RunOutcome::Stopped(stats),
            Err(e) => {
                stats.failed_clicks += 1;
                let _ = held.release_all(input);
                return RunOutcome::Failed {
                    stats,
                    message: e.to_string(),
                };
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keyboard::combo::KeyCombo;
    use std::sync::atomic::AtomicBool;
    use std::sync::Arc;

    /// Records every event. `fail_on` makes the nth key-down (0-based) fail.
    #[derive(Default)]
    struct FakeKeys {
        log: Vec<String>,
        downs: usize,
        fail_on: Option<usize>,
    }

    fn name(key: &KeyRef) -> String {
        match key {
            KeyRef::Modifier(m) => format!("{m:?}"),
            KeyRef::Primary(p) => format!("{p:?}"),
        }
    }

    impl KeyboardInput for FakeKeys {
        fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
            let index = self.downs;
            self.downs += 1;
            if self.fail_on == Some(index) {
                return Err(InputError::Send("boom".into()));
            }
            self.log.push(format!("down {}", name(key)));
            Ok(())
        }
        fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.log.push(format!("up {}", name(key)));
            Ok(())
        }
    }

    fn plan(combo: &str, count: Option<u64>) -> PressPlan {
        PressPlan {
            combo: KeyCombo::parse(combo).unwrap(),
            hold_ms: 0,
            interval_ms: 10,
            start_delay_ms: 0,
            repeat_count: count,
        }
    }

    fn no_stop() -> Arc<AtomicBool> {
        Arc::new(AtomicBool::new(false))
    }

    #[test]
    fn single_key_press_is_down_then_up() {
        let mut keys = FakeKeys::default();
        let out = run_presses(&mut keys, &plan("e", Some(1)), &no_stop());
        assert!(matches!(out, RunOutcome::Completed(s) if s.successful_clicks == 1));
        assert_eq!(keys.log, vec!["down Char('e')", "up Char('e')"]);
    }

    #[test]
    fn modifiers_press_first_and_release_in_reverse() {
        let mut keys = FakeKeys::default();
        run_presses(&mut keys, &plan("Ctrl+Shift+s", Some(1)), &no_stop());
        assert_eq!(
            keys.log,
            vec![
                "down Ctrl",
                "down Shift",
                "down Char('s')",
                "up Char('s')",
                "up Shift",
                "up Ctrl",
            ]
        );
    }

    #[test]
    fn fixed_count_presses_exact_number_of_times() {
        let mut keys = FakeKeys::default();
        let out = run_presses(&mut keys, &plan("f5", Some(3)), &no_stop());
        assert!(matches!(out, RunOutcome::Completed(s) if s.successful_clicks == 3));
        assert_eq!(keys.log.iter().filter(|l| l.starts_with("down")).count(), 3);
    }

    #[test]
    fn failed_modifier_press_releases_nothing_extra_and_reports_failure() {
        // Ctrl goes down, then the primary key-down fails. Ctrl must be released.
        let mut keys = FakeKeys {
            fail_on: Some(1),
            ..Default::default()
        };
        let out = run_presses(&mut keys, &plan("Ctrl+e", Some(5)), &no_stop());
        assert!(matches!(out, RunOutcome::Failed { .. }));
        assert_eq!(keys.log, vec!["down Ctrl", "up Ctrl"]);
    }

    #[test]
    fn stop_during_hold_releases_every_key() {
        let mut keys = FakeKeys::default();
        let stop = no_stop();
        let mut p = plan("Shift+a", None);
        p.hold_ms = 5_000;
        let stopper = {
            let stop = Arc::clone(&stop);
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(50));
                stop.store(true, Ordering::Relaxed);
            })
        };
        let started = std::time::Instant::now();
        let out = run_presses(&mut keys, &p, &stop);
        stopper.join().unwrap();
        assert!(matches!(out, RunOutcome::Stopped(_)));
        assert!(
            started.elapsed() < Duration::from_millis(1_000),
            "stop was not prompt"
        );
        assert_eq!(
            keys.log,
            vec!["down Shift", "down Char('a')", "up Char('a')", "up Shift"]
        );
    }

    #[test]
    fn keys_are_never_released_twice() {
        let mut keys = FakeKeys::default();
        run_presses(&mut keys, &plan("Ctrl+Alt+x", Some(2)), &no_stop());
        let ups = keys.log.iter().filter(|l| l.starts_with("up")).count();
        let downs = keys.log.iter().filter(|l| l.starts_with("down")).count();
        assert_eq!(ups, downs);
    }
}
