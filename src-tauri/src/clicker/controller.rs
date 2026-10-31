//! Owns the single background clicker run. Start/stop are non-blocking and
//! idempotent: starting while running is an error, stopping while idle is a no-op.

use super::config::ClickerConfig;
use super::engine::{run_clicks, RunOutcome, RunStats};
use crate::input::coordinates::CoordinateSpec;
use crate::input::lease::{InputLease, Owner};
use crate::input::safety::{InputSafety, SafetyAction};
use crate::input::MouseInput;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use thiserror::Error;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum ClickerStatus {
    Idle,
    Running,
    Stopping,
    Finished { stats: RunStats },
    Stopped { stats: RunStats },
    Error { stats: RunStats, message: String },
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ControllerError {
    #[error("The auto clicker is already running.")]
    AlreadyRunning,
    #[error("{0}")]
    LeaseConflict(String),
    #[error("{0}")]
    Safety(String),
}

/// Creates a mouse device on demand. Lets tests inject a fake without touching the OS.
pub type InputFactory = Box<dyn Fn() -> Result<Box<dyn MouseInput>, String> + Send + Sync>;

struct ActiveRun {
    stop: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

pub struct ClickerController {
    factory: InputFactory,
    lease: InputLease,
    state: Arc<Mutex<ClickerStatus>>,
    active: Mutex<Option<ActiveRun>>,
    safety: InputSafety,
}

impl ClickerController {
    pub fn new(factory: InputFactory, lease: InputLease) -> Self {
        Self {
            factory,
            lease,
            state: Arc::new(Mutex::new(ClickerStatus::Idle)),
            active: Mutex::new(None),
            safety: InputSafety::unlocked(),
        }
    }

    /// Shares the application's target policy with this controller.
    pub fn with_safety(mut self, safety: InputSafety) -> Self {
        self.safety = safety;
        self
    }

    pub fn status(&self) -> ClickerStatus {
        self.state.lock().expect("status lock poisoned").clone()
    }

    /// Starts a run on a worker thread. Returns immediately.
    pub fn start(&self, config: ClickerConfig) -> Result<(), ControllerError> {
        let mut active = self.active.lock().expect("active lock poisoned");
        if let Some(run) = active.as_ref() {
            if !run.handle.is_finished() {
                return Err(ControllerError::AlreadyRunning);
            }
        }
        // Reap a previous, already-finished worker before starting a new one.
        if let Some(old) = active.take() {
            let _ = old.handle.join();
        }

        if let Err(message) = config.validate() {
            *self.state.lock().expect("status lock poisoned") = ClickerStatus::Error {
                stats: RunStats::default(),
                message: message.to_string(),
            };
            return Ok(());
        }

        // Refuse before taking the lease when the locked target is missing, closed, or
        // not in the foreground. No worker starts and no input is injected.
        self.safety.begin_run();
        let action = match config.position_mode {
            super::config::PositionMode::Fixed => {
                SafetyAction::Coordinate(CoordinateSpec::screen(config.x, config.y))
            }
            super::config::PositionMode::Window => {
                SafetyAction::Coordinate(CoordinateSpec::window(config.x, config.y))
            }
            super::config::PositionMode::Current => SafetyAction::Cursor,
        };
        if let Err(message) = self.safety.preflight(action) {
            *self.state.lock().expect("status lock poisoned") = ClickerStatus::Error {
                stats: RunStats::default(),
                message: message.clone(),
            };
            return Err(ControllerError::Safety(message));
        }

        // Another automation may be sending input; reject instead of interleaving.
        let guard = self
            .lease
            .acquire(Owner::AutoClicker)
            .map_err(|e| ControllerError::LeaseConflict(e.to_string()))?;

        *self.state.lock().expect("status lock poisoned") = ClickerStatus::Running;

        let stop = Arc::new(AtomicBool::new(false));
        let stop_for_thread = Arc::clone(&stop);
        let state = Arc::clone(&self.state);
        let factory_result = (self.factory)();

        let handle = thread::Builder::new()
            .name("auto-clicker".into())
            .spawn(move || {
                // Holding the guard here releases the lease however the run ends.
                let _guard = guard;
                let outcome = match factory_result {
                    Ok(mut input) => run_clicks(input.as_mut(), &config, &stop_for_thread),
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
            .map_err(|_| ControllerError::AlreadyRunning)?;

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
    /// Used when the application exits: a worker releases any pressed button as part of
    /// stopping, and the process must not disappear while a synthetic press is still held.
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
    use crate::clicker::config::{MouseButton, RepeatMode};
    use crate::input::lease::InputLease;
    use crate::input::InputError;
    use std::time::{Duration, Instant};

    #[derive(Default)]
    struct NullInput;
    impl MouseInput for NullInput {
        fn move_to(&mut self, _: i32, _: i32) -> Result<(), InputError> {
            Ok(())
        }
        fn click(&mut self, _: MouseButton) -> Result<(), InputError> {
            Ok(())
        }
        fn release(&mut self, _: MouseButton) -> Result<(), InputError> {
            Ok(())
        }
    }

    fn null_factory() -> InputFactory {
        Box::new(|| Ok(Box::new(NullInput) as Box<dyn MouseInput>))
    }

    fn wait_until<F: Fn(&ClickerStatus) -> bool>(c: &ClickerController, pred: F) -> ClickerStatus {
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            let s = c.status();
            if pred(&s) || Instant::now() > deadline {
                return s;
            }
            thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn starts_idle() {
        let c = ClickerController::new(null_factory(), InputLease::new());
        assert_eq!(c.status(), ClickerStatus::Idle);
    }

    #[test]
    fn finite_run_reaches_finished() {
        let c = ClickerController::new(null_factory(), InputLease::new());
        let cfg = ClickerConfig {
            interval_ms: 10,
            repeat_count: 3,
            ..Default::default()
        };
        c.start(cfg).unwrap();
        let s = wait_until(&c, |s| matches!(s, ClickerStatus::Finished { .. }));
        assert_eq!(
            s,
            ClickerStatus::Finished {
                stats: RunStats {
                    successful_clicks: 3,
                    failed_clicks: 0
                }
            }
        );
    }

    #[test]
    fn second_start_while_running_is_rejected() {
        let c = ClickerController::new(null_factory(), InputLease::new());
        let cfg = ClickerConfig {
            repeat_mode: RepeatMode::Continuous,
            ..Default::default()
        };
        c.start(cfg.clone()).unwrap();
        assert_eq!(c.start(cfg), Err(ControllerError::AlreadyRunning));
        c.stop();
        wait_until(&c, |s| matches!(s, ClickerStatus::Stopped { .. }));
    }

    #[test]
    fn stop_cancels_continuous_run() {
        let c = ClickerController::new(null_factory(), InputLease::new());
        let cfg = ClickerConfig {
            repeat_mode: RepeatMode::Continuous,
            interval_ms: 10,
            ..Default::default()
        };
        c.start(cfg).unwrap();
        thread::sleep(Duration::from_millis(30));
        c.stop();
        let s = wait_until(&c, |s| matches!(s, ClickerStatus::Stopped { .. }));
        assert!(matches!(s, ClickerStatus::Stopped { .. }), "got {s:?}");
    }

    #[test]
    fn stop_while_idle_is_noop() {
        let c = ClickerController::new(null_factory(), InputLease::new());
        c.stop();
        assert_eq!(c.status(), ClickerStatus::Idle);
    }

    #[test]
    fn repeated_start_stop_cycles_are_safe() {
        let c = ClickerController::new(null_factory(), InputLease::new());
        for _ in 0..5 {
            let cfg = ClickerConfig {
                repeat_mode: RepeatMode::Continuous,
                interval_ms: 10,
                ..Default::default()
            };
            c.start(cfg).unwrap();
            c.stop();
            c.stop();
            wait_until(&c, |s| matches!(s, ClickerStatus::Stopped { .. }));
        }
        assert!(matches!(c.status(), ClickerStatus::Stopped { .. }));
    }

    #[test]
    fn invalid_config_sets_error_state() {
        let c = ClickerController::new(null_factory(), InputLease::new());
        c.start(ClickerConfig {
            interval_ms: 1,
            ..Default::default()
        })
        .unwrap();
        assert!(matches!(c.status(), ClickerStatus::Error { .. }));
    }

    /// The application-exit path must wait for the worker, so a pressed button is released.
    #[test]
    fn shutdown_stops_the_run_and_releases_the_lease() {
        let lease = InputLease::new();
        let c = ClickerController::new(null_factory(), lease.clone());
        c.start(ClickerConfig {
            repeat_mode: RepeatMode::Continuous,
            interval_ms: 10,
            ..Default::default()
        })
        .unwrap();
        thread::sleep(Duration::from_millis(30));
        assert!(c.shutdown(Duration::from_millis(1_000)));
        assert!(matches!(c.status(), ClickerStatus::Stopped { .. }));
        assert_eq!(lease.current(), None);
    }

    #[test]
    fn shutdown_while_idle_is_a_no_op() {
        let c = ClickerController::new(null_factory(), InputLease::new());
        assert!(c.shutdown(Duration::from_millis(50)));
        assert_eq!(c.status(), ClickerStatus::Idle);
    }

    #[test]
    fn input_device_failure_is_reported() {
        let factory: InputFactory = Box::new(|| Err("no display".to_string()));
        let c = ClickerController::new(factory, InputLease::new());
        c.start(ClickerConfig {
            interval_ms: 10,
            repeat_count: 1,
            ..Default::default()
        })
        .unwrap();
        let s = wait_until(&c, |s| matches!(s, ClickerStatus::Error { .. }));
        assert_eq!(
            s,
            ClickerStatus::Error {
                stats: RunStats::default(),
                message: "no display".into()
            }
        );
    }
}
