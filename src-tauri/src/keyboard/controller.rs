//! Owns the single background key-press run. Mirrors the clicker controller:
//! start and stop are non-blocking, and the input lease is held for the whole run.

use super::engine::{run_presses, KeyboardInput, PressPlan};
use crate::clicker::controller::ClickerStatus;
use crate::clicker::engine::{RunOutcome, RunStats};
use crate::input::lease::{InputLease, LeaseGuard, Owner};
use crate::input::safety::{InputSafety, SafetyAction};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Creates a keyboard device on demand. Lets tests inject a fake.
pub type KeyboardFactory = Box<dyn Fn() -> Result<Box<dyn KeyboardInput>, String> + Send + Sync>;

struct ActiveRun {
    stop: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

pub struct KeyPresserController {
    factory: KeyboardFactory,
    lease: InputLease,
    state: Arc<Mutex<ClickerStatus>>,
    active: Mutex<Option<ActiveRun>>,
    safety: InputSafety,
}

impl KeyPresserController {
    pub fn new(factory: KeyboardFactory, lease: InputLease) -> Self {
        Self {
            factory,
            lease,
            state: Arc::new(Mutex::new(ClickerStatus::Idle)),
            active: Mutex::new(None),
            safety: InputSafety::unlocked(),
        }
    }

    pub fn with_safety(mut self, safety: InputSafety) -> Self {
        self.safety = safety;
        self
    }

    pub fn status(&self) -> ClickerStatus {
        self.state.lock().expect("status lock poisoned").clone()
    }

    /// Starts a run on a worker thread. Returns an error if the lease is held by another automation.
    pub fn start(&self, plan: PressPlan) -> Result<(), String> {
        let mut active = self.active.lock().expect("active lock poisoned");
        if let Some(run) = active.as_ref() {
            if !run.handle.is_finished() {
                return Err("The Key Presser is already running.".into());
            }
        }
        if let Some(old) = active.take() {
            let _ = old.handle.join();
        }

        // A locked target must already be valid and foreground; otherwise nothing starts.
        self.safety.begin_run();
        self.safety.preflight(SafetyAction::Key)?;

        // Take the lease before flipping state, so a rejected start leaves status untouched.
        let guard: LeaseGuard = self
            .lease
            .acquire(Owner::KeyPresser)
            .map_err(|e| e.to_string())?;

        *self.state.lock().expect("status lock poisoned") = ClickerStatus::Running;

        let stop = Arc::new(AtomicBool::new(false));
        let stop_for_thread = Arc::clone(&stop);
        let state = Arc::clone(&self.state);
        let factory_result = (self.factory)();

        let handle = thread::Builder::new()
            .name("key-presser".into())
            .spawn(move || {
                // The guard lives on the worker, so the lease is released when the run ends,
                // including when the worker panics.
                let _guard = guard;
                let outcome = match factory_result {
                    Ok(mut input) => run_presses(input.as_mut(), &plan, &stop_for_thread),
                    Err(message) => RunOutcome::Failed {
                        stats: RunStats::default(),
                        message,
                    },
                };
                let next = match outcome {
                    RunOutcome::Completed(stats) => ClickerStatus::Finished { stats },
                    RunOutcome::Stopped(stats) => ClickerStatus::Stopped { stats },
                    RunOutcome::Failed { stats, message } => {
                        ClickerStatus::Error { stats, message }
                    }
                };
                *state.lock().expect("status lock poisoned") = next;
            })
            .map_err(|e| format!("Could not start the Key Presser thread: {e}"))?;

        *active = Some(ActiveRun { stop, handle });
        Ok(())
    }

    /// Requests cancellation. Returns immediately; the worker stops within one poll slice.
    pub fn stop(&self) {
        let active = self.active.lock().expect("active lock poisoned");
        if let Some(run) = active.as_ref() {
            if !run.handle.is_finished() {
                run.stop.store(true, Ordering::Relaxed);
                *self.state.lock().expect("status lock poisoned") = ClickerStatus::Stopping;
            }
        }
    }

    /// Stops the run and waits, bounded, for the worker to finish.
    ///
    /// The engine releases every key it still holds before its worker returns, so waiting
    /// here is what stops the application from exiting with a modifier left pressed.
    /// Returns true when the worker finished inside the timeout.
    pub fn shutdown(&self, timeout: Duration) -> bool {
        let run = match self.active.lock() {
            Ok(mut active) => active.take(),
            Err(poisoned) => poisoned.into_inner().take(),
        };
        let Some(run) = run else { return true };
        run.stop.store(true, Ordering::Relaxed);
        let deadline = Instant::now() + timeout;
        while !run.handle.is_finished() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        let finished = run.handle.is_finished();
        if finished {
            let _ = run.handle.join();
        }
        finished
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::input::InputError;
    use crate::keyboard::combo::KeyCombo;
    use crate::keyboard::engine::{KeyRef, KeyboardInput, PressPlan};

    /// Fake keyboard shared with the test, so events the worker sent can be inspected.
    #[derive(Clone, Default)]
    struct Log(Arc<Mutex<Vec<String>>>);

    impl KeyboardInput for Log {
        fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.0.lock().unwrap().push(format!("down {key:?}"));
            Ok(())
        }
        fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.0.lock().unwrap().push(format!("up {key:?}"));
            Ok(())
        }
    }

    fn continuous(hold_ms: u64) -> PressPlan {
        PressPlan {
            combo: KeyCombo::parse("Ctrl+Shift+k").unwrap(),
            hold_ms,
            interval_ms: 10,
            start_delay_ms: 0,
            repeat_count: None,
        }
    }

    fn controller() -> (KeyPresserController, Log, InputLease) {
        let log = Log::default();
        let worker_log = log.clone();
        let factory: KeyboardFactory =
            Box::new(move || Ok(Box::new(worker_log.clone()) as Box<dyn KeyboardInput>));
        let lease = InputLease::new();
        let controller = KeyPresserController::new(factory, lease.clone());
        (controller, log, lease)
    }

    /// Shutdown is the application-exit path: it must wait for the worker, because the
    /// worker releases held keys on its way out.
    #[test]
    fn shutdown_releases_every_key_it_pressed() {
        let (controller, log, lease) = controller();
        controller.start(continuous(5_000)).unwrap();
        thread::sleep(Duration::from_millis(60));

        assert!(
            controller.shutdown(Duration::from_millis(1_000)),
            "worker did not stop inside the timeout"
        );

        let events = log.0.lock().unwrap().clone();
        let downs = events.iter().filter(|e| e.starts_with("down")).count();
        let ups = events.iter().filter(|e| e.starts_with("up")).count();
        assert!(downs > 0, "nothing was pressed: {events:?}");
        assert_eq!(downs, ups, "keys left pressed after shutdown: {events:?}");
        assert_eq!(lease.current(), None, "lease still held after shutdown");
        assert!(matches!(controller.status(), ClickerStatus::Stopped { .. }));
    }

    #[test]
    fn shutdown_while_idle_is_a_no_op() {
        let (controller, log, _) = controller();
        assert!(controller.shutdown(Duration::from_millis(100)));
        assert!(log.0.lock().unwrap().is_empty());
        assert_eq!(controller.status(), ClickerStatus::Idle);
    }

    #[test]
    fn a_new_run_can_start_after_shutdown() {
        let (controller, _, _) = controller();
        controller.start(continuous(5_000)).unwrap();
        thread::sleep(Duration::from_millis(40));
        controller.shutdown(Duration::from_millis(1_000));
        controller.start(continuous(10)).unwrap();
        controller.stop();
        thread::sleep(Duration::from_millis(60));
        assert!(matches!(controller.status(), ClickerStatus::Stopped { .. }));
    }

    #[test]
    fn conflicting_owner_blocks_start_and_names_the_holder() {
        let (controller, _, _) = controller();
        let guard = controller
            .lease
            .acquire(crate::input::lease::Owner::AutoClicker)
            .unwrap();
        let error = controller.start(continuous(10)).unwrap_err();
        assert!(
            error.contains("the Auto Clicker is already sending input"),
            "{error}"
        );
        drop(guard);
        controller.start(continuous(10)).unwrap();
        controller.stop();
    }
}
