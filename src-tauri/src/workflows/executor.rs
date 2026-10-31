//! Workflow execution: runs a validated cursor program on one worker thread.
//!
//! The engine is deliberately a loop over a cursor, not recursive graph traversal.
//! Each node has named outgoing ports; a Condition selects True or False and a Loop
//! selects Body or Exit. Loop bodies are structured and return through the Loop's
//! `body` target port, so every iteration is bounded and visible in the live state.
//!
//! Composition, not a new automation engine: mouse/key input goes through the same
//! [`MacroInput`] device the macro player uses, key combinations use the Key Presser's
//! [`PressPlan`] and press loop, and a Run Macro node calls the macro playback engine
//! inline. The workflow holds the shared input lease for the whole run; Run Macro
//! never acquires it again, so nested macros cannot deadlock.
//!
//! Cancellation and emergency stop use the same cooperative flag pattern as every
//! other automation. Every press that succeeded is released on every exit path.

use super::model::{
    Comparison, ConditionSpec, LoopMode, Operand, Port, VariableValue, MAX_EXECUTION_MS,
    MAX_EXECUTION_STEPS, MAX_LOOP_ITERATIONS, MAX_TRACE_ENTRIES,
};
use super::validate::{PlannedAction, PlannedNode, Transition, WorkflowPlan};
use crate::clicker::config::MouseButton;
use crate::clicker::engine::RunOutcome;
use crate::keyboard::engine::{run_presses, KeyRef, KeyboardInput, PressPlan};
use crate::macros::playback::{
    run_playback, Control as PlaybackControl, MacroInput, PlaybackOutcome,
};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// How often a paused or waiting workflow wakes to check its flags.
const POLL: Duration = Duration::from_millis(5);
/// Longest single sleep slice while waiting out a delay.
const DELAY_SLICE: Duration = Duration::from_millis(10);

/// One bounded trace row. It deliberately stores node identity, the action kind and
/// the event, never key names, click coordinates or window contents.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TraceEntry {
    pub step: u64,
    pub node_id: String,
    /// Sanitized node name. Unlabelled input nodes use a generic action name, so a
    /// trace never exposes the keys or coordinates a workflow is configured to send.
    pub title: String,
    pub action: String,
    pub event: String,
    /// Milliseconds since the run started. Uses simulated time in a dry run.
    pub elapsed_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loop_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loop_iteration: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

/// Live position and observability for a run.
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// 0-based step index. Kept for the Phase 3A UI shape.
    pub index: usize,
    /// Number of executable nodes in the program (not counting loop repetitions).
    pub total: usize,
    /// Completed node executions, including loop repetitions.
    pub completed: usize,
    pub node_id: Option<String>,
    /// The last node that completed successfully, if any.
    pub last_node_id: Option<String>,
    /// Steps started so far, bounded by `max_steps`.
    pub step: u64,
    pub max_steps: u64,
    pub elapsed_ms: u64,
    pub loop_id: Option<String>,
    pub loop_iteration: Option<u32>,
    /// Last branch/loop port selected: `true`, `false`, `body` or `exit`.
    pub branch: Option<String>,
    pub branch_source: Option<String>,
    pub variables: BTreeMap<String, VariableValue>,
    pub trace: Vec<TraceEntry>,
}

/// Time source for one run. Production uses the wall clock; a dry run uses a
/// simulated clock so delays advance instantly and timeout tests never sleep.
#[derive(Debug)]
pub struct ExecutionClock {
    source: ClockSource,
}

#[derive(Debug)]
enum ClockSource {
    System(Instant),
    Simulated(AtomicU64),
}

impl ExecutionClock {
    pub fn system() -> Self {
        Self {
            source: ClockSource::System(Instant::now()),
        }
    }

    pub fn simulated() -> Self {
        Self {
            source: ClockSource::Simulated(AtomicU64::new(0)),
        }
    }

    pub fn is_simulated(&self) -> bool {
        matches!(self.source, ClockSource::Simulated(_))
    }

    pub fn elapsed_ms(&self) -> u64 {
        match &self.source {
            ClockSource::System(started) => {
                started.elapsed().as_millis().min(u64::MAX as u128) as u64
            }
            ClockSource::Simulated(elapsed) => elapsed.load(Ordering::Relaxed),
        }
    }

    /// Advances simulated time. A wall clock is never changed by this call.
    pub fn advance(&self, duration: Duration) {
        if let ClockSource::Simulated(elapsed) = &self.source {
            let step = duration.as_millis().min(u64::MAX as u128) as u64;
            let _ = elapsed.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |current| {
                Some(current.saturating_add(step))
            });
        }
    }
}

/// The run's pause plus a bounded execution trace. `live` freezes elapsed time once
/// the worker returns, so a completed run does not keep counting.
#[derive(Clone)]
pub struct Control {
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    progress: Arc<Mutex<Progress>>,
    macro_control: Arc<Mutex<Option<PlaybackControl>>>,
    safety: Arc<Mutex<Option<crate::input::safety::InputSafety>>>,
    clock: Arc<ExecutionClock>,
    live: Arc<AtomicBool>,
}

impl Control {
    pub fn new(progress: Progress) -> Self {
        Self::with_clock(progress, Arc::new(ExecutionClock::system()))
    }

    /// A dry run: delays are simulated, no device is created, no safety preflight or
    /// input lease is needed, and every action reports as simulated.
    pub fn simulated(progress: Progress) -> Self {
        Self::with_clock(progress, Arc::new(ExecutionClock::simulated()))
    }

    pub fn with_clock(progress: Progress, clock: Arc<ExecutionClock>) -> Self {
        Self {
            stop: Arc::new(AtomicBool::new(false)),
            paused: Arc::new(AtomicBool::new(false)),
            progress: Arc::new(Mutex::new(progress)),
            macro_control: Arc::new(Mutex::new(None)),
            safety: Arc::new(Mutex::new(None)),
            clock,
            live: Arc::new(AtomicBool::new(true)),
        }
    }

    pub fn is_simulation(&self) -> bool {
        self.clock.is_simulated()
    }

    /// Advances simulated time. Used by the executor for dry-run actions and by
    /// deterministic timeout tests; a real run's wall clock ignores it.
    pub fn advance_time(&self, duration: Duration) {
        self.clock.advance(duration);
    }

    pub fn timed_out(&self) -> bool {
        self.elapsed_ms() >= MAX_EXECUTION_MS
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
        let mut progress = self
            .progress
            .lock()
            .expect("progress lock poisoned")
            .clone();
        if self.live.load(Ordering::Relaxed) {
            progress.elapsed_ms = self.elapsed_ms();
        }
        progress
    }

    pub fn elapsed_ms(&self) -> u64 {
        self.clock.elapsed_ms()
    }

    fn publish(&self, mut progress: Progress) {
        progress.elapsed_ms = self.elapsed_ms();
        *self.progress.lock().expect("progress lock poisoned") = progress;
    }

    pub(crate) fn finish(&self) {
        self.live.store(false, Ordering::Relaxed);
        let mut progress = self
            .progress
            .lock()
            .expect("progress lock poisoned")
            .clone();
        progress.elapsed_ms = self.elapsed_ms();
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

/// How a run ended. `completed` counts node executions that finished successfully.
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
    if control.is_simulation() {
        if !wait_while_paused(control) {
            return false;
        }
        control.advance_time(duration);
        return !control.stop_requested() && control.check_safety().is_ok();
    }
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
    spec: crate::input::coordinates::CoordinateSpec,
    count: u32,
    interval: Duration,
    control: &Control,
) -> Result<bool, String> {
    input
        .move_to_coordinate(spec)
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
        RunOutcome::Completed(_) => Ok(true),
        RunOutcome::Stopped(_) => Ok(false),
        RunOutcome::Failed { message, .. } => Err(format!(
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

fn action_name(action: &PlannedAction) -> &'static str {
    match action {
        PlannedAction::MouseClick { .. } => "mouseClick",
        PlannedAction::KeyPress { .. } => "keyPress",
        PlannedAction::Delay { .. } => "delay",
        PlannedAction::RunMacro { .. } => "runMacro",
        PlannedAction::SetVariable { .. } => "setVariable",
        PlannedAction::IncrementVariable { .. } => "incrementVariable",
        PlannedAction::Condition { .. } => "condition",
        PlannedAction::Loop { .. } => "loop",
    }
}

fn trace(progress: &mut Progress, node: &PlannedNode, control: &Control, event: impl Into<String>) {
    progress.trace.push(TraceEntry {
        step: progress.step,
        node_id: node.node_id.clone(),
        title: node.trace_title.clone(),
        action: action_name(&node.action).into(),
        event: event.into(),
        elapsed_ms: control.elapsed_ms(),
        loop_id: progress.loop_id.clone(),
        loop_iteration: progress.loop_iteration,
        branch: progress.branch.clone(),
    });
    if progress.trace.len() > MAX_TRACE_ENTRIES {
        let excess = progress.trace.len() - MAX_TRACE_ENTRIES;
        progress.trace.drain(0..excess);
    }
}

fn resolve_operand(
    operand: &Operand,
    variables: &BTreeMap<String, VariableValue>,
) -> Result<VariableValue, String> {
    match operand {
        Operand::Literal { value } => Ok(value.clone()),
        Operand::Variable { name } => variables
            .get(name)
            .cloned()
            .ok_or_else(|| format!("the variable \"{name}\" is not available.")),
    }
}

fn compare_values(
    left: &VariableValue,
    op: Comparison,
    right: Option<&VariableValue>,
) -> Result<bool, String> {
    match op {
        Comparison::IsTrue | Comparison::IsFalse => match left {
            VariableValue::Boolean(value) => Ok(if op == Comparison::IsTrue {
                *value
            } else {
                !*value
            }),
            _ => Err(format!("\"{}\" needs a Boolean left side.", op.symbol())),
        },
        Comparison::Eq | Comparison::Ne => {
            let right = right.ok_or_else(|| "the comparison has no right side.".to_string())?;
            let equal = match (left, right) {
                (VariableValue::Number(a), VariableValue::Number(b)) => a == b,
                (VariableValue::Boolean(a), VariableValue::Boolean(b)) => a == b,
                (VariableValue::String(a), VariableValue::String(b)) => a == b,
                _ => {
                    return Err("the comparison mixes two different value types.".into());
                }
            };
            Ok(if op == Comparison::Eq { equal } else { !equal })
        }
        Comparison::Lt | Comparison::Lte | Comparison::Gt | Comparison::Gte => {
            let (VariableValue::Number(a), Some(VariableValue::Number(b))) = (left, right) else {
                return Err("numeric comparisons need two Number values.".into());
            };
            Ok(match op {
                Comparison::Lt => a < b,
                Comparison::Lte => a <= b,
                Comparison::Gt => a > b,
                Comparison::Gte => a >= b,
                _ => unreachable!(),
            })
        }
    }
}

fn evaluate_condition(
    condition: &ConditionSpec,
    variables: &BTreeMap<String, VariableValue>,
) -> Result<bool, String> {
    let left = resolve_operand(&condition.left, variables)?;
    let right = condition
        .right
        .as_ref()
        .map(|value| resolve_operand(value, variables))
        .transpose()?;
    compare_values(&left, condition.op, right.as_ref())
}

fn fail(
    control: &Control,
    completed: usize,
    node_id: impl Into<String>,
    message: impl Into<String>,
    progress: &mut Progress,
) -> Outcome {
    let node_id = node_id.into();
    progress.trace.push(TraceEntry {
        step: progress.step,
        node_id: node_id.clone(),
        title: progress
            .node_id
            .clone()
            .unwrap_or_else(|| "Workflow".into()),
        action: "error".into(),
        event: "failed".into(),
        elapsed_ms: control.elapsed_ms(),
        loop_id: progress.loop_id.clone(),
        loop_iteration: progress.loop_iteration,
        branch: progress.branch.clone(),
    });
    if progress.trace.len() > MAX_TRACE_ENTRIES {
        let excess = progress.trace.len() - MAX_TRACE_ENTRIES;
        progress.trace.drain(0..excess);
    }
    control.publish(progress.clone());
    Outcome::Failed {
        completed,
        node_id,
        message: message.into(),
    }
}

fn stop_outcome(
    control: &Control,
    completed: usize,
    node: &PlannedNode,
    progress: &mut Progress,
) -> Outcome {
    if let Some(message) = control.safety_failure() {
        return fail(
            control,
            completed,
            node.node_id.clone(),
            format!("{} failed: {message}", node.title),
            progress,
        );
    }
    progress.trace.push(TraceEntry {
        step: progress.step,
        node_id: node.node_id.clone(),
        title: node.trace_title.clone(),
        action: action_name(&node.action).into(),
        event: "stopped".into(),
        elapsed_ms: control.elapsed_ms(),
        loop_id: progress.loop_id.clone(),
        loop_iteration: progress.loop_iteration,
        branch: progress.branch.clone(),
    });
    if progress.trace.len() > MAX_TRACE_ENTRIES {
        let excess = progress.trace.len() - MAX_TRACE_ENTRIES;
        progress.trace.drain(0..excess);
    }
    control.publish(progress.clone());
    Outcome::Stopped { completed }
}

struct LoopFrame {
    loop_id: String,
    iteration: u32,
}

/// Runs the program to completion, stop or failure. Never leaves synthetic input held.
fn run_cursor(
    mut input: Option<&mut dyn MacroInput>,
    plan: &WorkflowPlan,
    control: &Control,
) -> Outcome {
    let mut variables: BTreeMap<String, VariableValue> = plan
        .variables
        .iter()
        .map(|variable| (variable.name.clone(), variable.initial.clone()))
        .collect();
    let mut progress = Progress {
        total: plan.total,
        max_steps: MAX_EXECUTION_STEPS,
        variables: variables.clone(),
        ..Progress::default()
    };
    control.publish(progress.clone());

    let mut cursor = plan.start.clone();
    let mut frames: Vec<LoopFrame> = Vec::new();
    let mut step = 0u64;
    let mut completed = 0usize;
    let mut came_from_body = false;

    while let Some(id) = cursor.clone() {
        if !wait_while_paused(control) {
            let node = plan.nodes.get(&id).cloned().unwrap_or_else(|| PlannedNode {
                node_id: id.clone(),
                title: "Workflow".into(),
                action: PlannedAction::Delay {
                    duration: Duration::ZERO,
                },
                next: None,
                true_branch: None,
                false_branch: None,
                body: None,
                exit: None,
                trace_title: "Workflow".into(),
            });
            return stop_outcome(control, completed, &node, &mut progress);
        }
        if control.timed_out() {
            return fail(
                control,
                completed,
                id.clone(),
                format!(
                    "Workflow exceeded the {} ms execution time limit.",
                    MAX_EXECUTION_MS
                ),
                &mut progress,
            );
        }
        if step >= MAX_EXECUTION_STEPS {
            return fail(
                control,
                completed,
                id.clone(),
                format!("Workflow reached the {MAX_EXECUTION_STEPS}-step execution limit."),
                &mut progress,
            );
        }
        let Some(node) = plan.nodes.get(&id) else {
            return fail(
                control,
                completed,
                id.clone(),
                "The validated program refers to a missing node.",
                &mut progress,
            );
        };
        step += 1;
        progress.index = step as usize;
        progress.step = step;
        progress.node_id = Some(id.clone());
        progress.variables = variables.clone();
        progress.loop_id = frames.last().map(|frame| frame.loop_id.clone());
        progress.loop_iteration = frames.last().map(|frame| frame.iteration);
        trace(&mut progress, node, control, "started");
        control.publish(progress.clone());

        let transition: Option<Transition> = match &node.action {
            PlannedAction::Delay { duration } => {
                if !delay(*duration, control) {
                    return stop_outcome(control, completed, node, &mut progress);
                }
                node.next.clone()
            }
            PlannedAction::MouseClick {
                button,
                mode,
                x,
                y,
                count,
                interval,
            } => {
                if control.is_simulation() {
                    node.next.clone()
                } else {
                    let device = input
                        .as_deref_mut()
                        .expect("a real run always has an input device");
                    match click(
                        device,
                        *button,
                        crate::input::coordinates::CoordinateSpec {
                            mode: *mode,
                            x: *x,
                            y: *y,
                        },
                        *count,
                        *interval,
                        control,
                    ) {
                        Ok(true) => node.next.clone(),
                        Ok(false) => return stop_outcome(control, completed, node, &mut progress),
                        Err(message) => {
                            return fail(
                                control,
                                completed,
                                node.node_id.clone(),
                                format!("{} failed: {message}", node.title),
                                &mut progress,
                            )
                        }
                    }
                }
            }
            PlannedAction::KeyPress { plan } => {
                if control.is_simulation() {
                    node.next.clone()
                } else {
                    let device = input
                        .as_deref_mut()
                        .expect("a real run always has an input device");
                    match key_press(device, plan, control) {
                        Ok(true) => node.next.clone(),
                        Ok(false) => return stop_outcome(control, completed, node, &mut progress),
                        Err(message) => {
                            return fail(
                                control,
                                completed,
                                node.node_id.clone(),
                                format!("{} failed: {message}", node.title),
                                &mut progress,
                            )
                        }
                    }
                }
            }
            PlannedAction::RunMacro { name, plan } => {
                if control.is_simulation() {
                    node.next.clone()
                } else {
                    let device = input
                        .as_deref_mut()
                        .expect("a real run always has an input device");
                    match run_macro(device, plan, name, control) {
                        Ok(true) => node.next.clone(),
                        Ok(false) => return stop_outcome(control, completed, node, &mut progress),
                        Err(message) => {
                            return fail(
                                control,
                                completed,
                                node.node_id.clone(),
                                format!("{} failed: {message}", node.title),
                                &mut progress,
                            )
                        }
                    }
                }
            }
            PlannedAction::SetVariable { name, value } => {
                let Some(existing) = variables.get(name) else {
                    return fail(
                        control,
                        completed,
                        node.node_id.clone(),
                        format!(
                            "{} failed: the variable \"{name}\" is not available.",
                            node.title
                        ),
                        &mut progress,
                    );
                };
                if existing.kind() != value.kind() {
                    return fail(
                        control,
                        completed,
                        node.node_id.clone(),
                        format!(
                            "{} failed: the value type does not match the variable.",
                            node.title
                        ),
                        &mut progress,
                    );
                }
                variables.insert(name.clone(), value.clone());
                node.next.clone()
            }
            PlannedAction::IncrementVariable { name, by } => {
                let Some(VariableValue::Number(current)) = variables.get(name).cloned() else {
                    return fail(
                        control,
                        completed,
                        node.node_id.clone(),
                        format!("{} failed: \"{name}\" is not a Number.", node.title),
                        &mut progress,
                    );
                };
                let next = current + *by;
                if !next.is_finite() {
                    return fail(
                        control,
                        completed,
                        node.node_id.clone(),
                        format!("{} failed: the increment is not finite.", node.title),
                        &mut progress,
                    );
                }
                variables.insert(name.clone(), VariableValue::Number(next));
                node.next.clone()
            }
            PlannedAction::Condition { condition } => {
                let selected = match evaluate_condition(condition, &variables) {
                    Ok(value) => value,
                    Err(message) => {
                        return fail(
                            control,
                            completed,
                            node.node_id.clone(),
                            format!("{} failed: {message}", node.title),
                            &mut progress,
                        )
                    }
                };
                progress.branch = Some(if selected {
                    "true".into()
                } else {
                    "false".into()
                });
                progress.branch_source = Some(node.node_id.clone());
                trace(
                    &mut progress,
                    node,
                    control,
                    if selected {
                        "branch true"
                    } else {
                        "branch false"
                    },
                );
                if selected {
                    node.true_branch.clone()
                } else {
                    node.false_branch.clone()
                }
            }
            PlannedAction::Loop { mode } => {
                let frame_index = if came_from_body {
                    match frames.last().filter(|frame| frame.loop_id == node.node_id) {
                        Some(_) => frames.len() - 1,
                        None => {
                            return fail(
                                control,
                                completed,
                                node.node_id.clone(),
                                format!(
                                    "{} failed: the loop body returned without its loop frame.",
                                    node.title
                                ),
                                &mut progress,
                            )
                        }
                    }
                } else {
                    if frames
                        .last()
                        .is_some_and(|frame| frame.loop_id == node.node_id)
                    {
                        return fail(
                            control,
                            completed,
                            node.node_id.clone(),
                            format!("{} failed: the loop was entered twice.", node.title),
                            &mut progress,
                        );
                    }
                    frames.push(LoopFrame {
                        loop_id: node.node_id.clone(),
                        iteration: 0,
                    });
                    frames.len() - 1
                };
                let iteration = frames[frame_index].iteration;
                let should_run = match mode {
                    LoopMode::Count { count } => iteration < *count,
                    LoopMode::While { condition } => {
                        match evaluate_condition(condition, &variables) {
                            Ok(value) => value,
                            Err(message) => {
                                return fail(
                                    control,
                                    completed,
                                    node.node_id.clone(),
                                    format!("{} failed: {message}", node.title),
                                    &mut progress,
                                )
                            }
                        }
                    }
                };
                if should_run {
                    if iteration >= MAX_LOOP_ITERATIONS {
                        return fail(
                            control,
                            completed,
                            node.node_id.clone(),
                            format!(
                                "{} failed: reached the {MAX_LOOP_ITERATIONS}-iteration limit.",
                                node.title
                            ),
                            &mut progress,
                        );
                    }
                    frames[frame_index].iteration += 1;
                    progress.loop_id = Some(node.node_id.clone());
                    progress.loop_iteration = Some(frames[frame_index].iteration);
                    progress.branch = Some("body".into());
                    progress.branch_source = Some(node.node_id.clone());
                    trace(&mut progress, node, control, "loop body");
                    node.body.clone()
                } else {
                    frames.pop();
                    progress.loop_id = frames.last().map(|frame| frame.loop_id.clone());
                    progress.loop_iteration = frames.last().map(|frame| frame.iteration);
                    progress.branch = Some("exit".into());
                    progress.branch_source = Some(node.node_id.clone());
                    trace(&mut progress, node, control, "loop exit");
                    node.exit.clone()
                }
            }
        };

        // Simulated actions take a tiny, documented amount of simulated time so a
        // dry run's elapsed value is not always zero. Delay nodes advance by their
        // real duration instead, which is what exercises the one-hour bound.
        if control.is_simulation() && !matches!(node.action, PlannedAction::Delay { .. }) {
            control.advance_time(Duration::from_millis(1));
        }
        if control.timed_out() {
            return fail(
                control,
                completed,
                node.node_id.clone(),
                format!(
                    "Workflow exceeded the {} ms execution time limit.",
                    MAX_EXECUTION_MS
                ),
                &mut progress,
            );
        }
        completed += 1;
        progress.completed = completed;
        progress.last_node_id = Some(node.node_id.clone());
        progress.variables = variables.clone();
        trace(&mut progress, node, control, "completed");
        control.publish(progress.clone());
        came_from_body = transition
            .as_ref()
            .is_some_and(|transition| transition.target_port == Port::Body);
        cursor = transition.map(|transition| transition.target);
    }

    Outcome::Completed { completed }
}

/// Runs the plan to completion, stop or failure. Never leaves synthetic input held.
pub fn run_plan(input: &mut dyn MacroInput, plan: &WorkflowPlan, control: &Control) -> Outcome {
    let outcome = run_cursor(Some(input), plan, control);
    control.finish();
    outcome
}

/// Dry run: the same cursor program, conditions, loops, variables, trace and bounds,
/// but no device, no OS input, no macro playback and no real waits. Delays advance a
/// simulated clock, so the one-hour limit is still enforced.
pub fn run_simulated(plan: &WorkflowPlan, control: &Control) -> Outcome {
    debug_assert!(control.is_simulation());
    let outcome = run_cursor(None, plan, control);
    control.finish();
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keyboard::combo::KeyCombo;
    use crate::macros::model::{EventKind, MacroEvent};
    use crate::macros::playback::PlaybackPlan;
    use crate::workflows::model::{
        Comparison, ConditionSpec, LoopMode, Operand, VariableDef, VariableType, VariableValue,
    };
    use crate::workflows::validate::PlannedStep;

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
                mode: crate::input::coordinates::CoordinateMode::Screen,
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
        WorkflowPlan::linear(steps)
    }

    fn node(id: &str, action: PlannedAction) -> PlannedNode {
        PlannedNode {
            node_id: id.into(),
            title: id.into(),
            trace_title: id.into(),
            action,
            next: None,
            true_branch: None,
            false_branch: None,
            body: None,
            exit: None,
        }
    }

    fn transition(target: &str, port: Port) -> Transition {
        Transition {
            target: target.into(),
            target_port: port,
        }
    }

    fn graph(nodes: Vec<PlannedNode>, start: &str, variables: Vec<VariableDef>) -> WorkflowPlan {
        let total = nodes.len();
        WorkflowPlan {
            start: Some(start.into()),
            nodes: nodes
                .into_iter()
                .map(|node| (node.node_id.clone(), node))
                .collect(),
            variables,
            total,
        }
    }

    fn condition(name: &str) -> PlannedAction {
        PlannedAction::Condition {
            condition: ConditionSpec {
                left: Operand::Variable { name: name.into() },
                op: Comparison::Lt,
                right: Some(Operand::Literal {
                    value: VariableValue::Number(3.0),
                }),
            },
        }
    }

    fn number_variable(name: &str, initial: f64) -> VariableDef {
        VariableDef {
            name: name.into(),
            kind: VariableType::Number,
            initial: VariableValue::Number(initial),
        }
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
        assert!(progress.step >= 3);
        assert!(progress.trace.len() <= MAX_TRACE_ENTRIES);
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

    #[test]
    fn a_condition_follows_only_the_selected_branch() {
        let mut branch = node("n-if", condition("counter"));
        branch.true_branch = Some(transition("n-true", Port::Next));
        branch.false_branch = Some(transition("n-false", Port::Next));
        let mut set = node(
            "n-set",
            PlannedAction::SetVariable {
                name: "counter".into(),
                value: VariableValue::Number(2.0),
            },
        );
        set.next = Some(transition("n-if", Port::Next));
        let mut yes = node("n-true", key_step("n-true", "E", 1, 0).action);
        yes.next = None;
        let mut no = node("n-false", key_step("n-false", "Q", 1, 0).action);
        no.next = None;
        let plan = graph(
            vec![set, branch, yes, no],
            "n-set",
            vec![number_variable("counter", 2.0)],
        );
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let outcome = run_plan(&mut device, &plan, &control);
        assert_eq!(outcome, Outcome::Completed { completed: 3 });
        assert!(device.log.iter().any(|line| line.contains("'e'")));
        assert!(!device.log.iter().any(|line| line.contains("'q'")));
        let progress = control.progress();
        assert_eq!(progress.branch.as_deref(), Some("true"));
        assert_eq!(progress.branch_source.as_deref(), Some("n-if"));
    }

    #[test]
    fn a_counted_loop_runs_its_body_exactly_the_configured_number() {
        let mut loop_node = node(
            "n-loop",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 3 },
            },
        );
        loop_node.body = Some(transition("n-inc", Port::Next));
        loop_node.exit = None;
        let mut inc = node(
            "n-inc",
            PlannedAction::IncrementVariable {
                name: "counter".into(),
                by: 1.0,
            },
        );
        inc.next = Some(transition("n-key", Port::Next));
        let mut key = node("n-key", key_step("n-key", "E", 1, 0).action);
        key.next = Some(transition("n-loop", Port::Body));
        let plan = graph(
            vec![loop_node, inc, key],
            "n-loop",
            vec![number_variable("counter", 0.0)],
        );
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let outcome = run_plan(&mut device, &plan, &control);
        assert_eq!(outcome, Outcome::Completed { completed: 10 });
        assert_eq!(
            device
                .log
                .iter()
                .filter(|l| *l == "kdown Primary(Char('e'))")
                .count(),
            3
        );
        let progress = control.progress();
        assert_eq!(
            progress.variables.get("counter"),
            Some(&VariableValue::Number(3.0))
        );
        assert_eq!(progress.loop_id, None);
        assert_eq!(progress.branch.as_deref(), Some("exit"));
    }

    #[test]
    fn nested_loops_keep_their_own_iteration_frames() {
        let mut outer = node(
            "n-outer",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 2 },
            },
        );
        outer.body = Some(transition("n-inner", Port::Next));
        let mut inner = node(
            "n-inner",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 2 },
            },
        );
        inner.body = Some(transition("n-inner-inc", Port::Next));
        inner.exit = Some(transition("n-outer-inc", Port::Next));
        let mut inner_inc = node(
            "n-inner-inc",
            PlannedAction::IncrementVariable {
                name: "inner".into(),
                by: 1.0,
            },
        );
        inner_inc.next = Some(transition("n-inner", Port::Body));
        let mut outer_inc = node(
            "n-outer-inc",
            PlannedAction::IncrementVariable {
                name: "outer".into(),
                by: 1.0,
            },
        );
        outer_inc.next = Some(transition("n-outer", Port::Body));

        let plan = graph(
            vec![outer, inner, inner_inc, outer_inc],
            "n-outer",
            vec![number_variable("inner", 0.0), number_variable("outer", 0.0)],
        );
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let outcome = run_plan(&mut device, &plan, &control);
        assert_eq!(outcome, Outcome::Completed { completed: 15 });
        let progress = control.progress();
        assert_eq!(
            progress.variables.get("inner"),
            Some(&VariableValue::Number(4.0))
        );
        assert_eq!(
            progress.variables.get("outer"),
            Some(&VariableValue::Number(2.0))
        );
        assert_eq!(progress.loop_id, None);
    }

    #[test]
    fn a_while_loop_rechecks_its_condition_and_exits() {
        let mut loop_node = node(
            "n-loop",
            PlannedAction::Loop {
                mode: LoopMode::While {
                    condition: ConditionSpec {
                        left: Operand::Variable {
                            name: "counter".into(),
                        },
                        op: Comparison::Lt,
                        right: Some(Operand::Literal {
                            value: VariableValue::Number(3.0),
                        }),
                    },
                },
            },
        );
        loop_node.body = Some(transition("n-inc", Port::Next));
        let mut inc = node(
            "n-inc",
            PlannedAction::IncrementVariable {
                name: "counter".into(),
                by: 1.0,
            },
        );
        inc.next = Some(transition("n-loop", Port::Body));
        let plan = graph(
            vec![loop_node, inc],
            "n-loop",
            vec![number_variable("counter", 0.0)],
        );
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        let outcome = run_plan(&mut device, &plan, &control);
        assert_eq!(outcome, Outcome::Completed { completed: 7 });
        assert_eq!(
            control.progress().variables.get("counter"),
            Some(&VariableValue::Number(3.0))
        );
    }

    #[test]
    fn loop_trace_is_bounded_and_omits_input_values() {
        let mut loop_node = node(
            "n-loop",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 30 },
            },
        );
        loop_node.body = Some(transition("n-wait", Port::Next));
        let mut wait = node(
            "n-wait",
            PlannedAction::Delay {
                duration: Duration::ZERO,
            },
        );
        wait.next = Some(transition("n-loop", Port::Body));
        let plan = graph(vec![loop_node, wait], "n-loop", vec![]);
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        assert_eq!(
            run_plan(&mut device, &plan, &control),
            Outcome::Completed { completed: 61 }
        );
        let progress = control.progress();
        assert!(progress.trace.len() <= MAX_TRACE_ENTRIES);
        assert!(progress
            .trace
            .iter()
            .all(|entry| entry.action != "keyPress"));
    }

    #[test]
    fn a_while_loop_without_a_false_condition_hits_the_iteration_limit() {
        let mut loop_node = node(
            "n-loop",
            PlannedAction::Loop {
                mode: LoopMode::While {
                    condition: ConditionSpec {
                        left: Operand::Literal {
                            value: VariableValue::Boolean(true),
                        },
                        op: Comparison::IsTrue,
                        right: None,
                    },
                },
            },
        );
        loop_node.body = Some(transition("n-wait", Port::Next));
        let mut wait = node(
            "n-wait",
            PlannedAction::Delay {
                duration: Duration::ZERO,
            },
        );
        wait.next = Some(transition("n-loop", Port::Body));
        let plan = graph(vec![loop_node, wait], "n-loop", vec![]);
        let mut device = FakeDevice::default();
        let control = Control::new(Progress::default());
        match run_plan(&mut device, &plan, &control) {
            Outcome::Failed { message, .. } => {
                assert!(message.contains("iteration limit"), "{message}")
            }
            other => panic!("expected failure, got {other:?}"),
        }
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

    #[test]
    fn a_dry_run_follows_a_condition_and_a_counted_loop_without_a_device() {
        let mut branch = node("n-if", condition("counter"));
        branch.true_branch = Some(transition("n-loop", Port::Next));
        let mut set = node(
            "n-set",
            PlannedAction::SetVariable {
                name: "counter".into(),
                value: VariableValue::Number(1.0),
            },
        );
        set.next = Some(transition("n-if", Port::Next));
        let mut loop_node = node(
            "n-loop",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 3 },
            },
        );
        loop_node.body = Some(transition("n-inc", Port::Next));
        let mut inc = node(
            "n-inc",
            PlannedAction::IncrementVariable {
                name: "counter".into(),
                by: 1.0,
            },
        );
        inc.next = Some(transition("n-key", Port::Next));
        let mut key = node("n-key", key_step("n-key", "E", 1, 0).action);
        key.next = Some(transition("n-loop", Port::Body));
        let plan = graph(
            vec![set, branch, loop_node, inc, key],
            "n-set",
            vec![number_variable("counter", 0.0)],
        );
        let control = Control::simulated(Progress::default());
        let outcome = run_simulated(&plan, &control);
        assert_eq!(outcome, Outcome::Completed { completed: 12 });
        let progress = control.progress();
        assert_eq!(
            progress.variables.get("counter"),
            Some(&VariableValue::Number(4.0))
        );
        assert!(progress
            .trace
            .iter()
            .any(|entry| entry.action == "keyPress"));
        assert_eq!(progress.branch.as_deref(), Some("exit"));
        assert!(progress.elapsed_ms > 0);
    }

    #[test]
    fn a_dry_run_never_records_or_plays_a_macro() {
        let action = PlannedAction::RunMacro {
            name: "Saved routine".into(),
            plan: PlaybackPlan {
                steps: vec![],
                delays: vec![],
                repeat_count: 1,
                speed: 1.0,
                start_delay_ms: 0,
            },
        };
        let plan = graph(vec![node("n-macro", action)], "n-macro", vec![]);
        let control = Control::simulated(Progress::default());
        assert_eq!(
            run_simulated(&plan, &control),
            Outcome::Completed { completed: 1 }
        );
        assert!(control
            .progress()
            .trace
            .iter()
            .any(|entry| entry.action == "runMacro" && entry.event == "completed"));
    }

    #[test]
    fn a_dry_run_can_be_stopped() {
        let control = Control::simulated(Progress::default());
        control.request_stop();
        let plan = plan(vec![delay_step("n-wait", 1_000)]);
        assert_eq!(
            run_simulated(&plan, &control),
            Outcome::Stopped { completed: 0 }
        );
    }

    #[test]
    fn the_timeout_boundary_is_exact_and_simulated() {
        let below = Control::simulated(Progress::default());
        below.advance_time(Duration::from_millis(MAX_EXECUTION_MS - 1));
        assert_eq!(
            run_simulated(&plan(vec![delay_step("n-wait", 0)]), &below),
            Outcome::Completed { completed: 1 }
        );

        let at = Control::simulated(Progress::default());
        at.advance_time(Duration::from_millis(MAX_EXECUTION_MS));
        match run_simulated(&plan(vec![delay_step("n-wait", 0)]), &at) {
            Outcome::Failed { message, .. } => assert!(message.contains("time limit"), "{message}"),
            other => panic!("expected the exact one-hour boundary to fail, got {other:?}"),
        }
    }

    #[test]
    fn a_dry_run_counts_nested_macro_executions_without_playing_them() {
        let mut loop_node = node(
            "n-loop",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 3 },
            },
        );
        loop_node.body = Some(transition("n-macro", Port::Next));
        let mut macro_node = node(
            "n-macro",
            PlannedAction::RunMacro {
                name: "Saved routine".into(),
                plan: PlaybackPlan {
                    steps: vec![],
                    delays: vec![],
                    repeat_count: 1,
                    speed: 1.0,
                    start_delay_ms: 0,
                },
            },
        );
        macro_node.next = Some(transition("n-loop", Port::Body));
        let plan = graph(vec![loop_node, macro_node], "n-loop", vec![]);
        let control = Control::simulated(Progress::default());
        assert_eq!(
            run_simulated(&plan, &control),
            Outcome::Completed { completed: 7 }
        );
        assert_eq!(
            control
                .progress()
                .trace
                .iter()
                .filter(|entry| entry.action == "runMacro" && entry.event == "completed")
                .count(),
            3
        );
    }

    #[test]
    fn the_step_budget_still_stops_a_dry_run() {
        let mut outer = node(
            "n-outer",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 1000 },
            },
        );
        outer.body = Some(transition("n-inner", Port::Next));
        let mut inner = node(
            "n-inner",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 1000 },
            },
        );
        inner.body = Some(transition("n-wait", Port::Next));
        inner.exit = Some(transition("n-outer", Port::Body));
        let mut wait = node(
            "n-wait",
            PlannedAction::Delay {
                duration: Duration::ZERO,
            },
        );
        wait.next = Some(transition("n-inner", Port::Body));
        let plan = graph(vec![outer, inner, wait], "n-outer", vec![]);
        let control = Control::simulated(Progress::default());
        match run_simulated(&plan, &control) {
            Outcome::Failed { message, .. } => {
                assert!(message.contains("step execution limit"), "{message}")
            }
            other => panic!("expected the step limit to fail, got {other:?}"),
        }
        assert_eq!(control.progress().trace.len(), MAX_TRACE_ENTRIES);
        assert_eq!(control.progress().step, MAX_EXECUTION_STEPS);
    }

    #[test]
    fn a_nested_loop_cannot_evade_the_simulated_timeout() {
        let mut outer = node(
            "n-outer",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 7 },
            },
        );
        outer.body = Some(transition("n-inner", Port::Next));
        let mut inner = node(
            "n-inner",
            PlannedAction::Loop {
                mode: LoopMode::Count { count: 1 },
            },
        );
        inner.body = Some(transition("n-wait", Port::Next));
        inner.exit = Some(transition("n-outer", Port::Body));
        let mut wait = node(
            "n-wait",
            PlannedAction::Delay {
                duration: Duration::from_millis(MAX_EXECUTION_MS / 6 + 1),
            },
        );
        wait.next = Some(transition("n-inner", Port::Body));
        let plan = graph(vec![outer, inner, wait], "n-outer", vec![]);
        let control = Control::simulated(Progress::default());
        match run_simulated(&plan, &control) {
            Outcome::Failed { message, .. } => {
                assert!(message.contains("execution time limit"), "{message}")
            }
            other => panic!("expected a timeout inside nested loops, got {other:?}"),
        }
        assert!(control.elapsed_ms() >= MAX_EXECUTION_MS);
    }
}
