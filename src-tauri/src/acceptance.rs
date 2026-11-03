//! Phase 4A.6A fake-device acceptance harness. Compiled only for `cargo test`.
//!
//! The harness drives the real `run_plan` executor, the real `InputSafety` guard and
//! `InputLease` through a recording fake device and a synthetic window probe. It does not
//! construct a native input backend, does not read the desktop, and takes no scenario ID,
//! coordinate, path or target from a caller beyond the closed registry below.

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::clicker::config::MouseButton;
use crate::input::coordinates::CoordinateMode;
use crate::input::lease::{InputLease, Owner};
use crate::input::safety::{InputSafety, Rect, TargetIdentity, WindowDescription, WindowProbe};
use crate::input::InputError;
use crate::keyboard::engine::KeyRef;
use crate::macros::playback::MacroInput;
use crate::workflows::executor::{run_plan, Control, Outcome, Progress};
use crate::workflows::validate::{PlannedAction, PlannedStep, WorkflowPlan};

/// Synthetic evidence never claims real OS delivery.
pub const REAL_OS_DELIVERY: &str = "NOT TESTED";

/// Closed scenario registry. Only these IDs exist; there is no other way to build a run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scenario {
    TargetValidClick,
    TargetMovedWindowRelative,
    TargetForegroundLost,
    TargetIdentityChanged,
    TargetPointOccluded,
    CancelBeforePress,
    CancelDuringHold,
    LeaseConflict,
    EmergencyStop,
    ReleaseAfterError,
}

impl Scenario {
    pub const ALL: [Scenario; 10] = [
        Scenario::TargetValidClick,
        Scenario::TargetMovedWindowRelative,
        Scenario::TargetForegroundLost,
        Scenario::TargetIdentityChanged,
        Scenario::TargetPointOccluded,
        Scenario::CancelBeforePress,
        Scenario::CancelDuringHold,
        Scenario::LeaseConflict,
        Scenario::EmergencyStop,
        Scenario::ReleaseAfterError,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Scenario::TargetValidClick => "target-valid-click",
            Scenario::TargetMovedWindowRelative => "target-moved-window-relative",
            Scenario::TargetForegroundLost => "target-foreground-lost",
            Scenario::TargetIdentityChanged => "target-identity-changed",
            Scenario::TargetPointOccluded => "target-point-occluded",
            Scenario::CancelBeforePress => "cancel-before-press",
            Scenario::CancelDuringHold => "cancel-during-hold",
            Scenario::LeaseConflict => "lease-conflict",
            Scenario::EmergencyStop => "emergency-stop",
            Scenario::ReleaseAfterError => "release-after-error",
        }
    }

    pub fn parse(id: &str) -> Option<Scenario> {
        Scenario::ALL.into_iter().find(|s| s.id() == id)
    }
}

/// Lifecycle states. A run walks these in order; `verify` rejects any other sequence.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Created,
    Validated,
    Authorized,
    Leased,
    Executing,
    Verifying,
    Completed,
    Refused,
    Cancelled,
    /// Reserved. The runner has no clock, so no scenario reaches it; it is only checked
    /// as a terminal state in tests.
    TimedOut,
    Failed,
    CleanupFailed,
}

impl State {
    pub fn is_terminal(self) -> bool {
        !matches!(
            self,
            State::Created
                | State::Validated
                | State::Authorized
                | State::Leased
                | State::Executing
                | State::Verifying
        )
    }
}

/// Proof that a run was authorized: only `authorize` builds one, and only for a registry
/// scenario with a well-formed run ID.
#[derive(Debug)]
pub struct Authorization {
    scenario: Scenario,
    run_id: String,
}

pub fn authorize(scenario: Scenario, run_id: &str) -> Result<Authorization, String> {
    let well_formed = !run_id.is_empty()
        && run_id.len() <= 64
        && run_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !well_formed {
        return Err("invalid run id".into());
    }
    Ok(Authorization {
        scenario,
        run_id: run_id.to_string(),
    })
}

/// Refuses a run ID that an earlier run already used, so evidence is never overwritten.
pub fn claim_run_id(seen: &mut HashSet<String>, run_id: &str) -> Result<(), String> {
    if seen.insert(run_id.to_string()) {
        Ok(())
    } else {
        Err(format!("run id {run_id} was already used"))
    }
}

/// A synthetic window. Mutations are made by the scenario between authorization and execution.
#[derive(Debug, Clone)]
pub struct SyntheticWindow {
    pub hwnd: i64,
    pub pid: u32,
    pub created: u64,
    pub client: Rect,
    pub foreground: Option<i64>,
    pub occluded_by: Option<i64>,
    pub cursor: (i32, i32),
}

impl SyntheticWindow {
    pub fn identity(&self) -> TargetIdentity {
        TargetIdentity {
            hwnd: self.hwnd,
            pid: self.pid,
            process_created: self.created,
        }
    }
}

/// Synthetic probe. Implements the same trait the production guard uses.
#[derive(Default)]
pub struct SyntheticProbe {
    pub state: Mutex<Option<SyntheticWindow>>,
}

impl SyntheticProbe {
    pub fn with(window: SyntheticWindow) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(Some(window)),
        })
    }

    pub fn update(&self, f: impl FnOnce(&mut SyntheticWindow)) {
        if let Some(window) = self.state.lock().unwrap().as_mut() {
            f(window);
        }
    }
}

impl WindowProbe for SyntheticProbe {
    fn foreground(&self) -> Option<i64> {
        self.state
            .lock()
            .unwrap()
            .as_ref()
            .and_then(|w| w.foreground)
    }
    fn identity(&self, hwnd: i64) -> Option<TargetIdentity> {
        self.state
            .lock()
            .unwrap()
            .as_ref()
            .filter(|w| w.hwnd == hwnd)
            .map(SyntheticWindow::identity)
    }
    fn describe(&self, identity: &TargetIdentity) -> Option<(String, String)> {
        self.state
            .lock()
            .unwrap()
            .as_ref()
            .filter(|w| w.identity() == *identity)
            .map(|_| ("synthetic.exe".to_string(), "Synthetic target".to_string()))
    }
    fn rect(&self, hwnd: i64) -> Option<Rect> {
        self.state
            .lock()
            .unwrap()
            .as_ref()
            .filter(|w| w.hwnd == hwnd)
            .map(|w| w.client)
    }
    fn client_rect(&self, hwnd: i64) -> Option<Rect> {
        WindowProbe::rect(self, hwnd)
    }
    fn point_owner(&self, x: i32, y: i32) -> Option<i64> {
        let state = self.state.lock().unwrap();
        let window = state.as_ref()?;
        if let Some(cover) = window.occluded_by {
            if window.client.contains(x, y) {
                return Some(cover);
            }
        }
        window.client.contains(x, y).then_some(window.hwnd)
    }
    fn cursor_position(&self) -> Option<(i32, i32)> {
        self.state.lock().unwrap().as_ref().map(|w| w.cursor)
    }
    fn key_down(&self, _vk: u16) -> bool {
        false
    }
    fn list_windows(&self) -> Vec<WindowDescription> {
        Vec::new()
    }
}

/// One thing the device was asked to do, in the order it was asked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Move(i32, i32),
    Down(MouseButton),
    Up(MouseButton),
    KeyDown(String),
    KeyUp(String),
}

/// Recording fake device. It moves a synthetic cursor and tracks owned inputs.
pub struct FakeDevice {
    pub events: Arc<Mutex<Vec<Event>>>,
    pub probe: Arc<SyntheticProbe>,
    /// Stop the control once the device has been asked to press.
    pub stop_after_press: Option<Arc<Control>>,
    /// Stop the control after the first cursor move, before any press.
    pub stop_after_move: Option<Arc<Control>>,
    /// Number of upcoming releases that fail before one succeeds.
    pub release_failures: u32,
}

impl FakeDevice {
    pub fn new(probe: Arc<SyntheticProbe>) -> Self {
        Self {
            events: Arc::new(Mutex::new(Vec::new())),
            probe,
            stop_after_press: None,
            stop_after_move: None,
            release_failures: 0,
        }
    }

    fn record(&self, event: Event) {
        self.events.lock().unwrap().push(event);
    }
}

fn synthetic_failure(message: &str) -> InputError {
    InputError::Send(message.to_string())
}

impl MacroInput for FakeDevice {
    fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
        self.record(Event::Move(x, y));
        self.probe.update(|w| w.cursor = (x, y));
        if let Some(control) = self.stop_after_move.take() {
            control.request_stop();
        }
        Ok(())
    }

    fn mouse_down(&mut self, button: MouseButton) -> Result<(), InputError> {
        self.record(Event::Down(button));
        if let Some(control) = self.stop_after_press.take() {
            control.request_stop();
        }
        Ok(())
    }

    fn mouse_up(&mut self, button: MouseButton) -> Result<(), InputError> {
        if self.release_failures > 0 {
            self.release_failures -= 1;
            return Err(synthetic_failure("synthetic release failure"));
        }
        self.record(Event::Up(button));
        Ok(())
    }

    fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
        self.record(Event::KeyDown(format!("{key:?}")));
        Ok(())
    }

    fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
        self.record(Event::KeyUp(format!("{key:?}")));
        Ok(())
    }
}

/// Evidence for one run. Built in memory only and never written to disk.
#[derive(Debug, Clone)]
pub struct Evidence {
    pub run_id: String,
    pub scenario: Scenario,
    pub real_os_delivery: &'static str,
    pub states: Vec<State>,
    pub target: Option<TargetIdentity>,
    pub locked: bool,
    pub lease_acquired: bool,
    pub lease_released: bool,
    pub resolved: Vec<(i32, i32)>,
    pub events: Vec<Event>,
    pub held_after_run: usize,
    pub outcome: Option<Outcome>,
    pub verdict: State,
}

impl Evidence {
    /// Counts presses without a matching release in the recorded sequence.
    fn held_after_run_count(&self) -> usize {
        let mut buttons = 0i32;
        let mut keys = 0i32;
        for event in &self.events {
            match event {
                Event::Down(_) => buttons += 1,
                Event::Up(_) => buttons -= 1,
                Event::KeyDown(_) => keys += 1,
                Event::KeyUp(_) => keys -= 1,
                Event::Move(..) => {}
            }
        }
        (buttons.max(0) + keys.max(0)) as usize
    }
}

/// Identity of the one synthetic window every scenario uses.
fn synthetic_identity() -> TargetIdentity {
    base_window().identity()
}

/// Verifies evidence without consulting the runner's decision. A run cannot claim a result
/// that its recorded states, events, target, lease or outcome contradict.
pub fn verify(
    evidence: &Evidence,
    expected_events: &[Event],
    expected: State,
) -> Result<(), String> {
    if evidence.real_os_delivery != REAL_OS_DELIVERY {
        return Err("real OS delivery must be reported as NOT TESTED".into());
    }
    if evidence.run_id.is_empty() {
        return Err("missing run id".into());
    }
    if evidence.states.first() != Some(&State::Created) {
        return Err("run does not begin in CREATED".into());
    }
    let Some(terminal_at) = evidence.states.iter().position(|s| s.is_terminal()) else {
        return Err("run has no terminal state".into());
    };
    if terminal_at + 1 != evidence.states.len() {
        return Err("state recorded after a terminal state".into());
    }
    if evidence.states.last() != Some(&evidence.verdict) {
        return Err("verdict contradicts the final state".into());
    }
    if evidence.verdict != expected {
        return Err(format!(
            "expected {expected:?}, observed {:?}",
            evidence.verdict
        ));
    }
    if evidence.target.is_some_and(|t| t != synthetic_identity()) {
        return Err("wrong target identity".into());
    }
    if !evidence.events.is_empty() {
        if !evidence.locked {
            return Err("input dispatched without a target lock".into());
        }
        if !evidence.states.contains(&State::Leased) {
            return Err("input dispatched without a lease".into());
        }
        if !evidence.states.contains(&State::Executing) {
            return Err("input dispatched outside EXECUTING".into());
        }
    }
    if evidence.events != expected_events {
        return Err(format!(
            "event sequence mismatch: expected {expected_events:?}, observed {:?}",
            evidence.events
        ));
    }
    if evidence.held_after_run != 0 && evidence.verdict != State::CleanupFailed {
        return Err("owned input still held without a cleanup failure".into());
    }
    if evidence.lease_acquired && !evidence.lease_released {
        return Err("lease acquired but not released".into());
    }
    if evidence.verdict == State::Completed {
        if !evidence.states.contains(&State::Verifying) {
            return Err("success before verification".into());
        }
        if !matches!(evidence.outcome, Some(Outcome::Completed { .. })) {
            return Err("success contradicts the executor outcome".into());
        }
        if evidence.held_after_run != 0 {
            return Err("success with input still held".into());
        }
        if !evidence.lease_released {
            return Err("success without releasing the lease".into());
        }
    }
    Ok(())
}

/// Client origin is (300, 250). Every scenario starts from this window.
fn base_window() -> SyntheticWindow {
    SyntheticWindow {
        hwnd: 42,
        pid: 4242,
        created: 1_000,
        client: Rect {
            left: 300,
            top: 250,
            right: 1000,
            bottom: 800,
        },
        foreground: Some(42),
        occluded_by: None,
        cursor: (0, 0),
    }
}

/// One fixed click as a window-relative workflow plan.
fn click_plan(x: i32, y: i32) -> WorkflowPlan {
    WorkflowPlan::linear(vec![PlannedStep {
        node_id: "click".into(),
        title: "Click".into(),
        action: PlannedAction::MouseClick {
            button: MouseButton::Left,
            mode: CoordinateMode::Window,
            x,
            y,
            count: 1,
            interval: Duration::ZERO,
        },
    }])
}

/// Runs one authorized, fixed scenario and returns its evidence.
pub fn run(auth: Authorization) -> Evidence {
    let release_failures = if auth.scenario == Scenario::ReleaseAfterError {
        1
    } else {
        0
    };
    execute(auth.scenario, &auth.run_id, 42, release_failures)
}

/// Refusal without execution: the run stops at the current state and records no input.
fn refuse(mut evidence: Evidence) -> Evidence {
    evidence.states.push(State::Refused);
    evidence.verdict = State::Refused;
    evidence
}

fn execute(scenario: Scenario, run_id: &str, lock_hwnd: i64, release_failures: u32) -> Evidence {
    let probe = SyntheticProbe::with(base_window());
    let safety = Arc::new(InputSafety::new(probe.clone()));
    let evidence = Evidence {
        run_id: run_id.to_string(),
        scenario,
        real_os_delivery: REAL_OS_DELIVERY,
        states: vec![State::Created, State::Validated, State::Authorized],
        target: None,
        locked: false,
        lease_acquired: false,
        lease_released: false,
        resolved: Vec::new(),
        events: Vec::new(),
        held_after_run: 0,
        outcome: None,
        verdict: State::Refused,
    };

    // Target lock: the real guard. A missing window cannot be locked, so nothing runs.
    if safety.lock_to(lock_hwnd).is_err() {
        return refuse(evidence);
    }
    let mut evidence = evidence;
    evidence.target = probe.identity(lock_hwnd);
    evidence.locked = true;

    // Lease: the real lease. A second owner that is still holding it refuses this run.
    let lease_engine = InputLease::new();
    let mut holder = if scenario == Scenario::LeaseConflict {
        lease_engine.acquire(Owner::AutoClicker).ok()
    } else {
        None
    };
    let lease = match lease_engine.acquire(Owner::Workflow) {
        Ok(guard) => guard,
        Err(_) => return refuse(evidence),
    };
    evidence.lease_acquired = true;
    evidence.states.push(State::Leased);

    // Mutations happen after authorization and before the executor reads the target.
    let mut device = FakeDevice::new(probe.clone());
    let events = Arc::clone(&device.events);
    let plan = match scenario {
        Scenario::TargetMovedWindowRelative => {
            probe.update(|w| {
                w.client.left = 500;
                w.client.top = 350;
                w.client.right = 1200;
                w.client.bottom = 900;
            });
            click_plan(100, 100)
        }
        Scenario::TargetForegroundLost => {
            probe.update(|w| w.foreground = Some(99));
            click_plan(100, 100)
        }
        Scenario::TargetIdentityChanged => {
            probe.update(|w| w.created = 2_000);
            click_plan(100, 100)
        }
        Scenario::TargetPointOccluded => {
            probe.update(|w| w.occluded_by = Some(77));
            click_plan(100, 100)
        }
        _ => click_plan(100, 100),
    };
    evidence.states.push(State::Executing);

    let control = Arc::new(Control::new(Progress::default()));
    control.set_safety((*safety).clone());
    match scenario {
        Scenario::CancelBeforePress => control.request_stop(),
        Scenario::CancelDuringHold => device.stop_after_press = Some(Arc::clone(&control)),
        Scenario::EmergencyStop => device.stop_after_move = Some(Arc::clone(&control)),
        _ => {}
    }
    device.release_failures = release_failures;

    let mut guarded = safety.guard_macro(Box::new(device));
    let outcome = run_plan(guarded.as_mut(), &plan, &control);
    drop(guarded);

    evidence.outcome = Some(outcome.clone());
    evidence.events = events.lock().unwrap().clone();
    evidence.resolved = evidence
        .events
        .iter()
        .filter_map(|e| match e {
            Event::Move(x, y) => Some((*x, *y)),
            _ => None,
        })
        .collect();
    evidence.held_after_run = evidence.held_after_run_count();

    evidence.states.push(State::Verifying);
    drop(lease);
    drop(holder.take());
    // Released only if a fresh acquisition now succeeds.
    evidence.lease_released = lease_engine.acquire(Owner::Workflow).is_ok();

    evidence.verdict = match (&outcome, evidence.held_after_run) {
        _ if !evidence.lease_released => State::CleanupFailed,
        (_, held) if held > 0 => State::CleanupFailed,
        (Outcome::Completed { .. }, _) => State::Completed,
        (Outcome::Stopped { .. }, _) => State::Cancelled,
        (Outcome::Failed { .. }, _) => State::Failed,
    };
    evidence.states.push(evidence.verdict);
    evidence
}

/// Runs a scenario through the public entry point.
#[cfg(test)]
fn run_scenario(scenario: Scenario) -> Evidence {
    let id = format!("test-{}", scenario.id());
    run(authorize(scenario, &id).expect("registry id authorizes"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn click(x: i32, y: i32) -> Vec<Event> {
        vec![
            Event::Move(x, y),
            Event::Move(x, y),
            Event::Down(MouseButton::Left),
            Event::Up(MouseButton::Left),
        ]
    }

    fn valid_run() -> Evidence {
        run_scenario(Scenario::TargetValidClick)
    }

    #[test]
    fn every_scenario_matches_its_expected_events_and_verdict() {
        let cases = vec![
            (
                Scenario::TargetValidClick,
                click(400, 350),
                State::Completed,
            ),
            (
                Scenario::TargetMovedWindowRelative,
                click(600, 450),
                State::Completed,
            ),
            (Scenario::TargetForegroundLost, vec![], State::Failed),
            (Scenario::TargetIdentityChanged, vec![], State::Failed),
            (Scenario::TargetPointOccluded, vec![], State::Failed),
            (Scenario::CancelBeforePress, vec![], State::Cancelled),
            // The click executor cannot be interrupted between press and release, so the
            // hold completes and is released. Recorded as a finding, not as a cancel.
            (
                Scenario::CancelDuringHold,
                click(400, 350),
                State::Completed,
            ),
            (Scenario::LeaseConflict, vec![], State::Refused),
            (
                Scenario::EmergencyStop,
                vec![Event::Move(400, 350)],
                State::Cancelled,
            ),
            (Scenario::ReleaseAfterError, click(400, 350), State::Failed),
        ];
        assert_eq!(cases.len(), Scenario::ALL.len());
        for (scenario, events, verdict) in cases {
            let evidence = run_scenario(scenario);
            assert_eq!(evidence.scenario, scenario);
            verify(&evidence, &events, verdict)
                .unwrap_or_else(|m| panic!("{}: {m}", scenario.id()));
        }
    }

    #[test]
    fn target_refusals_name_the_reason_and_dispatch_nothing() {
        let foreground = run_scenario(Scenario::TargetForegroundLost);
        assert!(matches!(&foreground.outcome,
            Some(Outcome::Failed { message, .. }) if message.contains("not in the foreground")));
        let identity = run_scenario(Scenario::TargetIdentityChanged);
        assert!(matches!(&identity.outcome,
            Some(Outcome::Failed { message, .. }) if message.contains("different window")));
        let occluded = run_scenario(Scenario::TargetPointOccluded);
        assert!(matches!(&occluded.outcome,
            Some(Outcome::Failed { message, .. }) if message.contains("covers the client point")));
        assert!(foreground.events.is_empty());
        assert!(identity.events.is_empty());
        assert!(occluded.events.is_empty());
    }

    #[test]
    fn window_relative_coordinates_follow_the_moved_client_origin() {
        assert_eq!(valid_run().resolved, vec![(400, 350), (400, 350)]);
        assert_eq!(
            run_scenario(Scenario::TargetMovedWindowRelative).resolved,
            vec![(600, 450), (600, 450)]
        );
    }

    #[test]
    fn missing_target_lock_refuses_before_any_input() {
        let evidence = execute(Scenario::TargetValidClick, "no-lock", 999, 0);
        assert!(!evidence.locked);
        assert!(evidence.target.is_none());
        assert!(!evidence.lease_acquired);
        assert!(evidence.events.is_empty());
        verify(&evidence, &[], State::Refused).unwrap();
    }

    #[test]
    fn lease_conflict_refuses_and_takes_no_lease() {
        let evidence = run_scenario(Scenario::LeaseConflict);
        assert!(!evidence.lease_acquired);
        assert!(evidence.events.is_empty());
    }

    #[test]
    fn lease_is_released_after_cancel_and_after_success() {
        assert!(run_scenario(Scenario::CancelBeforePress).lease_released);
        assert!(valid_run().lease_released);
    }

    #[test]
    fn lease_is_released_when_its_holder_panics() {
        let engine = InputLease::new();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _guard = engine.acquire(Owner::Workflow).expect("acquire");
            panic!("synthetic panic");
        }));
        assert!(result.is_err());
        assert!(engine.acquire(Owner::Workflow).is_ok());
    }

    #[test]
    fn release_failure_after_retry_is_reported_and_leaves_nothing_held() {
        let evidence = run_scenario(Scenario::ReleaseAfterError);
        assert_eq!(evidence.held_after_run, 0);
        assert!(matches!(&evidence.outcome,
            Some(Outcome::Failed { message, .. }) if message.contains("release")));
    }

    #[test]
    fn release_failure_that_persists_is_cleanup_failed_not_success() {
        let evidence = execute(Scenario::ReleaseAfterError, "persistent-release", 42, 2);
        assert_eq!(evidence.held_after_run, 1);
        assert_eq!(evidence.verdict, State::CleanupFailed);
        verify(
            &evidence,
            &[
                Event::Move(400, 350),
                Event::Move(400, 350),
                Event::Down(MouseButton::Left),
            ],
            State::CleanupFailed,
        )
        .unwrap();
    }

    #[test]
    fn scenario_registry_is_closed_and_unique() {
        let mut ids = HashSet::new();
        for scenario in Scenario::ALL {
            assert!(ids.insert(scenario.id()));
            assert_eq!(Scenario::parse(scenario.id()), Some(scenario));
        }
        assert_eq!(ids.len(), 10);
        for bad in [
            "",
            " target-valid-click",
            "target-valid-click ",
            "TARGET-VALID-CLICK",
            "unknown",
            "../x",
        ] {
            assert_eq!(Scenario::parse(bad), None, "{bad:?} must not parse");
        }
    }

    #[test]
    fn invalid_authorization_is_refused() {
        assert!(authorize(Scenario::TargetValidClick, "").is_err());
        assert!(authorize(Scenario::TargetValidClick, "bad id").is_err());
        assert!(authorize(Scenario::TargetValidClick, "ok-1").is_ok());
    }

    #[test]
    fn reused_run_ids_are_refused() {
        let mut seen = HashSet::new();
        claim_run_id(&mut seen, "run-1").unwrap();
        assert!(claim_run_id(&mut seen, "run-1").is_err());
    }

    #[test]
    fn terminal_states_are_terminal_and_progress_states_are_not() {
        for state in [
            State::Completed,
            State::Refused,
            State::Cancelled,
            State::TimedOut,
            State::Failed,
            State::CleanupFailed,
        ] {
            assert!(state.is_terminal());
        }
        for state in [
            State::Created,
            State::Validated,
            State::Authorized,
            State::Leased,
            State::Executing,
            State::Verifying,
        ] {
            assert!(!state.is_terminal());
        }
    }

    // ---- Verifier negative tests: each corrupts a real run's evidence. ----

    #[test]
    fn verifier_accepts_the_untouched_run() {
        verify(&valid_run(), &click(400, 350), State::Completed).unwrap();
    }

    #[test]
    fn verifier_rejects_reordered_extra_and_missing_events() {
        let expected = click(400, 350);
        let mut reordered = valid_run();
        reordered.events.swap(2, 3);
        assert!(verify(&reordered, &expected, State::Completed).is_err());
        let mut extra = valid_run();
        extra.events.push(Event::Move(400, 350));
        assert!(verify(&extra, &expected, State::Completed).is_err());
        let mut missing = valid_run();
        missing.events.pop();
        assert!(verify(&missing, &expected, State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_wrong_coordinates() {
        let mut evidence = valid_run();
        evidence.events[0] = Event::Move(401, 350);
        assert!(verify(&evidence, &click(400, 350), State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_wrong_target() {
        let mut evidence = valid_run();
        evidence.target = Some(TargetIdentity {
            hwnd: 43,
            pid: 4242,
            process_created: 1_000,
        });
        let err = verify(&evidence, &click(400, 350), State::Completed).unwrap_err();
        assert!(err.contains("target"));
    }

    #[test]
    fn verifier_rejects_duplicate_execution() {
        let mut evidence = valid_run();
        let copy = evidence.events.clone();
        evidence.events.extend(copy);
        // The plan is one click; the doubled evidence must not match it.
        assert!(verify(&evidence, &click(400, 350), State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_unreleased_input_on_success() {
        let mut evidence = valid_run();
        evidence.held_after_run = 1;
        assert!(verify(&evidence, &click(400, 350), State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_missing_evidence() {
        let mut evidence = valid_run();
        evidence.states.clear();
        assert!(verify(&evidence, &click(400, 350), State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_contradictory_results() {
        let mut verdict_only = valid_run();
        verdict_only.verdict = State::Failed;
        assert!(verify(&verdict_only, &click(400, 350), State::Failed).is_err());

        let mut outcome_mismatch = valid_run();
        outcome_mismatch.outcome = Some(Outcome::Failed {
            completed: 0,
            node_id: "click".into(),
            message: "synthetic".into(),
        });
        assert!(verify(&outcome_mismatch, &click(400, 350), State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_success_without_verification() {
        let mut evidence = valid_run();
        evidence.states.retain(|s| *s != State::Verifying);
        assert!(verify(&evidence, &click(400, 350), State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_any_state_after_terminal() {
        let mut evidence = valid_run();
        evidence.states.push(State::Executing);
        assert!(verify(&evidence, &click(400, 350), State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_claimed_real_os_delivery() {
        let mut evidence = valid_run();
        evidence.real_os_delivery = "DELIVERED";
        assert!(verify(&evidence, &click(400, 350), State::Completed).is_err());
    }

    #[test]
    fn verifier_rejects_unreleased_lease() {
        let mut evidence = valid_run();
        evidence.lease_released = false;
        assert!(verify(&evidence, &click(400, 350), State::Completed).is_err());
    }

    // ---- Structural isolation. Forbidden tokens are built with concat! so this file's
    // own text does not match the scan.

    #[test]
    fn harness_source_never_names_a_native_backend() {
        let source = include_str!("acceptance.rs");
        let forbidden = [
            concat!("default", "_device"),
            concat!("Input", "Engine"),
            concat!("Enigo", "Macro"),
            concat!("Enigo", "Backend"),
            concat!("eni", "go"),
            concat!("Power", "Shell"),
            concat!("powe", "rshell"),
            concat!("Command", "::new"),
            concat!("Send", "Input"),
            concat!("keybd", "_event"),
            concat!("mouse", "_event"),
        ];
        for token in forbidden {
            assert!(
                !source.contains(token),
                "harness must not reference {token}"
            );
        }
    }

    #[test]
    fn native_input_module_is_compiled_only_for_production_wiring() {
        let lib = include_str!("lib.rs");
        let lines: Vec<&str> = lib.lines().map(str::trim).collect();
        let position = lines
            .iter()
            .position(|l| *l == "mod acceptance;")
            .expect("acceptance module is declared");
        assert_eq!(lines[position - 1], "#[cfg(test)]");
    }
}
