//! Workflow execution: runs a validated linear plan on one worker thread.
//!
//! Composition, not a new engine: mouse and key input go through the same
//! [`MacroInput`] device the macro player uses, key combinations use the Key Presser's
//! [`PressPlan`] and press loop, and a Run Macro node calls the macro playback engine
//! inline. The workflow holds the shared input lease for the whole run, so the macro
//! engine is never asked to acquire it a second time.
//!
//! Cancellation and emergency stop use the same cooperative flag pattern as every
//! other automation: no thread is killed, and every press that succeeded is released
//! on every exit path (completion, stop, pause boundary, input failure, shutdown).
//!
//! Pause is honoured at node boundaries, and inside a Delay node or a Run Macro node.
//! A Key Press node finishes its hold before pausing, so a key is never left down.

use super::validate::{PlannedAction, PlannedStep, WorkflowPlan};
use crate::clicker::config::MouseButton;
use crate::keyboard::engine::{run_presses, KeyRef, KeyboardInput, PressPlan};
use crate::macros::playback::{
    run_playback, Control as PlaybackControl, MacroInput, PlaybackOutcome,
};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// How often a paused or waiting workflow wakes to check its flags.
const POLL: Duration = Duration::from_millis(5);
/// Longest single sleep slice while waiting out a delay.
const DELAY_SLICE: Duration = Duration::from_millis(10);

/// Live position of a run. `node_id` is the node being executed right now.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// 0-based index of the current node, or the last node once finished.
    pub index: usize,
    /// Number of executable nodes (Start and End excluded).
    pub total: usize,
    /// Nodes that finished successfully.
    pub completed: usize,
    pub node_id: Option<String>,
}

/// Stop, pause and progress for one workflow run.
#[derive(Clone, Default)]
pub struct Control {
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    progress: Arc<Mutex<Progress>>,
    /// Playback control of the Run Macro node that is executing right now, so a stop
    /// or pause reaches the macro engine between its own events.
    macro_control: Arc<Mutex<Option<PlaybackControl>>>,
    /// Shared target policy. Nested macro playback receives the same handle, so it
    /// cannot bypass the workflow's lock.
    safety: Arc<Mutex<Option<crate::input::safety::InputSafety>>>,
}

impl Control {
    pub fn new(progress: Progress) -> Self {
        Self {
            stop: Arc::new(AtomicBool::new(false)),
            paused: Arc::new(AtomicBool::new(false)),
            progress: Arc::new(Mutex::new(progress)),
            macro_control: Arc::new(Mutex::new(None)),
            safety: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_safety(&self, safety: crate::input::safety::InputSafety) {
        *self.safety.lock().expect("safety lock poisoned") = Some(safety);
    }

    pub fn safety(&self) -> Option<crate::input::safety::InputSafety> {
        self.safety.lock().expect("safety lock poisoned").clone()
    }

    pub fn safety_failure(&self) -> Option<String> {
        self.safety()
            .as_ref()
            .and_then(crate::input::safety::safety_failure)
    }

    fn check_safety(&self) -> Result<(), String> {
        match self.safety() {
            Some(safety) => safety.check_hold(),
            None => Ok(()),
        }
    }

    pub fn request_stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(control) = self
            .macro_control
            .lock()
            .expect("macro control lock poisoned")
            .as_ref()
        {
            control.request_stop();
        }
    }

    pub fn stop_requested(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    fn stop_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.stop)
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::Relaxed);
        if let Some(control) = self
            .macro_control
            .lock()
            .expect("macro control lock poisoned")
            .as_ref()
        {
            control.set_paused(paused);
        }
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::Relaxed)
    }

    pub fn progress(&self) -> Progress {
        self.progress
            .lock()
            .expect("progress lock poisoned")
            .clone()
    }

    fn publish(&self, progress: Progress) {
        *self.progress.lock().expect("progress lock poisoned") = progress;
    }

    fn install_macro(&self, control: PlaybackControl) {
        *self
            .macro_control
            .lock()
            .expect("macro control lock poisoned") = Some(control);
    }

    fn clear_macro(&self) {
        *self
            .macro_control
            .lock()
            .expect("macro control lock poisoned") = None;
    }
}

/// How a run ended. `completed` counts nodes that finished successfully, so a failed
/// node is never included.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Completed {
        completed: usize,
    },
    Stopped {
        completed: usize,
    },
    Failed {
        completed: usize,
        node_id: String,
        message: String,
    },
}

/// Holds the run's flags for tests and shares the pause/stop state with the executor.
fn wait_while_paused(control: &Control) -> bool {
    while control.is_paused() {
        if control.stop_requested() || control.check_safety().is_err() {
            return false;
        }
        thread::sleep(POLL);
    }
    !control.stop_requested() && control.check_safety().is_ok()
}

/// Waits `duration`, pausing the countdown while paused. Returns false when stopped.
fn delay(duration: Duration, control: &Control) -> bool {
    let mut remaining = duration;
    while remaining > Duration::ZERO {
        if !wait_while_paused(control) {
            return false;
        }
        if control.stop_requested() || control.check_safety().is_err() {
            return false;
        }
        let started = Instant::now();
        thread::sleep(remaining.min(DELAY_SLICE));
        remaining = remaining.saturating_sub(started.elapsed());
    }
    !control.stop_requested()
}

/// Click adapter over the macro device, so the click can move the cursor first.
fn click(
    input: &mut dyn MacroInput,
    button: MouseButton,
    x: i32,
    y: i32,
    count: u32,
    interval: Duration,
    control: &Control,
) -> Result<bool, String> {
    input
        .move_to(x, y)
        .map_err(|e| format!("Could not move the cursor: {e}"))?;
    for index in 0..count {
        if control.stop_requested() || !wait_while_paused(control) {
            return Ok(false);
        }
        input
            .mouse_down(button)
            .map_err(|e| format!("Could not press the mouse button: {e}"))?;
        if let Err(e) = input.mouse_up(button) {
            // A press that succeeded must not stay down, even when the release failed.
            let _ = input.mouse_up(button);
            return Err(format!("Could not release the mouse button: {e}"));
        }
        if index + 1 < count && !delay(interval, control) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Bridges the workflow device to the Key Presser engine's keyboard trait.
struct WorkflowKeys<'a> {
    input: &'a mut dyn MacroInput,
}

impl KeyboardInput for WorkflowKeys<'_> {
    fn key_down(&mut self, key: &KeyRef) -> Result<(), crate::input::InputError> {
        self.input.key_down(key)
    }
    fn key_up(&mut self, key: &KeyRef) -> Result<(), crate::input::InputError> {
        self.input.key_up(key)
    }
    fn check_hold(&self) -> Result<(), crate::input::InputError> {
        self.input.check_hold()
    }
}

fn key_press(
    input: &mut dyn MacroInput,
    plan: &PressPlan,
    control: &Control,
) -> Result<bool, String> {
    let mut keys = WorkflowKeys { input };
    match run_presses(&mut keys, plan, &control.stop_flag()) {
        crate::clicker::engine::RunOutcome::Completed(_) => Ok(true),
        crate::clicker::engine::RunOutcome::Stopped(_) => Ok(false),
        crate::clicker::engine::RunOutcome::Failed { message, .. } => Err(format!(
            "Could not press {combo}: {message}",
            combo = plan.combo.label()
        )),
    }
}

fn run_macro(
    input: &mut dyn MacroInput,
    plan: &crate::macros::playback::PlaybackPlan,
    name: &str,
    control: &Control,
) -> Result<bool, String> {
    let playback = PlaybackControl::new(Default::default());
    if let Some(safety) = control.safety() {
        playback.set_safety(safety);
    }
    playback.set_paused(control.is_paused());
    control.install_macro(playback.clone());
    let outcome = run_playback(input, plan, &playback);
    control.clear_macro();
    match outcome {
        PlaybackOutcome::Completed(_) => Ok(true),
        PlaybackOutcome::Stopped(_) => Ok(false),
        PlaybackOutcome::Failed { message, .. } => {
            Err(format!("Macro \"{name}\" failed: {message}"))
        }
    }
}

fn run_step(
    input: &mut dyn MacroInput,
    step: &PlannedStep,
    control: &Control,
) -> Result<bool, String> {
    match &step.action {
        PlannedAction::Delay { duration } => Ok(delay(*duration, control)),
        PlannedAction::MouseClick {
            button,
            x,
            y,
            count,
            interval,
        } => click(input, *button, *x, *y, *count, *interval, control),
        PlannedAction::KeyPress { plan } => key_press(input, plan, control),
        PlannedAction::RunMacro { name, plan } => run_macro(input, plan, name, control),
    }
}

/// Runs the plan to completion, stop or failure. Never leaves synthetic input held.
pub fn run_plan(input: &mut dyn MacroInput, plan: &WorkflowPlan, control: &Control) -> Outcome {
    let total = plan.steps.len();
    control.publish(Progress {
        index: 0,
        total,
        completed: 0,
        node_id: None,
    });
    let mut completed = 0;
    for (index, step) in plan.steps.iter().enumerate() {
        if !wait_while_paused(control) {
            if let Some(message) = control.safety_failure() {
                return Outcome::Failed {
                    completed,
                    node_id: step.node_id.clone(),
                    message: format!("{} failed: {message}", step.title),
                };
            }
            return Outcome::Stopped { completed };
        }
        control.publish(Progress {
            index,
            total,
            completed,
            node_id: Some(step.node_id.clone()),
        });
        match run_step(input, step, control) {
            Ok(true) => {
                completed += 1;
                control.publish(Progress {
                    index,
                    total,
                    completed,
                    node_id: Some(step.node_id.clone()),
                });
            }
            Ok(false) => {
                if let Some(message) = control.safety_failure() {
                    return Outcome::Failed {
                        completed,
                        node_id: step.node_id.clone(),
                        message: format!("{} failed: {message}", step.title),
                    };
                }
                return Outcome::Stopped { completed };
            }
            Err(message) => {
                return Outcome::Failed {
                    completed,
                    node_id: step.node_id.clone(),
                    // The node title is shown instead of its internal id.
                    message: format!("{} failed: {message}", step.title),
                };
            }
        }
    }
    Outcome::Completed { completed }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keyboard::combo::KeyCombo;
    use crate::macros::model::{EventKind, MacroEvent};
    use crate::macros::playback::PlaybackPlan;

    #[derive(Default)]
    struct FakeDevice {
        log: Vec<String>,
        held: Vec<String>,
        fail_on_send: Option<usize>,
        sends: usize,
    }

    impl FakeDevice {
        fn note(&mut self, line: String) -> Result<(), crate::input::InputError> {
            let index = self.sends;
            self.sends += 1;
            if self.fail_on_send == Some(index) {
                return Err(crate::input::InputError::Send("boom".into()));
            }
            self.log.push(line);
            Ok(())
        }
    }

    impl MacroInput for FakeDevice {
        fn move_to(&mut self, x: i32, y: i32) -> Result<(), crate::input::InputError> {
            self.note(format!("move {x},{y}"))
        }
        fn mouse_down(&mut self, button: MouseButton) -> Result<(), crate::input::InputError> {
            self.note(format!("down {button:?}"))?;
            self.held.push(format!("{button:?}"));
            Ok(())
        }
        fn mouse_up(&mut self, button: MouseButton) -> Result<(), crate::input::InputError> {
            self.note(format!("up {button:?}"))?;
            self.held.retain(|b| *b != format!("{button:?}"));
            Ok(())
        }
        fn key_down(&mut self, key: &KeyRef) -> Result<(), crate::input::InputError> {
            self.note(format!("kdown {key:?}"))?;
            self.held.push(format!("{key:?}"));
            Ok(())
        }
        fn key_up(&mut self, key: &KeyRef) -> Result<(), crate::input::InputError> {
            self.note(format!("kup {key:?}"))?;
            self.held.retain(|k| *k != format!("{key:?}"));
            Ok(())
        }
    }

    fn click_step(id: &str, count: u32) -> PlannedStep {
        PlannedStep {
            node_id: id.into(),
            title: "Click".into(),
            action: PlannedAction::MouseClick {
                button: MouseButton::Left,
                x: 100,
                y: 200,
                count,
                interval: Duration::from_millis(0),
            },
        }
    }

    fn delay_step(id: &str, ms: u64) -> PlannedStep {
        PlannedStep {
            node_id: id.into(),
            title: "Wait".into(),
            action: PlannedAction::Delay {
                duration: Duration::from_millis(ms),
            },
        }
    }

    fn key_step(id: &str, combo: &str, count: u32, hold_ms: u64) -> PlannedStep {
        PlannedStep {
            node_id: id.into(),
            title: "Press".into(),
            action: PlannedAction::KeyPress {
                plan: PressPlan {
                    combo: KeyCombo::parse(combo).unwrap(),
                    hold_ms,
                    interval_ms: 0,
                    start_delay_ms: 0,
                    repeat_count: Some(u64::from(count)),
                },
            },
        }
    }

    fn macro_step(id: &str) -> PlannedStep {
        let events = vec![
            MacroEvent::new(0, EventKind::KeyDown { key: "Ctrl".into() }),
            MacroEvent::new(0, EventKind::KeyDown { key: "A".into() }),
            MacroEvent::new(0, EventKind::KeyUp { key: "A".into() }),
            MacroEvent::new(0, EventKind::KeyUp { key: "Ctrl".into() }),
        ];
        PlannedStep {
            node_id: id.into(),
            title: "Run macro".into(),
            action: PlannedAction::RunMacro {
                name: "Select all".into(),
                plan: PlaybackPlan::build(&events, 1, 1.0, 0).unwrap(),
            },
        }
    }

    fn plan(steps: Vec<PlannedStep>) -> WorkflowPlan {
        WorkflowPlan { steps }
    }

    #[test]
    fn runs_steps_in_order() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let outcome = run_plan(
            &mut device,
            &plan(vec![
                click_step("n-1", 1),
                delay_step("n-2", 5),
                key_step("n-3", "Ctrl+Shift+H", 1, 0),
            ]),
            &control,
        );
        assert_eq!(outcome, Outcome::Completed { completed: 3 });
        assert_eq!(
            device.log,
            vec![
                "move 100,200",
                "down Left",
                "up Left",
                "kdown Modifier(Ctrl)",
                "kdown Modifier(Shift)",
                "kdown Primary(Char('h'))",
                "kup Primary(Char('h'))",
                "kup Modifier(Shift)",
                "kup Modifier(Ctrl)",
            ]
        );
        assert!(device.held.is_empty());
        let progress = control.progress();
        assert_eq!(progress.total, 3);
        assert_eq!(progress.completed, 3);
        assert_eq!(progress.node_id.as_deref(), Some("n-3"));
    }

    #[test]
    fn a_mouse_click_honours_its_count() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let outcome = run_plan(&mut device, &plan(vec![click_step("n-1", 3)]), &control);
        assert_eq!(outcome, Outcome::Completed { completed: 1 });
        assert_eq!(device.log.iter().filter(|l| *l == "down Left").count(), 3);
        assert_eq!(device.log.len(), 7);
        assert!(device.held.is_empty());
    }

    #[test]
    fn a_key_press_holds_and_releases() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let started = Instant::now();
        let outcome = run_plan(
            &mut device,
            &plan(vec![key_step("n-1", "E", 2, 40)]),
            &control,
        );
        assert_eq!(outcome, Outcome::Completed { completed: 1 });
        assert!(started.elapsed() >= Duration::from_millis(70));
        assert_eq!(
            device.log,
            vec![
                "kdown Primary(Char('e'))",
                "kup Primary(Char('e'))",
                "kdown Primary(Char('e'))",
                "kup Primary(Char('e'))"
            ]
        );
        assert!(device.held.is_empty());
    }

    #[test]
    fn a_run_macro_node_uses_the_macro_engine() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let outcome = run_plan(&mut device, &plan(vec![macro_step("n-m")]), &control);
        assert_eq!(outcome, Outcome::Completed { completed: 1 });
        assert_eq!(
            device.log,
            vec![
                "kdown Modifier(Ctrl)",
                "kdown Primary(Char('a'))",
                "kup Primary(Char('a'))",
                "kup Modifier(Ctrl)",
            ]
        );
        assert!(device.held.is_empty());
    }

    #[test]
    fn a_delay_is_actually_waited() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let started = Instant::now();
        run_plan(&mut device, &plan(vec![delay_step("n-1", 60)]), &control);
        assert!(
            started.elapsed() >= Duration::from_millis(50),
            "{:?}",
            started.elapsed()
        );
        assert!(device.log.is_empty());
    }

    #[test]
    fn stop_during_a_delay_ends_the_run_without_running_the_rest() {
        let mut device = FakeDevice::default();
        control_stop_during(&mut device, delay_step("n-1", 5_000), |elapsed| {
            assert!(elapsed < Duration::from_millis(500), "{elapsed:?}");
        });
        assert!(device.log.is_empty());
    }

    #[test]
    fn stop_during_a_hold_releases_the_key() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let plan = plan(vec![key_step("n-1", "Ctrl+Shift+K", 1, 5_000)]);
        let stopper = {
            let control = control.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(60));
                let requested = Instant::now();
                control.request_stop();
                requested
            })
        };
        let outcome = run_plan(&mut device, &plan, &control);
        let requested_at = stopper.join().unwrap();
        assert_eq!(outcome, Outcome::Stopped { completed: 0 });
        assert!(
            requested_at.elapsed() < Duration::from_millis(300),
            "{:?}",
            requested_at.elapsed()
        );
        assert!(device.held.is_empty(), "held input: {:?}", device.held);
        assert_eq!(
            device.log,
            vec![
                "kdown Modifier(Ctrl)",
                "kdown Modifier(Shift)",
                "kdown Primary(Char('k'))",
                "kup Primary(Char('k'))",
                "kup Modifier(Shift)",
                "kup Modifier(Ctrl)",
            ]
        );
    }

    #[test]
    fn stop_during_a_run_macro_node_releases_the_macro_keys() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        // A macro that holds Ctrl+A for two seconds.
        let events = vec![
            MacroEvent::new(0, EventKind::KeyDown { key: "Ctrl".into() }),
            MacroEvent::new(0, EventKind::KeyDown { key: "A".into() }),
            MacroEvent::new(2_000, EventKind::KeyUp { key: "A".into() }),
            MacroEvent::new(0, EventKind::KeyUp { key: "Ctrl".into() }),
        ];
        let step = PlannedStep {
            node_id: "n-m".into(),
            title: "Run macro".into(),
            action: PlannedAction::RunMacro {
                name: "Hold".into(),
                plan: PlaybackPlan::build(&events, 1, 1.0, 0).unwrap(),
            },
        };
        let stopper = {
            let control = control.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(50));
                control.request_stop();
            })
        };
        let outcome = run_plan(&mut device, &plan(vec![step]), &control);
        stopper.join().unwrap();
        assert_eq!(outcome, Outcome::Stopped { completed: 0 });
        assert!(device.held.is_empty(), "held input: {:?}", device.held);
    }

    #[test]
    fn a_failed_step_reports_its_node_and_stops() {
        let mut device = FakeDevice {
            fail_on_send: Some(2),
            ..Default::default()
        };
        let control = Control::new(Progress::default());
        let outcome = run_plan(
            &mut device,
            &plan(vec![click_step("n-1", 1), click_step("n-2", 1)]),
            &control,
        );
        match outcome {
            Outcome::Failed {
                completed,
                node_id,
                message,
            } => {
                assert_eq!(completed, 0);
                assert_eq!(node_id, "n-1");
                assert!(message.contains("release the mouse button"), "{message}");
            }
            other => panic!("unexpected outcome: {other:?}"),
        }
        assert!(device.held.is_empty());
    }

    #[test]
    fn a_failure_in_the_second_step_keeps_the_first_counted() {
        let mut device = FakeDevice {
            fail_on_send: Some(3),
            ..Default::default()
        };
        let control = Control::new(Progress::default());
        let outcome = run_plan(
            &mut device,
            &plan(vec![click_step("n-1", 1), click_step("n-2", 1)]),
            &control,
        );
        match outcome {
            Outcome::Failed {
                completed,
                node_id,
                message,
            } => {
                assert_eq!(completed, 1);
                assert_eq!(node_id, "n-2");
                assert!(message.contains("Click failed"), "{message}");
            }
            other => panic!("unexpected outcome: {other:?}"),
        }
    }

    #[test]
    fn pause_stops_between_nodes_until_resumed() {
        let control = Control::new(Progress::default());
        control.set_paused(true);
        let runner = {
            let control = control.clone();
            thread::spawn(move || {
                let mut device = FakeDevice::default();
                let outcome = run_plan(&mut device, &plan(vec![click_step("n-1", 1)]), &control);
                (outcome, device.log)
            })
        };
        thread::sleep(Duration::from_millis(30));
        control.set_paused(false);
        let (outcome, log) = runner.join().unwrap();
        assert_eq!(outcome, Outcome::Completed { completed: 1 });
        assert_eq!(log, vec!["move 100,200", "down Left", "up Left"]);
    }

    #[test]
    fn stop_while_paused_ends_the_run_and_releases_nothing_extra() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        control.set_paused(true);
        control.request_stop();
        control.set_paused(false);
        assert_eq!(
            run_plan(&mut device, &plan(vec![click_step("n-1", 1)]), &control),
            Outcome::Stopped { completed: 0 }
        );
        assert!(device.log.is_empty());
    }

    #[test]
    fn an_empty_plan_completes_immediately() {
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        assert_eq!(
            run_plan(&mut device, &plan(vec![]), &control),
            Outcome::Completed { completed: 0 }
        );
        assert_eq!(control.progress().total, 0);
    }

    /// Runs one step and requests a stop shortly after it starts.
    fn control_stop_during(
        device: &mut FakeDevice,
        step: PlannedStep,
        check: impl FnOnce(Duration),
    ) {
        let control = Control::new(Progress::default());
        let stopper = {
            let control = control.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(30));
                let requested = Instant::now();
                control.request_stop();
                requested
            })
        };
        let started = Instant::now();
        let outcome = run_plan(device, &plan(vec![step]), &control);
        let requested_at = stopper.join().unwrap();
        assert_eq!(outcome, Outcome::Stopped { completed: 0 });
        check(requested_at.elapsed());
        assert!(started.elapsed() < Duration::from_millis(1_000));
    }
}
