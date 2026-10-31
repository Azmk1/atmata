//! Macro playback engine, generic over [`MacroInput`] so tests can use a fake device.
//!
//! Timing contract:
//! - Every event's `delayMs` is a wait **before** that event, measured from the end of
//!   the previous one. Playback therefore targets `start + running_sum(delay) / speed`,
//!   computed from the absolute origin rather than by chaining sleeps, so rounding
//!   cannot accumulate.
//! - `speed` scales waits only; the input calls themselves are not stretched.
//! - A repetition starts immediately after the previous one ends (its last delay is
//!   part of the timeline, so there is no hidden extra gap).
//! - Pausing is only honoured between events: an event that has already been sent is
//!   never "un-sent". While paused, every future target slides by the paused duration.
//! - Windows input timing is not hard real time. Waits wake every 10 ms, so a target is
//!   reached within roughly one timer tick of the requested time.
//!
//! Ownership: every press this engine sends is recorded, and every recorded press is
//! released exactly once, in reverse order, on completion, stop, error and shutdown.
//! Inputs the user physically holds are never touched because they were never recorded.

use super::model::{
    EventKind, MacroEvent, MAX_EVENTS, MAX_EVENT_DELAY_MS, MAX_REPEAT, MAX_SPEED,
    MAX_START_DELAY_MS, MIN_SPEED,
};
use super::validate::parse_key_name;
use crate::clicker::config::MouseButton;
use crate::input::coordinates::{CoordinateMode, CoordinateSpec};
use crate::input::InputError;
use crate::keyboard::engine::KeyRef;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// How often a sleeping playback wakes to check stop and pause.
const STOP_POLL: Duration = Duration::from_millis(5);
/// How often a paused playback checks for resume.
const PAUSE_POLL: Duration = Duration::from_millis(10);

/// One resolved action. Keys are parsed once at plan build time, not per repetition.
#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    Move { spec: CoordinateSpec },
    MouseDown(MouseButton),
    MouseUp(MouseButton),
    KeyDown(KeyRef),
    KeyUp(KeyRef),
}

/// Everything the engine needs, pre-validated.
#[derive(Debug, Clone, PartialEq)]
pub struct PlaybackPlan {
    pub steps: Vec<Step>,
    /// Unscaled delay before each step.
    pub delays: Vec<u64>,
    pub repeat_count: u32,
    pub speed: f64,
    pub start_delay_ms: u64,
}

impl PlaybackPlan {
    /// Resolves macro events into steps, rejecting anything that cannot be replayed.
    pub fn build(
        events: &[MacroEvent],
        repeat_count: u32,
        speed: f64,
        start_delay_ms: u64,
    ) -> Result<Self, String> {
        if events.is_empty() {
            return Err("This macro has no events to play.".into());
        }
        if events.len() > MAX_EVENTS {
            return Err(format!(
                "This macro has {} events, more than the {MAX_EVENTS} supported.",
                events.len()
            ));
        }
        if !(1..=MAX_REPEAT).contains(&repeat_count) {
            return Err(format!(
                "Repeat count must be from 1 to {MAX_REPEAT} (got {repeat_count})."
            ));
        }
        if !speed.is_finite() || !(MIN_SPEED..=MAX_SPEED).contains(&speed) {
            return Err(format!(
                "Playback speed must be between {MIN_SPEED}× and {MAX_SPEED}× (got {speed})."
            ));
        }
        if start_delay_ms > MAX_START_DELAY_MS {
            return Err(format!(
                "Start delay must be at most {MAX_START_DELAY_MS} ms (got {start_delay_ms} ms)."
            ));
        }
        let mut steps = Vec::with_capacity(events.len());
        let mut delays = Vec::with_capacity(events.len());
        for (index, event) in events.iter().enumerate() {
            if event.delay_ms > MAX_EVENT_DELAY_MS {
                return Err(format!(
                    "Event {} waits {} ms, more than the {MAX_EVENT_DELAY_MS} ms maximum.",
                    index + 1,
                    event.delay_ms
                ));
            }
            delays.push(event.delay_ms);
            steps.push(match &event.kind {
                EventKind::MouseMove { mode, x, y } => Step::Move {
                    spec: CoordinateSpec {
                        mode: *mode,
                        x: *x,
                        y: *y,
                    },
                },
                EventKind::MouseDown { button } => Step::MouseDown(*button),
                EventKind::MouseUp { button } => Step::MouseUp(*button),
                EventKind::KeyDown { key } => Step::KeyDown(
                    parse_key_name(key).map_err(|e| format!("Event {}: {e}", index + 1))?,
                ),
                EventKind::KeyUp { key } => Step::KeyUp(
                    parse_key_name(key).map_err(|e| format!("Event {}: {e}", index + 1))?,
                ),
            });
        }
        Ok(Self {
            steps,
            delays,
            repeat_count,
            speed,
            start_delay_ms,
        })
    }

    /// Scaled start time of each step within one repetition.
    pub fn offsets(&self) -> Vec<Duration> {
        let mut total = 0u64;
        self.delays
            .iter()
            .map(|d| {
                total = total.saturating_add(*d);
                Duration::from_secs_f64(total as f64 / 1000.0 / self.speed)
            })
            .collect()
    }

    /// Length of one repetition after speed scaling.
    pub fn repetition(&self) -> Duration {
        let total: u64 = self.delays.iter().fold(0u64, |a, d| a.saturating_add(*d));
        Duration::from_secs_f64(total as f64 / 1000.0 / self.speed)
    }

    /// First window-relative move, used to refuse a run before any input is sent when
    /// no target is locked. Every move is still resolved again immediately before it
    /// is dispatched, so a target that moves later is checked against its new geometry.
    pub fn first_window_coordinate(&self) -> Option<CoordinateSpec> {
        self.steps.iter().find_map(|step| match step {
            Step::Move { spec } if spec.mode == CoordinateMode::Window => Some(*spec),
            _ => None,
        })
    }
}

/// Input device for playback: the combined mouse and keyboard surface.
pub trait MacroInput: Send {
    fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError>;
    /// Resolves a typed point and moves there. Test devices treat the stored values as
    /// raw coordinates; the guarded production device performs the target check.
    fn move_to_coordinate(&mut self, spec: CoordinateSpec) -> Result<(), InputError> {
        self.move_to(spec.x, spec.y)
    }
    fn mouse_down(&mut self, button: MouseButton) -> Result<(), InputError>;
    fn mouse_up(&mut self, button: MouseButton) -> Result<(), InputError>;
    fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError>;
    fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError>;
    /// Checked during waits and holds. A guarded device verifies the target lock here;
    /// fakes and unlocked devices accept by default.
    fn check_hold(&self) -> Result<(), InputError> {
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackStats {
    /// Events whose OS input call returned successfully. This means the OS accepted
    /// the event, not that the target application acted on it.
    pub sent: u64,
    pub failed: u64,
}

/// Where playback currently is. `index` is the step that is being sent now (or the
/// next one when playback is waiting), `repeat` is 1-based.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub index: usize,
    pub event_count: usize,
    pub repeat: u32,
    pub repeat_count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlaybackOutcome {
    Completed(PlaybackStats),
    Stopped(PlaybackStats),
    Failed {
        stats: PlaybackStats,
        message: String,
    },
}

/// Stop/pause flags and the shared progress cell for one run.
#[derive(Clone, Default)]
pub struct Control {
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    progress: Arc<Mutex<Progress>>,
    sent: Arc<AtomicU64>,
    failed: Arc<AtomicU64>,
    /// Shared target policy, checked during delays and holds so focus loss cancels a
    /// playback between events, not only when the next press is attempted.
    safety: Arc<Mutex<Option<crate::input::safety::InputSafety>>>,
}

impl Control {
    pub fn new(progress: Progress) -> Self {
        Self {
            stop: Arc::new(AtomicBool::new(false)),
            paused: Arc::new(AtomicBool::new(false)),
            progress: Arc::new(Mutex::new(progress)),
            sent: Arc::new(AtomicU64::new(0)),
            failed: Arc::new(AtomicU64::new(0)),
            safety: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_safety(&self, safety: crate::input::safety::InputSafety) {
        *self.safety.lock().expect("safety lock poisoned") = Some(safety);
    }

    fn safety(&self) -> Option<crate::input::safety::InputSafety> {
        self.safety.lock().expect("safety lock poisoned").clone()
    }

    /// Live counters, so the UI can show progress during a run.
    pub fn stats(&self) -> PlaybackStats {
        PlaybackStats {
            sent: self.sent.load(Ordering::Relaxed),
            failed: self.failed.load(Ordering::Relaxed),
        }
    }

    fn note_sent(&self) {
        self.sent.fetch_add(1, Ordering::Relaxed);
    }

    fn note_failed(&self) {
        self.failed.fetch_add(1, Ordering::Relaxed);
    }

    pub fn request_stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }

    pub fn stop_requested(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::Relaxed);
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::Relaxed)
    }

    pub fn progress(&self) -> Progress {
        *self.progress.lock().expect("progress lock poisoned")
    }

    fn publish(&self, progress: Progress) {
        *self.progress.lock().expect("progress lock poisoned") = progress;
    }
}

enum Wait {
    Reached,
    Stopped,
    Paused(Duration),
    Failed(String),
}

/// Waits until `target`, honouring stop and pause. Returns how long a pause lasted so
/// the caller can slide the remaining schedule.
fn wait_until(target: Instant, control: &Control) -> Wait {
    loop {
        if control.stop_requested() {
            return Wait::Stopped;
        }
        if let Some(safety) = control.safety() {
            if let Err(e) = safety.check_hold() {
                return Wait::Failed(e.to_string());
            }
        }
        if control.is_paused() {
            let paused_at = Instant::now();
            while control.is_paused() {
                if control.stop_requested() {
                    return Wait::Stopped;
                }
                if let Some(safety) = control.safety() {
                    if let Err(e) = safety.check_hold() {
                        return Wait::Failed(e.to_string());
                    }
                }
                thread::sleep(PAUSE_POLL);
            }
            return Wait::Paused(paused_at.elapsed());
        }
        let now = Instant::now();
        if now >= target {
            return Wait::Reached;
        }
        thread::sleep((target - now).min(STOP_POLL));
    }
}

/// Waits for a target, sliding it by any pause that happens on the way.
/// Returns false when playback was stopped instead.
fn wait_sliding(target: Instant, control: &Control) -> Result<bool, String> {
    let mut target = target;
    loop {
        match wait_until(target, control) {
            Wait::Reached => return Ok(true),
            Wait::Stopped => return Ok(false),
            Wait::Paused(paused_for) => target += paused_for,
            Wait::Failed(message) => return Err(message),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum HeldInput {
    Button(MouseButton),
    Key(KeyRef),
}

/// Releases everything still held, in reverse press order. Attempts every release even
/// if one fails, and returns the first error.
fn release_all(input: &mut dyn MacroInput, held: &mut Vec<HeldInput>) -> Option<InputError> {
    let mut first = None;
    while let Some(item) = held.pop() {
        let result = match &item {
            HeldInput::Button(b) => input.mouse_up(*b),
            HeldInput::Key(k) => input.key_up(k),
        };
        if let Err(e) = result {
            first.get_or_insert(e);
        }
    }
    first
}

/// Runs the macro until it completes, is stopped, or an input call fails.
/// All held input is released before this returns.
pub fn run_playback(
    input: &mut dyn MacroInput,
    plan: &PlaybackPlan,
    control: &Control,
) -> PlaybackOutcome {
    let mut stats = PlaybackStats::default();
    let mut held: Vec<HeldInput> = Vec::new();
    let offsets = plan.offsets();
    let repetition = plan.repetition();
    let origin = Instant::now();

    match wait_sliding(origin + Duration::from_millis(plan.start_delay_ms), control) {
        Ok(true) => {}
        Ok(false) => return PlaybackOutcome::Stopped(stats),
        Err(message) => {
            let _ = release_all(input, &mut held);
            return PlaybackOutcome::Failed { stats, message };
        }
    }

    for repeat in 0..plan.repeat_count {
        for (index, step) in plan.steps.iter().enumerate() {
            let target = origin + repetition * repeat + offsets[index];
            match wait_sliding(target, control) {
                Ok(true) => {}
                Ok(false) => {
                    let _ = release_all(input, &mut held);
                    return PlaybackOutcome::Stopped(stats);
                }
                Err(message) => {
                    let _ = release_all(input, &mut held);
                    return PlaybackOutcome::Failed { stats, message };
                }
            }
            control.publish(Progress {
                index,
                event_count: plan.steps.len(),
                repeat: repeat + 1,
                repeat_count: plan.repeat_count,
            });

            let result = apply(input, step, &mut held);
            match result {
                Ok(()) => {
                    stats.sent += 1;
                    control.note_sent();
                }
                Err(e) => {
                    stats.failed += 1;
                    control.note_failed();
                    let _ = release_all(input, &mut held);
                    return PlaybackOutcome::Failed {
                        stats,
                        message: e.to_string(),
                    };
                }
            }
        }
    }

    if let Some(e) = release_all(input, &mut held) {
        stats.failed += 1;
        control.note_failed();
        return PlaybackOutcome::Failed {
            stats,
            message: e.to_string(),
        };
    }
    PlaybackOutcome::Completed(stats)
}

fn apply(
    input: &mut dyn MacroInput,
    step: &Step,
    held: &mut Vec<HeldInput>,
) -> Result<(), InputError> {
    match step {
        Step::Move { spec } => input.move_to_coordinate(*spec),
        Step::MouseDown(button) => {
            input.mouse_down(*button)?;
            held.push(HeldInput::Button(*button));
            Ok(())
        }
        Step::MouseUp(button) => {
            // Only release a button this run pressed; never one the user is holding.
            if let Some(pos) = held.iter().position(|h| h == &HeldInput::Button(*button)) {
                // Forget it only after the release call succeeds: if it fails, the item
                // stays on the held list so the final cleanup can try again.
                input.mouse_up(*button)?;
                held.remove(pos);
            }
            Ok(())
        }
        Step::KeyDown(key) => {
            input.key_down(key)?;
            held.push(HeldInput::Key(key.clone()));
            Ok(())
        }
        Step::KeyUp(key) => {
            if let Some(pos) = held.iter().position(|h| h == &HeldInput::Key(key.clone())) {
                input.key_up(key)?;
                held.remove(pos);
            }
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct FakeMacro {
        log: Vec<String>,
        held: Vec<String>,
        fail_on_send: Option<usize>,
        sends: usize,
    }

    impl FakeMacro {
        fn note(&mut self, line: String) -> Result<(), InputError> {
            let index = self.sends;
            self.sends += 1;
            if self.fail_on_send == Some(index) {
                return Err(InputError::Send("boom".into()));
            }
            self.log.push(line);
            Ok(())
        }
    }

    impl MacroInput for FakeMacro {
        fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
            self.note(format!("move {x},{y}"))
        }
        fn mouse_down(&mut self, button: MouseButton) -> Result<(), InputError> {
            self.note(format!("down {button:?}"))?;
            self.held.push(format!("{button:?}"));
            Ok(())
        }
        fn mouse_up(&mut self, button: MouseButton) -> Result<(), InputError> {
            self.note(format!("up {button:?}"))?;
            self.held.retain(|b| *b != format!("{button:?}"));
            Ok(())
        }
        fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.note(format!("kdown {key:?}"))?;
            self.held.push(format!("{key:?}"));
            Ok(())
        }
        fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.note(format!("kup {key:?}"))?;
            self.held.retain(|k| *k != format!("{key:?}"));
            Ok(())
        }
    }

    fn events() -> Vec<MacroEvent> {
        vec![
            MacroEvent::new(
                0,
                EventKind::MouseMove {
                    mode: CoordinateMode::Screen,
                    x: 10,
                    y: 20,
                },
            ),
            MacroEvent::new(
                10,
                EventKind::MouseDown {
                    button: MouseButton::Left,
                },
            ),
            MacroEvent::new(
                10,
                EventKind::MouseUp {
                    button: MouseButton::Left,
                },
            ),
        ]
    }

    fn plan() -> PlaybackPlan {
        PlaybackPlan::build(&events(), 1, 1.0, 0).unwrap()
    }

    #[test]
    fn build_rejects_bad_parameters() {
        assert!(PlaybackPlan::build(&[], 1, 1.0, 0).is_err());
        assert!(PlaybackPlan::build(&events(), 0, 1.0, 0)
            .unwrap_err()
            .contains("Repeat count"));
        assert!(PlaybackPlan::build(&events(), 1, 0.0, 0)
            .unwrap_err()
            .contains("speed"));
        assert!(PlaybackPlan::build(&events(), 1, 1.0, 99_999)
            .unwrap_err()
            .contains("Start delay"));
    }

    #[test]
    fn offsets_are_cumulative_and_speed_scaled() {
        let one = PlaybackPlan::build(&events(), 1, 1.0, 0).unwrap();
        assert_eq!(
            one.offsets(),
            vec![
                Duration::from_millis(0),
                Duration::from_millis(10),
                Duration::from_millis(20)
            ]
        );
        assert_eq!(one.repetition(), Duration::from_millis(20));

        let double = PlaybackPlan::build(&events(), 1, 2.0, 0).unwrap();
        assert_eq!(
            double.offsets(),
            vec![
                Duration::from_millis(0),
                Duration::from_millis(5),
                Duration::from_millis(10)
            ]
        );
    }

    #[test]
    fn a_window_move_is_kept_typed_for_dispatch_time_resolution() {
        let events = vec![MacroEvent::new(
            0,
            EventKind::MouseMove {
                mode: CoordinateMode::Window,
                x: 100,
                y: 40,
            },
        )];
        let plan = PlaybackPlan::build(&events, 1, 1.0, 0).unwrap();
        assert_eq!(
            plan.steps[0],
            Step::Move {
                spec: CoordinateSpec::window(100, 40)
            }
        );
        assert_eq!(
            plan.first_window_coordinate(),
            Some(CoordinateSpec::window(100, 40))
        );
    }

    #[test]
    fn plays_events_in_order() {
        let mut input = FakeMacro::default();
        let control = Control::new(Progress::default());
        let outcome = run_playback(&mut input, &plan(), &control);
        assert_eq!(
            outcome,
            PlaybackOutcome::Completed(PlaybackStats { sent: 3, failed: 0 })
        );
        assert_eq!(input.log, vec!["move 10,20", "down Left", "up Left"]);
        assert!(input.held.is_empty());
    }

    #[test]
    fn fixed_repeat_count_replays_the_whole_macro() {
        let mut input = FakeMacro::default();
        let control = Control::new(Progress::default());
        let plan = PlaybackPlan::build(&events(), 3, 1.0, 0).unwrap();
        let outcome = run_playback(&mut input, &plan, &control);
        assert_eq!(
            outcome,
            PlaybackOutcome::Completed(PlaybackStats { sent: 9, failed: 0 })
        );
        assert_eq!(input.log.len(), 9);
        assert_eq!(control.progress().repeat, 3);
    }

    #[test]
    fn stop_before_the_start_delay_sends_nothing() {
        let mut input = FakeMacro::default();
        let control = Control::new(Progress::default());
        control.request_stop();
        let plan = PlaybackPlan::build(&events(), 1, 1.0, 500).unwrap();
        assert_eq!(
            run_playback(&mut input, &plan, &control),
            PlaybackOutcome::Stopped(PlaybackStats::default())
        );
        assert!(input.log.is_empty());
    }

    #[test]
    fn stop_during_playback_is_prompt_and_leaves_nothing_held() {
        let mut input = FakeMacro::default();
        let control = Control::new(Progress::default());
        let long = vec![
            MacroEvent::new(0, EventKind::KeyDown { key: "Ctrl".into() }),
            MacroEvent::new(0, EventKind::KeyDown { key: "A".into() }),
            MacroEvent::new(5_000, EventKind::KeyUp { key: "A".into() }),
            MacroEvent::new(0, EventKind::KeyUp { key: "Ctrl".into() }),
        ];
        let plan = PlaybackPlan::build(&long, 1, 1.0, 0).unwrap();
        let stopper = {
            let control = control.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(60));
                let requested = Instant::now();
                control.request_stop();
                requested
            })
        };
        let outcome = run_playback(&mut input, &plan, &control);
        let requested_at = stopper.join().unwrap();
        assert!(
            matches!(outcome, PlaybackOutcome::Stopped(_)),
            "{outcome:?}"
        );
        assert!(requested_at.elapsed() < Duration::from_millis(300));
        assert!(
            input.held.is_empty(),
            "held input left behind: {:?}",
            input.held
        );
        // Both keys were released in reverse order.
        assert_eq!(
            input.log,
            vec![
                "kdown Modifier(Ctrl)",
                "kdown Primary(Char('a'))",
                "kup Primary(Char('a'))",
                "kup Modifier(Ctrl)",
            ]
        );
    }

    #[test]
    fn pause_holds_the_timeline_and_resume_finishes() {
        let mut input = FakeMacro::default();
        let control = Control::new(Progress::default());
        let plan = PlaybackPlan::build(&events(), 1, 1.0, 0).unwrap();
        let driver = {
            let control = control.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(2));
                control.set_paused(true);
                thread::sleep(Duration::from_millis(80));
                control.set_paused(false);
            })
        };
        let started = Instant::now();
        let outcome = run_playback(&mut input, &plan, &control);
        driver.join().unwrap();
        assert!(
            matches!(outcome, PlaybackOutcome::Completed(_)),
            "{outcome:?}"
        );
        assert!(
            started.elapsed() >= Duration::from_millis(60),
            "pause did not delay playback: {:?}",
            started.elapsed()
        );
        assert_eq!(input.log.len(), 3);
    }

    #[test]
    fn a_failed_press_stops_playback_without_releasing_anything() {
        // The 2nd call (the button press) fails. A press that the OS refused never went
        // down, so the engine must not send a release for it.
        let mut input = FakeMacro {
            fail_on_send: Some(1),
            ..Default::default()
        };
        let control = Control::new(Progress::default());
        let plan = PlaybackPlan::build(&events(), 1, 1.0, 0).unwrap();
        let outcome = run_playback(&mut input, &plan, &control);
        assert!(
            matches!(outcome, PlaybackOutcome::Failed { .. }),
            "{outcome:?}"
        );
        assert_eq!(input.log, vec!["move 10,20"]);
        assert!(input.held.is_empty());
    }

    #[test]
    fn a_failure_after_a_press_releases_what_is_held() {
        // The release call itself fails, so the engine must still try to let go.
        let mut input = FakeMacro {
            fail_on_send: Some(2),
            ..Default::default()
        };
        let control = Control::new(Progress::default());
        let plan = PlaybackPlan::build(&events(), 1, 1.0, 0).unwrap();
        let outcome = run_playback(&mut input, &plan, &control);
        assert!(
            matches!(outcome, PlaybackOutcome::Failed { .. }),
            "{outcome:?}"
        );
        assert_eq!(input.log, vec!["move 10,20", "down Left", "up Left"]);
        assert!(input.held.is_empty(), "button left down: {:?}", input.held);
    }

    #[test]
    fn a_release_for_something_not_held_is_skipped() {
        // A macro with only a release: the engine must not release the user's own button.
        let release_only = vec![MacroEvent::new(
            0,
            EventKind::MouseUp {
                button: MouseButton::Right,
            },
        )];
        let mut input = FakeMacro::default();
        let control = Control::new(Progress::default());
        let plan = PlaybackPlan::build(&release_only, 1, 1.0, 0).unwrap();
        let outcome = run_playback(&mut input, &plan, &control);
        assert!(matches!(outcome, PlaybackOutcome::Completed(_)));
        assert!(input.log.is_empty(), "unexpected input: {:?}", input.log);
        assert!(input.held.is_empty());
    }

    #[test]
    fn progress_reports_the_last_sent_event() {
        let mut input = FakeMacro::default();
        let control = Control::new(Progress::default());
        let plan = PlaybackPlan::build(&events(), 1, 1.0, 0).unwrap();
        run_playback(&mut input, &plan, &control);
        assert_eq!(
            control.progress(),
            Progress {
                index: 2,
                event_count: 3,
                repeat: 1,
                repeat_count: 1
            }
        );
        assert_eq!(control.stats(), PlaybackStats { sent: 3, failed: 0 });
    }

    #[test]
    fn repetitions_are_not_delayed_beyond_the_last_event() {
        // Two events, each 30 ms apart. Two repetitions should take about 60 ms, not 90.
        let evs = vec![
            MacroEvent::new(0, EventKind::KeyDown { key: "A".into() }),
            MacroEvent::new(30, EventKind::KeyUp { key: "A".into() }),
        ];
        let mut input = FakeMacro::default();
        let control = Control::new(Progress::default());
        let plan = PlaybackPlan::build(&evs, 2, 1.0, 0).unwrap();
        let started = Instant::now();
        run_playback(&mut input, &plan, &control);
        let elapsed = started.elapsed();
        assert!(elapsed >= Duration::from_millis(45), "{elapsed:?}");
        assert!(elapsed < Duration::from_millis(110), "{elapsed:?}");
    }
}
