//! Recording core: turns a stream of raw OS input into macro events.
//!
//! The platform hook ([`crate::platform`]) owns the OS-specific part and only forwards
//! small, allocation-free [`CaptureEvent`]s through a bounded channel. Everything that
//! decides *what* becomes a macro event lives here, so it is unit-testable without a
//! keyboard or a real hook.
//!
//! Filtering rules (each one is deliberate):
//! - **Injected input is not recorded.** The hook drops anything flagged as synthetic,
//!   so playing a macro cannot record itself.
//! - **Auto-repeat is collapsed.** Only the first key-down of a hold is recorded; the
//!   repeats a held key generates are dropped. A macro is press/release, not repeat spam.
//! - **Stray releases are dropped.** A release with no recorded press (for example the
//!   left/right variant of a modifier collapsing onto one name) never enters the buffer.
//! - **Control keys are excluded.** The recording stop shortcut's own keys are removed,
//!   so the macro does not contain the keystroke that ended it.
//! - **Mouse movement is coalesced.** A move is kept when it travels at least
//!   [`MOVE_MIN_DISTANCE_PX`] pixels or when [`MOVE_MIN_INTERVAL_MS`] has passed since
//!   the last kept move. This bounds a slow drag to a sensible number of events.
//! - **Pressing is trimmed.** Presses still held when recording stops are removed, so
//!   a recording can never end in a stuck key or button.

use crate::clicker::config::MouseButton;
use crate::input::coordinates::CoordinateMode;
use crate::input::safety::InputSafety;
use crate::macros::model::{EventKind, MacroEvent, MAX_EVENTS};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

/// Smallest cursor travel that always records a move, in physical pixels.
pub const MOVE_MIN_DISTANCE_PX: i32 = 3;
/// Longest gap between recorded moves, in milliseconds.
pub const MOVE_MIN_INTERVAL_MS: u64 = 30;

/// One raw input event from the OS hook. Holds only `Copy` data: no allocation and no
/// locking happens on the hook thread.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CaptureEvent {
    /// When the OS delivered the event. Timestamps come from the hook, so a busy
    /// recording thread cannot distort the intervals.
    pub at: Instant,
    pub kind: CapturedKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CapturedKind {
    MouseMove { x: i32, y: i32 },
    MouseDown { button: MouseButton },
    MouseUp { button: MouseButton },
    KeyDown { key: &'static str },
    KeyUp { key: &'static str },
}

impl CapturedKind {
    fn key(&self) -> Option<&'static str> {
        match self {
            CapturedKind::KeyDown { key } | CapturedKind::KeyUp { key } => Some(key),
            _ => None,
        }
    }
}

/// Non-blocking delivery into the recorder. The hook thread only calls [`CaptureSink::offer`],
/// which never waits: a full queue increments the dropped counter instead of stalling
/// the OS input hook.
#[derive(Clone)]
pub struct CaptureSink {
    tx: std::sync::mpsc::SyncSender<CaptureEvent>,
    dropped: Arc<AtomicU64>,
}

impl CaptureSink {
    pub fn new(tx: std::sync::mpsc::SyncSender<CaptureEvent>, dropped: Arc<AtomicU64>) -> Self {
        Self { tx, dropped }
    }

    /// True when the event was queued, false when the buffer was full.
    pub fn offer(&self, event: CaptureEvent) -> bool {
        match self.tx.try_send(event) {
            Ok(()) => true,
            Err(_) => {
                self.dropped.fetch_add(1, Ordering::Relaxed);
                false
            }
        }
    }
}

/// The OS capture backend. Implemented by the Windows low-level hook; tests supply a
/// scripted fake through [`CaptureFactory`].
pub trait InputCapture: Send {
    /// Installs the hooks and starts delivering events into `sink`. When `record_keys`
    /// is false the keyboard hook is not installed at all, so key data never reaches
    /// the process during a mouse-only recording.
    /// A failure here is reported to the user as a failed start.
    fn start(&mut self, sink: CaptureSink, record_keys: bool) -> Result<(), String>;
    /// Removes the hooks. Safe to call more than once.
    fn stop(&mut self);
}

/// Creates a capture backend on demand.
pub type CaptureFactory = Box<dyn Fn() -> Result<Box<dyn InputCapture>, String> + Send + Sync>;

/// Keys that must never appear in a recording: the shortcuts that stop or control it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ExcludedKeys(Vec<String>);

impl ExcludedKeys {
    pub fn new<I, S>(keys: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Self(
            keys.into_iter()
                .map(|k| k.into().trim().to_ascii_lowercase())
                .filter(|k| !k.is_empty())
                .collect(),
        )
    }

    fn contains(&self, key: &str) -> bool {
        let lower = key.to_ascii_lowercase();
        self.0.contains(&lower)
    }
}

/// Accumulates captured events into macro events. Owned by the recorder worker thread.
pub struct RecorderCore {
    events: Vec<MacroEvent>,
    /// Keys currently held, in the order they were pressed.
    held_keys: Vec<&'static str>,
    held_buttons: Vec<MouseButton>,
    excluded: ExcludedKeys,
    started: Instant,
    last_at: Instant,
    last_move: Option<(Instant, i32, i32)>,
    /// True when no events have been added yet, so the first delay is measured from the
    /// moment recording actually started.
    empty: bool,
    at_limit: bool,
    /// False for a mouse-only session. Defence in depth: the hook is not installed for
    /// keys in that mode either.
    record_keys: bool,
    /// Coordinate space recorded into each MouseMove event.
    coordinate_mode: CoordinateMode,
    /// Present for window-relative recording. Each physical point is converted against
    /// the target's current client rect, so moving the window mid-recording is handled.
    safety: Option<InputSafety>,
    /// First target failure during a relative recording. The controller stops the
    /// session instead of silently falling back to absolute coordinates.
    failure: Option<String>,
}

impl RecorderCore {
    pub fn new(started: Instant, excluded: ExcludedKeys) -> Self {
        Self::with_keyboard(started, excluded, true)
    }

    pub fn with_keyboard(started: Instant, excluded: ExcludedKeys, record_keys: bool) -> Self {
        Self::with_mode(started, excluded, record_keys, CoordinateMode::Screen, None)
    }

    pub fn with_mode(
        started: Instant,
        excluded: ExcludedKeys,
        record_keys: bool,
        coordinate_mode: CoordinateMode,
        safety: Option<InputSafety>,
    ) -> Self {
        Self {
            events: Vec::new(),
            held_keys: Vec::new(),
            held_buttons: Vec::new(),
            excluded,
            started,
            last_at: started,
            last_move: None,
            empty: true,
            at_limit: false,
            record_keys,
            coordinate_mode,
            safety,
            failure: None,
        }
    }

    pub fn len(&self) -> usize {
        self.events.len()
    }

    pub fn is_empty(&self) -> bool {
        self.events.is_empty()
    }

    /// True once the event cap has been reached; the worker stops recording.
    pub fn at_limit(&self) -> bool {
        self.at_limit
    }

    /// The first target failure that should end a relative recording.
    pub fn failure(&self) -> Option<&str> {
        self.failure.as_deref()
    }

    /// Feeds one captured event. Returns true when it became a macro event.
    pub fn push(&mut self, event: CaptureEvent) -> bool {
        if self.at_limit {
            return false;
        }
        if let Some(key) = event.kind.key() {
            if !self.record_keys || self.excluded.contains(key) {
                return false;
            }
        }
        match event.kind {
            CapturedKind::MouseMove { x, y } => {
                let (mode, x, y) = match self.coordinate_mode {
                    CoordinateMode::Screen => (CoordinateMode::Screen, x, y),
                    CoordinateMode::Window => {
                        let Some(safety) = self.safety.as_ref() else {
                            self.failure =
                                Some("Window-relative recording has no target.".to_string());
                            return false;
                        };
                        match safety.client_point(x, y) {
                            Ok((client_x, client_y)) => {
                                (CoordinateMode::Window, client_x, client_y)
                            }
                            Err(message) => {
                                self.failure = Some(message);
                                return false;
                            }
                        }
                    }
                };
                if !self.should_keep_move(event.at, x, y) {
                    return false;
                }
                self.last_move = Some((event.at, x, y));
                self.record(event.at, EventKind::MouseMove { mode, x, y })
            }
            CapturedKind::MouseDown { button } => {
                if self.held_buttons.contains(&button) {
                    // A duplicate press without a release: keep the pairing intact.
                    return false;
                }
                self.held_buttons.push(button);
                self.record(event.at, EventKind::MouseDown { button })
            }
            CapturedKind::MouseUp { button } => {
                if let Some(pos) = self.held_buttons.iter().position(|b| *b == button) {
                    self.held_buttons.remove(pos);
                    self.record(event.at, EventKind::MouseUp { button })
                } else {
                    // Release of a button this recording never saw pressed.
                    false
                }
            }
            CapturedKind::KeyDown { key } => {
                if self.held_keys.contains(&key) {
                    // Auto-repeat of a held key.
                    return false;
                }
                self.held_keys.push(key);
                self.record(
                    event.at,
                    EventKind::KeyDown {
                        key: key.to_string(),
                    },
                )
            }
            CapturedKind::KeyUp { key } => {
                if let Some(pos) = self.held_keys.iter().position(|k| *k == key) {
                    self.held_keys.remove(pos);
                    self.record(
                        event.at,
                        EventKind::KeyUp {
                            key: key.to_string(),
                        },
                    )
                } else {
                    false
                }
            }
        }
    }

    fn should_keep_move(&self, at: Instant, x: i32, y: i32) -> bool {
        match self.last_move {
            None => true,
            Some((last_at, last_x, last_y)) => {
                let moved = (x - last_x).abs() + (y - last_y).abs() >= MOVE_MIN_DISTANCE_PX;
                let waited = at.duration_since(last_at).as_millis() as u64 >= MOVE_MIN_INTERVAL_MS;
                moved || waited
            }
        }
    }

    fn record(&mut self, at: Instant, kind: EventKind) -> bool {
        let elapsed = at.duration_since(self.last_at).as_millis() as u64;
        // The very first event measures from the start of the session.
        let delay = if self.empty {
            at.duration_since(self.started).as_millis() as u64
        } else {
            elapsed
        };
        self.events.push(MacroEvent::new(delay, kind));
        self.last_at = at;
        self.empty = false;
        if self.events.len() >= MAX_EVENTS {
            self.at_limit = true;
        }
        true
    }

    /// Elapsed time since recording started, capped for display.
    pub fn elapsed_ms(&self, now: Instant) -> u64 {
        now.duration_since(self.started).as_millis() as u64
    }

    /// Finalises the recording: removes any press that never got its release, which is
    /// what a stop in the middle of a chord or a held button looks like.
    pub fn finish(mut self) -> Vec<MacroEvent> {
        trim_unreleased(&mut self.events);
        self.events
    }
}

/// Removes press events whose release never arrived.
///
/// A press that is still held when recording stops cannot be part of a replayable
/// macro, so it is removed. Releases are unaffected: a valid press always keeps its
/// release because releases are only recorded when the press was recorded.
fn trim_unreleased(events: &mut Vec<MacroEvent>) {
    // Find which sources are still held at the end, then drop their press events.
    let mut held: Vec<(Source, usize)> = Vec::new();
    for (index, event) in events.iter().enumerate() {
        match &event.kind {
            EventKind::KeyDown { key } => {
                if !held.iter().any(|(s, _)| *s == Source::Key(key.clone())) {
                    held.push((Source::Key(key.clone()), index));
                }
            }
            EventKind::KeyUp { key } => {
                held.retain(|(s, _)| *s != Source::Key(key.clone()));
            }
            EventKind::MouseDown { button } => {
                if !held.iter().any(|(s, _)| *s == Source::Button(*button)) {
                    held.push((Source::Button(*button), index));
                }
            }
            EventKind::MouseUp { button } => {
                held.retain(|(s, _)| *s != Source::Button(*button));
            }
            EventKind::MouseMove { .. } => {}
        }
    }
    let mut indices: Vec<usize> = held.into_iter().map(|(_, i)| i).collect();
    indices.sort_unstable();
    for index in indices.into_iter().rev() {
        events.remove(index);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Source {
    Key(String),
    Button(MouseButton),
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn core() -> (RecorderCore, Instant) {
        let start = Instant::now();
        (RecorderCore::new(start, ExcludedKeys::new(["F9"])), start)
    }

    fn ev(at: Instant, kind: CapturedKind) -> CaptureEvent {
        CaptureEvent { at, kind }
    }

    fn after(start: Instant, ms: u64) -> Instant {
        start + Duration::from_millis(ms)
    }

    #[test]
    fn records_press_and_release_with_delays() {
        let (mut core, t0) = core();
        assert!(core.push(ev(after(t0, 40), CapturedKind::KeyDown { key: "A" })));
        assert!(core.push(ev(after(t0, 90), CapturedKind::KeyUp { key: "A" })));
        let events = core.finish();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].delay_ms, 40);
        assert_eq!(events[1].delay_ms, 50);
        assert_eq!(events[0].kind, EventKind::KeyDown { key: "A".into() });
    }

    #[test]
    fn auto_repeat_is_collapsed_into_one_press() {
        let (mut core, t0) = core();
        core.push(ev(after(t0, 0), CapturedKind::KeyDown { key: "A" }));
        for ms in [30, 60, 90] {
            assert!(!core.push(ev(after(t0, ms), CapturedKind::KeyDown { key: "A" })));
        }
        core.push(ev(after(t0, 200), CapturedKind::KeyUp { key: "A" }));
        let events = core.finish();
        assert_eq!(events.len(), 2, "{events:?}");
        assert_eq!(events[1].delay_ms, 200);
    }

    #[test]
    fn control_keys_are_not_recorded() {
        let (mut core, t0) = core();
        core.push(ev(after(t0, 0), CapturedKind::KeyDown { key: "F9" }));
        core.push(ev(after(t0, 1), CapturedKind::KeyUp { key: "F9" }));
        assert!(core.finish().is_empty());
    }

    #[test]
    fn stop_chord_keeps_the_macro_balanced() {
        // Ctrl down, F9 (stop) pressed and released, then Ctrl released before the hook
        // goes away. With F9 excluded the recording must still be valid.
        let (mut core, t0) = core();
        core.push(ev(after(t0, 0), CapturedKind::KeyDown { key: "Ctrl" }));
        core.push(ev(after(t0, 10), CapturedKind::KeyDown { key: "F9" }));
        core.push(ev(after(t0, 20), CapturedKind::KeyUp { key: "F9" }));
        core.push(ev(after(t0, 30), CapturedKind::KeyUp { key: "Ctrl" }));
        let events = core.finish();
        let expected = vec![
            MacroEvent::new(0, EventKind::KeyDown { key: "Ctrl".into() }),
            MacroEvent::new(30, EventKind::KeyUp { key: "Ctrl".into() }),
        ];
        assert_eq!(events, expected);
    }

    #[test]
    fn a_stop_mid_chord_trims_the_unreleased_modifier() {
        // Ctrl is pressed, then recording stops before its release arrives.
        let (mut core, t0) = core();
        core.push(ev(after(t0, 0), CapturedKind::KeyDown { key: "Ctrl" }));
        core.push(ev(after(t0, 40), CapturedKind::KeyDown { key: "A" }));
        core.push(ev(after(t0, 50), CapturedKind::KeyUp { key: "A" }));
        let events = core.finish();
        assert_eq!(
            events,
            vec![
                MacroEvent::new(40, EventKind::KeyDown { key: "A".into() }),
                MacroEvent::new(10, EventKind::KeyUp { key: "A".into() }),
            ],
            "the dangling Ctrl press must be removed"
        );
    }

    #[test]
    fn stray_release_is_ignored() {
        let (mut core, t0) = core();
        assert!(!core.push(ev(after(t0, 0), CapturedKind::KeyUp { key: "A" })));
        assert!(!core.push(ev(
            after(t0, 1),
            CapturedKind::MouseUp {
                button: MouseButton::Left
            }
        )));
        assert!(core.finish().is_empty());
    }

    #[test]
    fn mouse_moves_are_coalesced_but_gaps_are_kept() {
        let (mut core, t0) = core();
        // First move is always kept.
        assert!(core.push(ev(after(t0, 0), CapturedKind::MouseMove { x: 100, y: 100 })));
        // Tiny move immediately after: dropped.
        assert!(!core.push(ev(after(t0, 2), CapturedKind::MouseMove { x: 101, y: 100 })));
        // Far move: kept.
        assert!(core.push(ev(after(t0, 4), CapturedKind::MouseMove { x: 140, y: 100 })));
        // Small move after a long pause: kept.
        assert!(core.push(ev(
            after(t0, 60),
            CapturedKind::MouseMove { x: 141, y: 100 }
        )));
        assert_eq!(core.len(), 3);
    }

    #[test]
    fn duplicate_button_press_is_not_recorded_twice() {
        let (mut core, t0) = core();
        core.push(ev(
            after(t0, 0),
            CapturedKind::MouseDown {
                button: MouseButton::Right,
            },
        ));
        assert!(!core.push(ev(
            after(t0, 5),
            CapturedKind::MouseDown {
                button: MouseButton::Right
            }
        )));
        core.push(ev(
            after(t0, 10),
            CapturedKind::MouseUp {
                button: MouseButton::Right,
            },
        ));
        assert_eq!(core.len(), 2);
    }

    #[test]
    fn event_cap_is_enforced() {
        let start = Instant::now();
        let mut core = RecorderCore::new(start, ExcludedKeys::default());
        for i in 0..MAX_EVENTS {
            let at = start + Duration::from_millis(i as u64);
            core.push(ev(at, CapturedKind::KeyDown { key: "A" }));
            core.push(ev(at, CapturedKind::KeyUp { key: "A" }));
        }
        assert!(core.at_limit());
    }

    #[test]
    fn mouse_only_session_ignores_keys() {
        let start = Instant::now();
        let mut core = RecorderCore::with_keyboard(start, ExcludedKeys::default(), false);
        assert!(!core.push(ev(after(start, 0), CapturedKind::KeyDown { key: "A" })));
        assert!(core.push(ev(
            after(start, 5),
            CapturedKind::MouseDown {
                button: MouseButton::Left,
            }
        )));
        assert!(core.push(ev(
            after(start, 9),
            CapturedKind::MouseUp {
                button: MouseButton::Left,
            }
        )));
        assert_eq!(core.len(), 2, "only the mouse events should be kept");
    }

    #[test]
    fn a_full_buffer_counts_dropped_events_instead_of_blocking() {
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let dropped = Arc::new(AtomicU64::new(0));
        let sink = CaptureSink::new(tx, Arc::clone(&dropped));
        let at = Instant::now();
        assert!(sink.offer(ev(at, CapturedKind::KeyDown { key: "A" })));
        assert!(!sink.offer(ev(at, CapturedKind::KeyDown { key: "B" })));
        assert_eq!(dropped.load(Ordering::Relaxed), 1);
        assert!(rx.try_recv().is_ok());
    }

    #[test]
    fn excluded_keys_match_case_insensitively() {
        let excluded = ExcludedKeys::new([" ctrl ", "F9"]);
        assert!(excluded.contains("Ctrl"));
        assert!(excluded.contains("f9"));
        assert!(!excluded.contains("A"));
    }
}
