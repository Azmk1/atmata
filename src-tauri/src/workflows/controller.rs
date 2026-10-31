//! Owns the single background workflow run.
//!
//! Follows the same rules as the other controllers: start is non-blocking and fails
//! when a run is already active, the shared input lease is held for the whole run,
//! stop is cooperative, and `shutdown` waits a bounded time for the worker to release
//! input. The worker also keeps publishing its progress through [`Control`], so the UI
//! polls one status and never drives execution with a timer.

use super::executor::{run_plan, run_simulated, Control, Outcome, Progress};
use super::validate::WorkflowPlan;
use crate::input::lease::{InputLease, Owner};
use crate::input::safety::{InputSafety, SafetyAction};
use crate::macros::controller::MacroInputFactory;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum RunMode {
    #[default]
    Real,
    Simulation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RunState {
    Idle,
    Running,
    Stopping,
    Completed,
    Stopped,
    Failed,
}

impl RunState {
    pub fn is_active(self) -> bool {
        matches!(self, RunState::Running | RunState::Stopping)
    }
}

/// Snapshot of the workflow runner. `progress` is filled from the live run.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowStatus {
    pub state: RunState,
    pub workflow_id: Option<String>,
    pub workflow_name: Option<String>,
    pub progress: Progress,
    /// True while a Running workflow is paused.
    pub paused: bool,
    pub message: Option<String>,
    /// `simulation` means the run sent no OS input and held no input lease.
    pub mode: RunMode,
}

impl Default for WorkflowStatus {
    fn default() -> Self {
        Self {
            state: RunState::Idle,
            workflow_id: None,
            workflow_name: None,
            progress: Progress::default(),
            paused: false,
            message: None,
            mode: RunMode::Real,
        }
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum WorkflowError {
    #[error("A workflow is already running.")]
    AlreadyRunning,
    #[error("{0}")]
    LeaseConflict(String),
    #[error("{0}")]
    Safety(String),
}

struct ActiveRun {
    control: Control,
    handle: JoinHandle<()>,
}

pub struct WorkflowController {
    factory: MacroInputFactory,
    lease: InputLease,
    status: Arc<Mutex<WorkflowStatus>>,
    active: Mutex<Option<ActiveRun>>,
    safety: InputSafety,
}

impl WorkflowController {
    pub fn new(factory: MacroInputFactory, lease: InputLease) -> Self {
        Self {
            factory,
            lease,
            status: Arc::new(Mutex::new(WorkflowStatus::default())),
            active: Mutex::new(None),
            safety: InputSafety::unlocked(),
        }
    }

    pub fn with_safety(mut self, safety: InputSafety) -> Self {
        self.safety = safety;
        self
    }

    pub fn status(&self) -> WorkflowStatus {
        // Read the live run without holding the status lock, so `stop` (which takes
        // them in the other order) can never deadlock with a status read.
        let live = {
            let active = self.active.lock().expect("active lock poisoned");
            active
                .as_ref()
                .map(|run| (run.control.progress(), run.control.is_paused()))
        };
        let mut status = self.status.lock().expect("status lock poisoned").clone();
        if let Some((progress, paused)) = live {
            status.progress = progress;
            status.paused = paused;
        }
        status
    }

    /// Starts a validated plan on a worker thread. Returns immediately.
    pub fn start(
        &self,
        plan: WorkflowPlan,
        workflow_id: impl Into<String>,
        workflow_name: impl Into<String>,
    ) -> Result<(), WorkflowError> {
        self.start_with_mode(plan, workflow_id, workflow_name, RunMode::Real)
    }

    /// Starts a dry run: same plan, same conditions and loops, no OS input and no
    /// input-lease acquisition. It still uses the one active-run slot, so it cannot
    /// overlap a real run and Stop/Pause work identically.
    pub fn start_simulation(
        &self,
        plan: WorkflowPlan,
        workflow_id: impl Into<String>,
        workflow_name: impl Into<String>,
    ) -> Result<(), WorkflowError> {
        self.start_with_mode(plan, workflow_id, workflow_name, RunMode::Simulation)
    }

    pub fn start_with_mode(
        &self,
        plan: WorkflowPlan,
        workflow_id: impl Into<String>,
        workflow_name: impl Into<String>,
        mode: RunMode,
    ) -> Result<(), WorkflowError> {
        let mut active = self.active.lock().expect("active lock poisoned");
        if let Some(run) = active.as_ref() {
            if !run.handle.is_finished() {
                return Err(WorkflowError::AlreadyRunning);
            }
        }
        if let Some(old) = active.take() {
            let _ = old.handle.join();
        }

        let workflow_id = workflow_id.into();
        let workflow_name = workflow_name.into();
        let simulation = mode == RunMode::Simulation;
        // A refused start is still a result for this workflow. Replace the previous
        // run's progress, so status never shows another document's nodes or steps.
        let refused = |message: String| WorkflowStatus {
            state: RunState::Failed,
            workflow_id: Some(workflow_id.clone()),
            workflow_name: Some(workflow_name.clone()),
            progress: Progress::default(),
            paused: false,
            message: Some(message),
            mode,
        };
        let guard = if simulation {
            None
        } else {
            self.safety.begin_run();
            let action = plan
                .first_window_click()
                .map(SafetyAction::Coordinate)
                .unwrap_or(SafetyAction::Key);
            if let Err(message) = self.safety.preflight(action) {
                *self.status.lock().expect("status lock poisoned") = refused(message.clone());
                return Err(WorkflowError::Safety(message));
            }
            match self.lease.acquire(Owner::Workflow) {
                Ok(guard) => Some(guard),
                Err(error) => {
                    let message = error.to_string();
                    *self.status.lock().expect("status lock poisoned") = refused(message.clone());
                    return Err(WorkflowError::LeaseConflict(message));
                }
            }
        };

        let total = plan.len();
        let progress = Progress {
            total,
            ..Progress::default()
        };
        let control = if simulation {
            Control::simulated(progress)
        } else {
            let control = Control::new(progress);
            control.set_safety(self.safety.clone());
            control
        };
        {
            let mut status = self.status.lock().expect("status lock poisoned");
            *status = WorkflowStatus {
                state: RunState::Running,
                workflow_id: Some(workflow_id.clone()),
                workflow_name: Some(workflow_name.clone()),
                progress: control.progress(),
                paused: false,
                message: None,
                mode,
            };
        }

        let status = Arc::clone(&self.status);
        let worker_control = control.clone();
        let factory_result = if simulation {
            None
        } else {
            Some((self.factory)())
        };
        let handle = thread::Builder::new()
            .name("workflow-runner".into())
            .spawn(move || {
                let _guard = guard;
                let outcome = if simulation {
                    run_simulated(&plan, &worker_control)
                } else {
                    match factory_result.expect("a real run always creates an input device") {
                        Ok(mut input) => run_plan(input.as_mut(), &plan, &worker_control),
                        Err(message) => {
                            worker_control.finish();
                            Outcome::Failed {
                                completed: 0,
                                node_id: String::new(),
                                message,
                            }
                        }
                    }
                };
                let progress = worker_control.progress();
                let next = match outcome {
                    Outcome::Completed { completed } => WorkflowStatus {
                        state: RunState::Completed,
                        workflow_id: Some(workflow_id.clone()),
                        workflow_name: Some(workflow_name.clone()),
                        progress: Progress {
                            completed,
                            ..progress
                        },
                        paused: false,
                        message: None,
                        mode,
                    },
                    Outcome::Stopped { completed } => WorkflowStatus {
                        state: RunState::Stopped,
                        workflow_id: Some(workflow_id.clone()),
                        workflow_name: Some(workflow_name.clone()),
                        progress: Progress {
                            completed,
                            ..progress
                        },
                        paused: false,
                        message: None,
                        mode,
                    },
                    Outcome::Failed {
                        completed, message, ..
                    } => WorkflowStatus {
                        state: RunState::Failed,
                        workflow_id: Some(workflow_id.clone()),
                        workflow_name: Some(workflow_name.clone()),
                        progress: Progress {
                            completed,
                            ..progress
                        },
                        paused: false,
                        message: Some(message),
                        mode,
                    },
                };
                *status.lock().expect("status lock poisoned") = next;
            })
            .map_err(|_| WorkflowError::AlreadyRunning)?;

        *active = Some(ActiveRun { control, handle });
        Ok(())
    }

    /// Requests cancellation. The worker stops within one poll slice and releases input.
    pub fn stop(&self) {
        let active = self.active.lock().expect("active lock poisoned");
        if let Some(run) = active.as_ref() {
            if !run.handle.is_finished() {
                run.control.request_stop();
                let mut status = self.status.lock().expect("status lock poisoned");
                if status.state.is_active() {
                    status.state = RunState::Stopping;
                }
            }
        }
    }

    /// Pauses or resumes a running workflow. Returns false when nothing is running.
    pub fn set_paused(&self, paused: bool) -> bool {
        let active = self.active.lock().expect("active lock poisoned");
        let Some(run) = active.as_ref() else {
            return false;
        };
        if run.handle.is_finished() || run.control.stop_requested() {
            return false;
        }
        run.control.set_paused(paused);
        true
    }

    /// Stops the run and waits, bounded, for input release. Used on application exit.
    pub fn shutdown(&self, timeout: Duration) -> bool {
        let run = match self.active.lock() {
            Ok(mut active) => active.take(),
            Err(poisoned) => poisoned.into_inner().take(),
        };
        let Some(run) = run else { return true };
        run.control.request_stop();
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

    /// True while a worker thread is alive. Used by tests and by shutdown checks.
    pub fn is_running(&self) -> bool {
        self.active
            .lock()
            .expect("active lock poisoned")
            .as_ref()
            .is_some_and(|run| !run.handle.is_finished())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clicker::config::MouseButton;
    use crate::input::InputError;
    use crate::keyboard::engine::KeyRef;
    use crate::macros::playback::MacroInput;
    use crate::workflows::validate::{PlannedAction, PlannedStep};
    use std::time::Duration;

    #[derive(Default)]
    struct NullDevice {
        log: Vec<String>,
        held: Vec<String>,
    }

    impl MacroInput for NullDevice {
        fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
            self.log.push(format!("move {x},{y}"));
            Ok(())
        }
        fn mouse_down(&mut self, _: MouseButton) -> Result<(), InputError> {
            self.held.push("button".into());
            Ok(())
        }
        fn mouse_up(&mut self, _: MouseButton) -> Result<(), InputError> {
            self.held.pop();
            Ok(())
        }
        fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.log.push(format!("down {key:?}"));
            self.held.push("key".into());
            Ok(())
        }
        fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.log.push(format!("up {key:?}"));
            self.held.pop();
            Ok(())
        }
    }

    fn factory() -> MacroInputFactory {
        Box::new(|| Ok(Box::new(NullDevice::default()) as Box<dyn MacroInput>))
    }

    fn wait_for(c: &WorkflowController, pred: impl Fn(&WorkflowStatus) -> bool) -> WorkflowStatus {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            let status = c.status();
            if pred(&status) || Instant::now() > deadline {
                return status;
            }
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn quick_plan() -> WorkflowPlan {
        WorkflowPlan::linear(vec![
            PlannedStep {
                node_id: "n-1".into(),
                title: "Click".into(),
                action: PlannedAction::MouseClick {
                    button: MouseButton::Left,
                    mode: crate::input::coordinates::CoordinateMode::Screen,
                    x: 10,
                    y: 20,
                    count: 1,
                    interval: Duration::ZERO,
                },
            },
            PlannedStep {
                node_id: "n-2".into(),
                title: "Wait".into(),
                action: PlannedAction::Delay {
                    duration: Duration::from_millis(10),
                },
            },
        ])
    }

    fn hold_plan() -> WorkflowPlan {
        use crate::keyboard::combo::KeyCombo;
        use crate::keyboard::engine::PressPlan;
        WorkflowPlan::linear(vec![PlannedStep {
            node_id: "n-hold".into(),
            title: "Hold".into(),
            action: PlannedAction::KeyPress {
                plan: PressPlan {
                    combo: KeyCombo::parse("Shift+K").unwrap(),
                    hold_ms: 5_000,
                    interval_ms: 0,
                    start_delay_ms: 0,
                    repeat_count: Some(1),
                },
            },
        }])
    }

    #[test]
    fn starts_idle() {
        let c = WorkflowController::new(factory(), InputLease::new());
        assert_eq!(c.status().state, RunState::Idle);
        assert!(!c.is_running());
    }

    #[test]
    fn a_run_reaches_completed_with_progress() {
        let c = WorkflowController::new(factory(), InputLease::new());
        c.start(quick_plan(), "w-1", "Daily").unwrap();
        let status = wait_for(&c, |s| s.state == RunState::Completed);
        assert_eq!(status.state, RunState::Completed, "{status:?}");
        assert_eq!(status.workflow_name.as_deref(), Some("Daily"));
        assert_eq!(status.progress.total, 2);
        assert_eq!(status.progress.completed, 2);
        assert_eq!(status.progress.node_id.as_deref(), Some("n-2"));
        assert!(!c.is_running());
    }

    #[test]
    fn starting_twice_is_rejected() {
        let c = WorkflowController::new(factory(), InputLease::new());
        c.start(hold_plan(), "w-1", "Hold").unwrap();
        let err = c.start(quick_plan(), "w-1", "Hold").unwrap_err();
        assert_eq!(err, WorkflowError::AlreadyRunning);
        c.shutdown(Duration::from_secs(1));
    }

    #[test]
    fn a_conflicting_tool_blocks_the_workflow() {
        let lease = InputLease::new();
        let _guard = lease.acquire(Owner::AutoClicker).unwrap();
        let c = WorkflowController::new(factory(), lease);
        let err = c.start(quick_plan(), "w-1", "Daily").unwrap_err();
        assert!(
            err.to_string().contains("the Auto Clicker is already"),
            "{err}"
        );
        let status = c.status();
        assert_eq!(status.state, RunState::Failed);
        assert_eq!(status.progress.completed, 0);
        assert!(status.message.is_some());
    }

    #[test]
    fn a_workflow_blocks_the_macro_recorder() {
        let lease = InputLease::new();
        let c = WorkflowController::new(factory(), lease.clone());
        c.start(hold_plan(), "w-1", "Hold").unwrap();
        let err = lease.acquire(Owner::MacroRecorder).unwrap_err();
        assert!(err.to_string().contains("the Workflow Runner"), "{err}");
        c.shutdown(Duration::from_secs(1));
    }

    #[test]
    fn stop_during_a_hold_ends_stopped_and_releases_input() {
        let c = WorkflowController::new(factory(), InputLease::new());
        c.start(hold_plan(), "w-1", "Hold").unwrap();
        wait_for(&c, |s| s.progress.completed == 0 && s.progress.total == 1);
        thread::sleep(Duration::from_millis(40));
        c.stop();
        let status = wait_for(&c, |s| s.state == RunState::Stopped);
        assert_eq!(status.state, RunState::Stopped, "{status:?}");
        assert_eq!(status.progress.completed, 0);
        assert!(!c.is_running());
    }

    #[test]
    fn pause_and_resume_are_reported() {
        let c = WorkflowController::new(factory(), InputLease::new());
        c.start(hold_plan(), "w-1", "Hold").unwrap();
        wait_for(&c, |s| s.state == RunState::Running);
        assert!(c.set_paused(true));
        assert!(c.status().paused);
        assert!(c.set_paused(false));
        assert!(!c.status().paused);
        // Pausing while idle is a no-op.
        c.shutdown(Duration::from_secs(1));
        assert!(!c.set_paused(true));
    }

    #[test]
    fn shutdown_stops_a_running_workflow() {
        let lease = InputLease::new();
        let c = WorkflowController::new(factory(), lease.clone());
        c.start(hold_plan(), "w-1", "Hold").unwrap();
        wait_for(&c, |s| s.state == RunState::Running);
        assert!(c.shutdown(Duration::from_millis(1_000)));
        assert!(!c.is_running());
        // The lease is free again, so another automation can start.
        assert!(lease.acquire(Owner::AutoClicker).is_ok());
    }

    #[test]
    fn repeated_runs_are_allowed_after_each_finishes() {
        let c = WorkflowController::new(factory(), InputLease::new());
        for _ in 0..3 {
            c.start(quick_plan(), "w-1", "Daily").unwrap();
            let status = wait_for(&c, |s| s.state == RunState::Completed);
            assert_eq!(status.state, RunState::Completed);
        }
    }

    #[test]
    fn a_failed_input_is_reported_as_failed() {
        let factory: MacroInputFactory = Box::new(|| Err("no input device".into()));
        let c = WorkflowController::new(factory, InputLease::new());
        c.start(quick_plan(), "w-1", "Daily").unwrap();
        let status = wait_for(&c, |s| s.state == RunState::Failed);
        assert_eq!(status.state, RunState::Failed);
        assert!(status
            .message
            .as_deref()
            .is_some_and(|m| m.contains("no input device")));
    }

    #[test]
    fn the_controller_clears_the_lease_after_a_failure() {
        let lease = InputLease::new();
        let factory: MacroInputFactory = Box::new(|| Err("no input device".into()));
        let c = WorkflowController::new(factory, lease.clone());
        c.start(quick_plan(), "w-1", "Daily").unwrap();
        wait_for(&c, |s| s.state == RunState::Failed);
        assert_eq!(lease.current(), None);
    }

    #[test]
    fn a_simulation_never_acquires_the_input_lease_or_a_device() {
        let lease = InputLease::new();
        let guard = lease.acquire(Owner::AutoClicker).unwrap();
        let factory: MacroInputFactory = Box::new(|| Err("must not be called".into()));
        let c = WorkflowController::new(factory, lease.clone());
        c.start_simulation(quick_plan(), "w-1", "Dry run").unwrap();
        let status = wait_for(&c, |s| s.state == RunState::Completed);
        assert_eq!(status.state, RunState::Completed, "{status:?}");
        assert_eq!(status.mode, RunMode::Simulation);
        assert_eq!(status.progress.completed, 2);
        assert_eq!(lease.current(), Some(Owner::AutoClicker));
        drop(guard);
    }

    #[test]
    fn a_simulation_does_not_block_a_later_real_run() {
        let lease = InputLease::new();
        let c = WorkflowController::new(factory(), lease.clone());
        c.start_simulation(quick_plan(), "w-1", "Dry run").unwrap();
        let simulated = wait_for(&c, |s| s.state == RunState::Completed);
        assert_eq!(simulated.mode, RunMode::Simulation);
        assert_eq!(lease.current(), None);

        c.start(quick_plan(), "w-1", "Real run").unwrap();
        let real = wait_for(&c, |s| s.state == RunState::Completed);
        assert_eq!(real.state, RunState::Completed, "{real:?}");
        assert_eq!(real.mode, RunMode::Real);
    }

    #[test]
    fn a_refused_start_replaces_the_previous_run_status() {
        let lease = InputLease::new();
        let c = WorkflowController::new(factory(), lease.clone());
        c.start_simulation(quick_plan(), "w-previous", "Previous run")
            .unwrap();
        let previous = wait_for(&c, |s| s.state == RunState::Completed);
        assert_eq!(previous.progress.completed, 2);

        let guard = lease.acquire(Owner::AutoClicker).unwrap();
        let error = c
            .start(quick_plan(), "w-refused", "Refused run")
            .unwrap_err();
        assert!(matches!(error, WorkflowError::LeaseConflict(_)));
        let status = c.status();
        assert_eq!(status.state, RunState::Failed);
        assert_eq!(status.workflow_id.as_deref(), Some("w-refused"));
        assert_eq!(status.workflow_name.as_deref(), Some("Refused run"));
        assert_eq!(status.progress.completed, 0);
        assert_eq!(status.progress.step, 0);
        assert!(status.progress.trace.is_empty());
        drop(guard);
    }

    #[test]
    fn a_real_run_holds_the_single_active_slot_against_simulation() {
        let c = WorkflowController::new(factory(), InputLease::new());
        c.start(hold_plan(), "w-1", "Hold").unwrap();
        let error = c
            .start_simulation(quick_plan(), "w-1", "Dry run")
            .unwrap_err();
        assert_eq!(error, WorkflowError::AlreadyRunning);
        c.shutdown(Duration::from_secs(1));
    }
}
