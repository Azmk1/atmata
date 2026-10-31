//! The macro data model: a versioned document holding an ordered list of typed
//! events, each with the elapsed time since the previous one.
//!
//! Timing contract: `delay_ms` is the wait **before** this event, measured from the
//! end of the previous event (or from the start of playback for the first event).
//! Absolute positions in the timeline are therefore the running sum of delays, which
//! keeps playback free of cumulative rounding and lets the UI edit one delay without
//! rewriting every later event.

use crate::clicker::config::MouseButton;
use crate::input::coordinates::CoordinateMode;
use serde::{Deserialize, Serialize};

/// On-disk schema version for a single macro file.
pub const MACRO_SCHEMA_VERSION: u32 = 1;
/// Hard cap on events in one macro. A held key or a fast mouse adds events quickly,
/// so this is the limit that keeps memory and the timeline bounded.
pub const MAX_EVENTS: usize = 20_000;
/// Recording stops by itself after this long, so a forgotten session cannot grow forever.
pub const MAX_RECORDING_MS: u64 = 30 * 60 * 1000;
/// Longest single gap accepted between events (ten minutes).
pub const MAX_EVENT_DELAY_MS: u64 = 10 * 60 * 1000;
/// Largest macro JSON accepted from disk or an import (4 MiB).
pub const MAX_IMPORT_BYTES: usize = 4 * 1024 * 1024;
/// Longest accepted macro name, in characters.
pub const MAX_MACRO_NAME_CHARS: usize = 80;
/// Largest playback repeat count.
pub const MAX_REPEAT: u32 = 1000;
/// Playback speed bounds. 1.0 is real time; 0.1 is ten times slower.
pub const MIN_SPEED: f64 = 0.1;
pub const MAX_SPEED: f64 = 8.0;
/// Longest playback start delay.
pub const MAX_START_DELAY_MS: u64 = 60_000;

/// One recorded or edited action. Serialised with an internal `type` tag so the
/// file reads as data and stays easy to inspect by hand.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum EventKind {
    /// Move the cursor. `Screen` is the legacy physical-desktop space; `Window` is an
    /// offset inside the selected target's client area, resolved at playback time.
    MouseMove {
        #[serde(default)]
        mode: CoordinateMode,
        x: i32,
        y: i32,
    },
    MouseDown {
        button: MouseButton,
    },
    MouseUp {
        button: MouseButton,
    },
    /// Press and hold a key. `key` is a canonical name such as "A", "Ctrl" or "F5".
    KeyDown {
        key: String,
    },
    KeyUp {
        key: String,
    },
}

impl EventKind {
    /// Short machine name used by the UI.
    pub fn type_name(&self) -> &'static str {
        match self {
            EventKind::MouseMove { .. } => "mouseMove",
            EventKind::MouseDown { .. } => "mouseDown",
            EventKind::MouseUp { .. } => "mouseUp",
            EventKind::KeyDown { .. } => "keyDown",
            EventKind::KeyUp { .. } => "keyUp",
        }
    }

    /// Human-readable description, used as the timeline's default label.
    pub fn describe(&self) -> String {
        match self {
            EventKind::MouseMove { mode, x, y } => match mode {
                CoordinateMode::Screen => format!("Move to {x}, {y}"),
                CoordinateMode::Window => format!("Move to client {x}, {y}"),
            },
            EventKind::MouseDown { button } => format!("{} down", button_name(*button)),
            EventKind::MouseUp { button } => format!("{} up", button_name(*button)),
            EventKind::KeyDown { key } => format!("{key} down"),
            EventKind::KeyUp { key } => format!("{key} up"),
        }
    }
}

fn button_name(button: MouseButton) -> &'static str {
    match button {
        MouseButton::Left => "Left",
        MouseButton::Right => "Right",
        MouseButton::Middle => "Middle",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroEvent {
    /// Milliseconds since the previous event (or since playback start for the first).
    pub delay_ms: u64,
    #[serde(flatten)]
    pub kind: EventKind,
    /// Optional human-written label shown instead of the generated description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

impl MacroEvent {
    pub fn new(delay_ms: u64, kind: EventKind) -> Self {
        Self {
            delay_ms,
            kind,
            label: None,
        }
    }

    /// Label to show, preferring a user-written one.
    pub fn title(&self) -> String {
        match &self.label {
            Some(text) if !text.trim().is_empty() => text.clone(),
            _ => self.kind.describe(),
        }
    }
}

/// A saved macro. `id` is also the file name stem and is validated before any I/O.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroDocument {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    /// ISO-8601 UTC, for display only. Never parsed back for behaviour.
    pub created_at: String,
    pub modified_at: String,
    #[serde(default)]
    pub events: Vec<MacroEvent>,
}

/// What the library list shows without loading every event.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroSummary {
    pub id: String,
    pub name: String,
    pub event_count: usize,
    pub duration_ms: u64,
    pub modified_at: String,
}

impl MacroDocument {
    pub fn new(name: impl Into<String>, id: impl Into<String>) -> Self {
        let now = iso_now();
        Self {
            schema_version: MACRO_SCHEMA_VERSION,
            id: id.into(),
            name: name.into(),
            created_at: now.clone(),
            modified_at: now,
            events: Vec::new(),
        }
    }

    /// Sum of every event delay: how long one playback repetition takes at 1.0×.
    pub fn duration_ms(&self) -> u64 {
        self.events
            .iter()
            .fold(0u64, |acc, e| acc.saturating_add(e.delay_ms))
    }

    /// Running start time of every event, in milliseconds from the macro start.
    pub fn offsets(&self) -> Vec<u64> {
        let mut total = 0u64;
        self.events
            .iter()
            .map(|e| {
                total = total.saturating_add(e.delay_ms);
                total
            })
            .collect()
    }

    pub fn summary(&self) -> MacroSummary {
        MacroSummary {
            id: self.id.clone(),
            name: self.name.clone(),
            event_count: self.events.len(),
            duration_ms: self.duration_ms(),
            modified_at: self.modified_at.clone(),
        }
    }

    /// Marks the document as modified, refreshing `modifiedAt`.
    pub fn touch(&mut self) {
        self.modified_at = iso_now();
    }
}

/// Current UTC time as an ISO-8601 string, e.g. `2026-10-27T09:41:07Z`.
///
/// Hand-rolled rather than pulling in a date library: the app only ever formats a
/// timestamp for display and never parses one back.
pub fn iso_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    iso_from_unix(secs)
}

/// Converts seconds since the Unix epoch to `YYYY-MM-DDTHH:MM:SSZ`.
pub fn iso_from_unix(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Days since 1970-01-01 to a proleptic Gregorian date (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> MacroDocument {
        let mut doc = MacroDocument::new("Demo", "m-1-abc");
        doc.events = vec![
            MacroEvent::new(
                0,
                EventKind::MouseMove {
                    mode: CoordinateMode::Screen,
                    x: 10,
                    y: 20,
                },
            ),
            MacroEvent::new(
                120,
                EventKind::MouseDown {
                    button: MouseButton::Left,
                },
            ),
            MacroEvent::new(
                80,
                EventKind::MouseUp {
                    button: MouseButton::Left,
                },
            ),
            MacroEvent::new(0, EventKind::KeyDown { key: "Ctrl".into() }),
        ];
        doc
    }

    #[test]
    fn document_round_trips_through_json() {
        let doc = sample();
        let text = serde_json::to_string(&doc).unwrap();
        let back: MacroDocument = serde_json::from_str(&text).unwrap();
        assert_eq!(doc, back);
    }

    #[test]
    fn event_json_is_flat_and_readable() {
        let text = serde_json::to_string(&MacroEvent::new(
            120,
            EventKind::MouseDown {
                button: MouseButton::Right,
            },
        ))
        .unwrap();
        assert_eq!(
            text,
            r#"{"delayMs":120,"type":"mouseDown","button":"right"}"#
        );
    }

    #[test]
    fn offsets_are_the_running_sum_of_delays() {
        assert_eq!(sample().offsets(), vec![0, 120, 200, 200]);
        assert_eq!(sample().duration_ms(), 200);
    }

    #[test]
    fn labels_fall_back_to_the_event_description() {
        let e = MacroEvent::new(0, EventKind::KeyDown { key: "A".into() });
        assert_eq!(e.title(), "A down");
        let mut e = e;
        e.label = Some("Open menu".into());
        assert_eq!(e.title(), "Open menu");
    }

    #[test]
    fn summary_counts_events_and_duration() {
        let s = sample().summary();
        assert_eq!(s.event_count, 4);
        assert_eq!(s.duration_ms, 200);
        assert_eq!(s.name, "Demo");
    }

    #[test]
    fn missing_label_field_is_accepted() {
        let parsed: MacroEvent =
            serde_json::from_str(r#"{"delayMs":0,"type":"keyUp","key":"A"}"#).unwrap();
        assert_eq!(parsed.label, None);
    }

    #[test]
    fn a_legacy_mouse_move_without_a_mode_is_screen_absolute() {
        let parsed: MacroEvent =
            serde_json::from_str(r#"{"delayMs":0,"type":"mouseMove","x":1,"y":2}"#).unwrap();
        assert_eq!(
            parsed.kind,
            EventKind::MouseMove {
                mode: CoordinateMode::Screen,
                x: 1,
                y: 2,
            }
        );
    }

    #[test]
    fn a_window_mouse_move_round_trips_with_explicit_metadata() {
        let event = MacroEvent::new(
            7,
            EventKind::MouseMove {
                mode: CoordinateMode::Window,
                x: 100,
                y: 40,
            },
        );
        let text = serde_json::to_string(&event).unwrap();
        assert!(text.contains(r#""mode":"window""#), "{text}");
        let back: MacroEvent = serde_json::from_str(&text).unwrap();
        assert_eq!(back, event);
    }

    #[test]
    fn iso_formatting_matches_known_dates() {
        assert_eq!(iso_from_unix(0), "1970-01-01T00:00:00Z");
        // 2026-10-27T00:00:00Z, then 09:41:07 into that day.
        assert_eq!(iso_from_unix(1_793_059_200), "2026-10-27T00:00:00Z");
        assert_eq!(iso_from_unix(1_793_094_067), "2026-10-27T09:41:07Z");
        // Leap day.
        assert_eq!(iso_from_unix(1_709_164_800), "2024-02-29T00:00:00Z");
    }
}
