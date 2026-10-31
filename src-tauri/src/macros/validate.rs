//! Macro validation and repair.
//!
//! A macro is only played when it passes [`validate`]: every key name must parse,
//! every delay must be bounded, and every press must have exactly one matching
//! release in a properly nested order. Editing can break that, so an invalid macro
//! is refused rather than half-replayed.
//!
//! [`repair`] removes only what is unambiguously wrong (a stray release, a duplicate
//! press, a press that is never released). It never invents a missing event.

use super::model::{
    EventKind, MacroDocument, MacroEvent, MAX_EVENTS, MAX_EVENT_DELAY_MS, MAX_MACRO_NAME_CHARS,
};
use crate::clicker::config::MouseButton;
use crate::keyboard::combo::{KeyCombo, Modifier};
use crate::keyboard::engine::KeyRef;

/// Largest absolute screen coordinate accepted in an event.
pub const MAX_COORDINATE: i32 = 1_000_000;
/// Longest accepted per-event label.
pub const MAX_LABEL_CHARS: usize = 120;

/// Parses a canonical key name ("A", "Ctrl", "F5", "Space") into the engine's key type.
///
/// A macro records a *single* key per event, because modifiers are recorded as their
/// own press/release events. A name carrying a `+` (such as "Ctrl+S") is rejected
/// here: accepting it would send two keys for one event and break the down/up pairing.
pub fn parse_key_name(name: &str) -> Result<KeyRef, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Key name is empty.".into());
    }
    let lower = trimmed.to_ascii_lowercase();
    let modifier = match lower.as_str() {
        "ctrl" | "control" => Some(Modifier::Ctrl),
        "alt" => Some(Modifier::Alt),
        "shift" => Some(Modifier::Shift),
        "meta" | "win" | "cmd" | "super" => Some(Modifier::Meta),
        _ => None,
    };
    if let Some(m) = modifier {
        return Ok(KeyRef::Modifier(m));
    }
    let combo = KeyCombo::parse(trimmed).map_err(|e| format!("Unknown key \"{name}\": {e}"))?;
    if !combo.modifiers.is_empty() {
        return Err(format!(
            "\"{name}\" is a combination. A macro event holds one key; record Ctrl and S as separate events."
        ));
    }
    Ok(KeyRef::Primary(combo.key))
}

/// The canonical spelling used in files, derived from what the user or hook supplied.
pub fn canonical_key_name(name: &str) -> Result<String, String> {
    Ok(match parse_key_name(name)? {
        KeyRef::Modifier(m) => match m {
            Modifier::Ctrl => "Ctrl",
            Modifier::Alt => "Alt",
            Modifier::Shift => "Shift",
            Modifier::Meta => "Meta",
        }
        .to_string(),
        KeyRef::Primary(_) => {
            let combo = KeyCombo::parse(name.trim()).map_err(|e| e.to_string())?;
            combo.label()
        }
    })
}

/// A single thing a macro holds down. Keys and buttons share a namespace because a
/// down/up pair of either kind must nest the same way.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Press {
    Button(MouseButton),
    Key(String),
}

/// Splits an event into "which source" plus "pressed or released".
fn press_of(kind: &EventKind) -> Option<(Press, bool)> {
    Some(match kind {
        EventKind::MouseDown { button } => (Press::Button(*button), true),
        EventKind::MouseUp { button } => (Press::Button(*button), false),
        EventKind::KeyDown { key } => (Press::Key(key.clone()), true),
        EventKind::KeyUp { key } => (Press::Key(key.clone()), false),
        EventKind::MouseMove { .. } => return None,
    })
}

fn describe_press(press: &Press) -> String {
    match press {
        Press::Button(MouseButton::Left) => "Left button".into(),
        Press::Button(MouseButton::Right) => "Right button".into(),
        Press::Button(MouseButton::Middle) => "Middle button".into(),
        Press::Key(k) => format!("Key {k}"),
    }
}

/// Validates a whole document. Returns the first problem found, phrased for the UI.
pub fn validate(doc: &MacroDocument) -> Result<(), String> {
    if doc.schema_version == 0 || doc.schema_version > super::model::MACRO_SCHEMA_VERSION {
        return Err(format!(
            "Unsupported macro schema version {} (this build supports {}).",
            doc.schema_version,
            super::model::MACRO_SCHEMA_VERSION
        ));
    }
    if doc.name.trim().is_empty() {
        return Err("Give the macro a name before saving or playing it.".into());
    }
    if doc.name.chars().count() > MAX_MACRO_NAME_CHARS {
        return Err(format!(
            "Macro name is too long ({} characters, maximum {MAX_MACRO_NAME_CHARS}).",
            doc.name.chars().count()
        ));
    }
    if doc.events.is_empty() {
        return Err("This macro has no events yet. Record something first.".into());
    }
    if doc.events.len() > MAX_EVENTS {
        return Err(format!(
            "This macro has {} events, more than the {MAX_EVENTS} supported.",
            doc.events.len()
        ));
    }

    let mut pressed: Vec<Press> = Vec::new();
    for (index, event) in doc.events.iter().enumerate() {
        validate_event(index, event)?;
        let Some((press, is_down)) = press_of(&event.kind) else {
            continue;
        };
        if is_down {
            if pressed.contains(&press) {
                return Err(format!(
                    "Event {} presses {} again before releasing it.",
                    index + 1,
                    describe_press(&press)
                ));
            }
            pressed.push(press);
        } else if let Some(pos) = pressed.iter().position(|p| *p == press) {
            pressed.remove(pos);
        } else {
            return Err(format!(
                "Event {} releases {} that was never pressed.",
                index + 1,
                describe_press(&press)
            ));
        }
    }
    if let Some(left) = pressed.first() {
        return Err(format!(
            "The macro ends with {} still pressed. Add the matching release.",
            describe_press(left)
        ));
    }
    Ok(())
}

fn validate_event(index: usize, event: &MacroEvent) -> Result<(), String> {
    if event.delay_ms > MAX_EVENT_DELAY_MS {
        return Err(format!(
            "Event {} waits {} ms, more than the {MAX_EVENT_DELAY_MS} ms maximum.",
            index + 1,
            event.delay_ms
        ));
    }
    if let Some(label) = &event.label {
        if label.chars().count() > MAX_LABEL_CHARS {
            return Err(format!(
                "Event {} has a label longer than {MAX_LABEL_CHARS} characters.",
                index + 1
            ));
        }
    }
    match &event.kind {
        EventKind::MouseMove { x, y, .. } => {
            if x.abs() > MAX_COORDINATE || y.abs() > MAX_COORDINATE {
                return Err(format!(
                    "Event {} moves to ({x}, {y}), outside the supported range.",
                    index + 1
                ));
            }
        }
        EventKind::KeyDown { key } | EventKind::KeyUp { key } => {
            parse_key_name(key).map_err(|e| format!("Event {}: {e}", index + 1))?;
        }
        EventKind::MouseDown { .. } | EventKind::MouseUp { .. } => {}
    }
    Ok(())
}

/// What [`repair`] changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepairReport {
    pub events: Vec<MacroEvent>,
    /// Number of events removed.
    pub removed: usize,
    /// Plain-language notes, one per kind of fix.
    pub notes: Vec<String>,
}

/// Removes events that cannot be part of any valid sequence.
///
/// Unambiguous by construction: it only drops a release with no press, a second press
/// of something already held, and a press that is never released. It never adds events,
/// so it cannot change what the macro does beyond removing impossible input.
pub fn repair(events: &[MacroEvent]) -> RepairReport {
    let mut kept: Vec<MacroEvent> = Vec::new();
    // Index in `kept` of the press event for each held source.
    let mut held: Vec<(Press, usize)> = Vec::new();
    let mut stray_up = 0usize;
    let mut duplicate_down = 0usize;

    for event in events {
        match press_of(&event.kind) {
            Some((press, true)) => {
                if held.iter().any(|(p, _)| *p == press) {
                    duplicate_down += 1;
                    continue;
                }
                held.push((press, kept.len()));
                kept.push(event.clone());
            }
            Some((press, false)) => {
                if let Some(pos) = held.iter().position(|(p, _)| *p == press) {
                    held.remove(pos);
                    kept.push(event.clone());
                } else {
                    stray_up += 1;
                }
            }
            None => kept.push(event.clone()),
        }
    }

    // Anything still held at the end was never released: drop its press event.
    let unreleased = held.len();
    let mut indices: Vec<usize> = held.into_iter().map(|(_, i)| i).collect();
    indices.sort_unstable();
    for index in indices.into_iter().rev() {
        kept.remove(index);
    }

    let mut notes = Vec::new();
    if stray_up > 0 {
        notes.push(format!(
            "Removed {stray_up} release event(s) with no matching press."
        ));
    }
    if duplicate_down > 0 {
        notes.push(format!(
            "Removed {duplicate_down} duplicate press event(s)."
        ));
    }
    if unreleased > 0 {
        notes.push(format!(
            "Removed {unreleased} press event(s) that were never released."
        ));
    }
    RepairReport {
        removed: stray_up + duplicate_down + unreleased,
        events: kept,
        notes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::macros::model::MacroDocument;

    fn key(name: &str, down: bool) -> MacroEvent {
        MacroEvent::new(
            0,
            if down {
                EventKind::KeyDown { key: name.into() }
            } else {
                EventKind::KeyUp { key: name.into() }
            },
        )
    }

    fn button(button: MouseButton, down: bool) -> MacroEvent {
        MacroEvent::new(
            0,
            if down {
                EventKind::MouseDown { button }
            } else {
                EventKind::MouseUp { button }
            },
        )
    }

    fn doc(events: Vec<MacroEvent>) -> MacroDocument {
        let mut d = MacroDocument::new("Test", "m-1-abc");
        d.events = events;
        d
    }

    #[test]
    fn accepts_a_balanced_sequence() {
        let d = doc(vec![
            key("Ctrl", true),
            key("S", true),
            key("S", false),
            key("Ctrl", false),
        ]);
        assert!(validate(&d).is_ok());
    }

    #[test]
    fn accepts_out_of_order_releases_between_independent_keys() {
        // A down, B down, A up, B up is fine: they are independent keys.
        let d = doc(vec![
            key("A", true),
            key("B", true),
            key("A", false),
            key("B", false),
        ]);
        assert!(validate(&d).is_ok());
    }

    #[test]
    fn rejects_release_without_press() {
        let err = validate(&doc(vec![key("A", false)])).unwrap_err();
        assert!(err.contains("never pressed"), "{err}");
    }

    #[test]
    fn rejects_double_press() {
        let err =
            validate(&doc(vec![key("A", true), key("A", true), key("A", false)])).unwrap_err();
        assert!(err.contains("presses Key A again"), "{err}");
    }

    #[test]
    fn rejects_sequence_that_ends_held() {
        let err = validate(&doc(vec![key("Ctrl", true)])).unwrap_err();
        assert!(err.contains("still pressed"), "{err}");
    }

    #[test]
    fn rejects_empty_macro_and_bad_name() {
        assert!(validate(&doc(vec![])).unwrap_err().contains("no events"));
        let mut d = doc(vec![key("A", true), key("A", false)]);
        d.name = "   ".into();
        assert!(validate(&d).unwrap_err().contains("name"));
    }

    #[test]
    fn rejects_unknown_key_and_combination_in_event() {
        let mut d = doc(vec![key("A", true), key("A", false)]);
        d.events[0].kind = EventKind::KeyDown {
            key: "Banana".into(),
        };
        assert!(validate(&d).unwrap_err().contains("Unknown key"));
        d.events[0].kind = EventKind::KeyDown {
            key: "Ctrl+S".into(),
        };
        assert!(validate(&d).unwrap_err().contains("holds one key"));
    }

    #[test]
    fn rejects_out_of_range_delay_and_coordinate() {
        let mut d = doc(vec![MacroEvent::new(
            MAX_EVENT_DELAY_MS + 1,
            EventKind::MouseMove {
                mode: crate::input::coordinates::CoordinateMode::Screen,
                x: 0,
                y: 0,
            },
        )]);
        assert!(validate(&d).unwrap_err().contains("waits"));
        d.events[0] = MacroEvent::new(
            0,
            EventKind::MouseMove {
                mode: crate::input::coordinates::CoordinateMode::Screen,
                x: 2_000_000,
                y: 0,
            },
        );
        assert!(validate(&d).unwrap_err().contains("outside"));
    }

    #[test]
    fn rejects_unsupported_schema_version() {
        let mut d = doc(vec![key("A", true), key("A", false)]);
        d.schema_version = 99;
        assert!(validate(&d).unwrap_err().contains("schema version"));
    }

    #[test]
    fn key_names_are_canonicalised() {
        assert_eq!(canonical_key_name("ctrl").unwrap(), "Ctrl");
        assert_eq!(canonical_key_name("a").unwrap(), "A");
        assert_eq!(canonical_key_name("f5").unwrap(), "F5");
        assert_eq!(canonical_key_name("space").unwrap(), "Space");
        assert!(canonical_key_name("Ctrl+S").is_err());
    }

    #[test]
    fn repair_drops_stray_release_and_unreleased_press() {
        let events = vec![
            // A stray release first: impossible.
            button(MouseButton::Left, false),
            key("A", true),
            key("A", false),
            // Pressed but never released.
            key("Shift", true),
            MacroEvent::new(
                5,
                EventKind::MouseMove {
                    mode: crate::input::coordinates::CoordinateMode::Screen,
                    x: 1,
                    y: 2,
                },
            ),
        ];
        let report = repair(&events);
        assert_eq!(report.removed, 2);
        assert_eq!(
            report.events,
            vec![
                key("A", true),
                key("A", false),
                MacroEvent::new(
                    5,
                    EventKind::MouseMove {
                        mode: crate::input::coordinates::CoordinateMode::Screen,
                        x: 1,
                        y: 2,
                    },
                )
            ]
        );
        // The repaired sequence must validate.
        let mut d = doc(report.events);
        d.name = "Repaired".into();
        // The stray coordinate event is fine; only the unbalanced press was removed.
        assert!(validate(&d).is_ok());
    }

    #[test]
    fn repair_removes_duplicate_press_only() {
        let events = vec![key("A", true), key("A", true), key("A", false)];
        let report = repair(&events);
        assert_eq!(report.removed, 1);
        assert_eq!(report.events.len(), 2);
        assert_eq!(report.notes.len(), 1);
    }

    #[test]
    fn repair_leaves_a_valid_sequence_untouched() {
        let events = vec![
            key("Ctrl", true),
            button(MouseButton::Left, true),
            button(MouseButton::Left, false),
            key("Ctrl", false),
        ];
        let report = repair(&events);
        assert_eq!(report.removed, 0);
        assert_eq!(report.events, events);
        assert!(report.notes.is_empty());
    }
}
