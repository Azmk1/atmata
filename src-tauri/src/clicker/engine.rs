//! Execution engine for the auto clicker. It is generic over [`MouseInput`] so
//! the loop can be unit-tested with a fake input device.

use super::config::{ClickerConfig, PositionMode, RepeatMode};
use crate::input::coordinates::CoordinateSpec;
use crate::input::{InputError, MouseInput};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

/// How often a sleeping run wakes to check the stop flag.
/// shortcut: fixed 10 ms slices, so a stop is noticed within about 10 ms without a timer per wait.
const STOP_POLL: Duration = Duration::from_millis(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStats {
    /// Clicks (or key presses) whose full down+up sequence the OS input API accepted.
    /// This is not proof that the target application acted on them: verifying delivery
    /// per action would need a target-side acknowledgement the app does not have.
    /// A press interrupted by Stop during its hold is not counted, because the engine
    /// reports it as a stopped press before the press completes.
    pub successful_clicks: u64,
    /// Actions whose input call returned an error.
    pub failed_clicks: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome {
    /// The requested number of clicks completed.
    Completed(RunStats),
    /// The user stopped the run.
    Stopped(RunStats),
    /// The run ended because of an input error.
    Failed { stats: RunStats, message: String },
}

/// Sleeps for `total`, returning `false` early if `stop` is set.
pub fn interruptible_sleep(total: Duration, stop: &AtomicBool) -> bool {
    interruptible_sleep_checked(total, stop, || Ok(())).unwrap_or(false)
}

/// Sleeps for `total` in short slices, returning `false` early if `stop` is set.
/// `check` runs every slice so a held key or button notices a lost target promptly;
/// its error ends the run instead of being reported as an ordinary stop.
pub fn interruptible_sleep_checked<F>(
    total: Duration,
    stop: &AtomicBool,
    mut check: F,
) -> Result<bool, InputError>
where
    F: FnMut() -> Result<(), InputError>,
{
    let deadline = Instant::now() + total;
    loop {
        if stop.load(Ordering::Relaxed) {
            return Ok(false);
        }
        check()?;
        let now = Instant::now();
        if now >= deadline {
            return Ok(true);
        }
        thread::sleep((deadline - now).min(STOP_POLL));
    }
}

/// Runs the click loop until it completes, is stopped, or hits an input error.
/// The button is always released before returning, including on error.
pub fn run_clicks(
    input: &mut dyn MouseInput,
    config: &ClickerConfig,
    stop: &Arc<AtomicBool>,
) -> RunOutcome {
    let mut stats = RunStats::default();

    if let Err(e) = config.validate() {
        return RunOutcome::Failed {
            stats,
            message: e.to_string(),
        };
    }

    match interruptible_sleep_checked(Duration::from_millis(config.start_delay_ms), stop, || {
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

    let interval = Duration::from_millis(config.interval_ms);
    let target = match config.repeat_mode {
        RepeatMode::Count => Some(config.repeat_count),
        RepeatMode::Continuous => None,
    };

    let mut attempted: u64 = 0;
    loop {
        if stop.load(Ordering::Relaxed) {
            return RunOutcome::Stopped(stats);
        }
        if let Some(limit) = target {
            if attempted >= limit {
                return RunOutcome::Completed(stats);
            }
        }

        let result = click_once(input, config);
        attempted += 1;
        match result {
            Ok(()) => stats.successful_clicks += 1,
            Err(e) => {
                stats.failed_clicks += 1;
                let _ = input.release(config.button);
                return RunOutcome::Failed {
                    stats,
                    message: e.to_string(),
                };
            }
        }

        match interruptible_sleep_checked(interval, stop, || input.check_hold()) {
            Ok(true) => {}
            Ok(false) => return RunOutcome::Stopped(stats),
            Err(e) => {
                stats.failed_clicks += 1;
                let _ = input.release(config.button);
                return RunOutcome::Failed {
                    stats,
                    message: e.to_string(),
                };
            }
        }
    }
}

fn click_once(input: &mut dyn MouseInput, config: &ClickerConfig) -> Result<(), InputError> {
    match config.position_mode {
        PositionMode::Current => {}
        PositionMode::Fixed => {
            input.move_to_coordinate(CoordinateSpec::screen(config.x, config.y))?
        }
        PositionMode::Window => {
            input.move_to_coordinate(CoordinateSpec::window(config.x, config.y))?
        }
    }
    input.click(config.button)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clicker::config::MouseButton;
    use std::cell::Cell;

    #[derive(Default)]
    struct FakeInput {
        clicks: Vec<MouseButton>,
        moves: Vec<(i32, i32)>,
        releases: Vec<MouseButton>,
        fail_after: Option<usize>,
        hold_checks: Cell<usize>,
        fail_hold_at: Option<usize>,
    }

    impl MouseInput for FakeInput {
        fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
            self.moves.push((x, y));
            Ok(())
        }
        fn click(&mut self, button: MouseButton) -> Result<(), InputError> {
            if let Some(limit) = self.fail_after {
                if self.clicks.len() >= limit {
                    return Err(InputError::Send("boom".into()));
                }
            }
            self.clicks.push(button);
            Ok(())
        }
        fn release(&mut self, button: MouseButton) -> Result<(), InputError> {
            self.releases.push(button);
            Ok(())
        }
        fn check_hold(&self) -> Result<(), InputError> {
            let count = self.hold_checks.get() + 1;
            self.hold_checks.set(count);
            if self.fail_hold_at == Some(count) {
                return Err(InputError::Safety("focus lost".into()));
            }
            Ok(())
        }
    }

    fn fast_config(count: u64) -> ClickerConfig {
        ClickerConfig {
            interval_ms: 10,
            repeat_count: count,
            ..Default::default()
        }
    }

    #[test]
    fn completes_exact_repeat_count() {
        let mut input = FakeInput::default();
        let stop = Arc::new(AtomicBool::new(false));
        let outcome = run_clicks(&mut input, &fast_config(3), &stop);
        assert_eq!(
            outcome,
            RunOutcome::Completed(RunStats {
                successful_clicks: 3,
                failed_clicks: 0
            })
        );
        assert_eq!(input.clicks.len(), 3);
    }

    #[test]
    fn invalid_config_is_rejected_without_clicking() {
        let mut input = FakeInput::default();
        let stop = Arc::new(AtomicBool::new(false));
        let cfg = ClickerConfig {
            interval_ms: 1,
            ..Default::default()
        };
        assert!(matches!(
            run_clicks(&mut input, &cfg, &stop),
            RunOutcome::Failed { .. }
        ));
        assert!(input.clicks.is_empty());
    }

    #[test]
    fn preset_stop_flag_prevents_any_click() {
        let mut input = FakeInput::default();
        let stop = Arc::new(AtomicBool::new(true));
        let outcome = run_clicks(&mut input, &fast_config(5), &stop);
        assert_eq!(outcome, RunOutcome::Stopped(RunStats::default()));
        assert!(input.clicks.is_empty());
    }

    #[test]
    fn stop_during_continuous_run_cancels_promptly() {
        let stop = Arc::new(AtomicBool::new(false));
        let stop_clone = Arc::clone(&stop);
        let cfg = ClickerConfig {
            repeat_mode: RepeatMode::Continuous,
            interval_ms: 10,
            ..Default::default()
        };
        let handle = thread::spawn(move || {
            let mut input = FakeInput::default();
            let outcome = run_clicks(&mut input, &cfg, &stop_clone);
            (outcome, input.clicks.len())
        });
        thread::sleep(Duration::from_millis(60));
        let requested = Instant::now();
        stop.store(true, Ordering::Relaxed);
        let (outcome, clicks) = handle.join().unwrap();
        assert!(requested.elapsed() < Duration::from_millis(200));
        assert!(matches!(outcome, RunOutcome::Stopped(_)));
        assert!(clicks > 0);
    }

    #[test]
    fn input_error_reports_failure_and_releases_button() {
        let mut input = FakeInput {
            fail_after: Some(2),
            ..Default::default()
        };
        let stop = Arc::new(AtomicBool::new(false));
        let cfg = ClickerConfig {
            button: MouseButton::Right,
            ..fast_config(10)
        };
        match run_clicks(&mut input, &cfg, &stop) {
            RunOutcome::Failed { stats, message } => {
                assert_eq!(stats.successful_clicks, 2);
                assert_eq!(stats.failed_clicks, 1);
                assert!(message.contains("boom"));
            }
            other => panic!("expected failure, got {other:?}"),
        }
        assert_eq!(input.releases, vec![MouseButton::Right]);
    }

    #[test]
    fn fixed_position_moves_before_each_click() {
        let mut input = FakeInput::default();
        let stop = Arc::new(AtomicBool::new(false));
        let cfg = ClickerConfig {
            position_mode: PositionMode::Fixed,
            x: 5,
            y: 7,
            ..fast_config(2)
        };
        run_clicks(&mut input, &cfg, &stop);
        assert_eq!(input.moves, vec![(5, 7), (5, 7)]);
    }

    #[test]
    fn window_position_moves_to_the_typed_relative_point() {
        let mut input = FakeInput::default();
        let stop = Arc::new(AtomicBool::new(false));
        let cfg = ClickerConfig {
            position_mode: PositionMode::Window,
            x: -8,
            y: 40,
            ..fast_config(2)
        };
        run_clicks(&mut input, &cfg, &stop);
        assert_eq!(input.moves, vec![(-8, 40), (-8, 40)]);
        assert_eq!(input.clicks.len(), 2);
    }

    /// Negative physical coordinates are how a monitor left of or above the primary
    /// display is addressed. They must reach the device unchanged, never clamped.
    #[test]
    fn fixed_position_preserves_negative_multi_monitor_coordinates() {
        let mut input = FakeInput::default();
        let stop = Arc::new(AtomicBool::new(false));
        let cfg = ClickerConfig {
            position_mode: PositionMode::Fixed,
            x: -1920,
            y: -200,
            ..fast_config(1)
        };
        run_clicks(&mut input, &cfg, &stop);
        assert_eq!(input.moves, vec![(-1920, -200)]);
    }

    #[test]
    fn current_position_never_moves_cursor() {
        // Regression: current-cursor mode must click where the cursor is, never teleport it.
        let mut input = FakeInput::default();
        let stop = Arc::new(AtomicBool::new(false));
        let cfg = ClickerConfig {
            position_mode: PositionMode::Current,
            x: 5,
            y: 7,
            ..fast_config(3)
        };
        assert_eq!(
            run_clicks(&mut input, &cfg, &stop),
            RunOutcome::Completed(RunStats {
                successful_clicks: 3,
                failed_clicks: 0
            })
        );
        assert!(input.moves.is_empty());
        assert_eq!(input.clicks.len(), 3);
    }

    #[test]
    fn focus_loss_during_start_delay_fails_without_clicking() {
        let mut input = FakeInput {
            fail_hold_at: Some(1),
            ..Default::default()
        };
        let stop = Arc::new(AtomicBool::new(false));
        let cfg = ClickerConfig {
            start_delay_ms: 50,
            ..fast_config(3)
        };
        match run_clicks(&mut input, &cfg, &stop) {
            RunOutcome::Failed { stats, message } => {
                assert_eq!(stats.successful_clicks, 0);
                assert_eq!(stats.failed_clicks, 1);
                assert!(message.contains("focus lost"), "{message}");
            }
            other => panic!("expected failure, got {other:?}"),
        }
        assert!(input.clicks.is_empty());
    }

    #[test]
    fn focus_loss_between_clicks_stops_before_the_next_one() {
        let mut input = FakeInput {
            fail_hold_at: Some(2),
            ..Default::default()
        };
        let stop = Arc::new(AtomicBool::new(false));
        // Check 1 is the zero-length start delay; check 2 is the interval after click 1.
        match run_clicks(&mut input, &fast_config(5), &stop) {
            RunOutcome::Failed { stats, message } => {
                assert_eq!(stats.successful_clicks, 1);
                assert_eq!(stats.failed_clicks, 1);
                assert!(message.contains("focus lost"), "{message}");
            }
            other => panic!("expected failure, got {other:?}"),
        }
        assert_eq!(input.clicks.len(), 1);
        assert_eq!(input.releases.len(), 1);
    }

    #[test]
    fn interruptible_sleep_returns_false_when_stopped() {
        let stop = AtomicBool::new(true);
        assert!(!interruptible_sleep(Duration::from_secs(5), &stop));
    }
}
