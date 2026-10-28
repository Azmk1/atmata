//! Global hotkey registration: emergency stop plus the two toggle hotkeys.
//!
//! Rules:
//! - Every shortcut is parsed and checked for duplicates among the app's own
//!   hotkeys before anything is registered, so a bad edit never reaches the OS.
//! - The emergency stop is registered first and has priority. If it fails the
//!   caller keeps the previous emergency stop active instead of leaving none.
//! - Changing a shortcut unregisters only the app's previous shortcuts, then
//!   registers the new set. If the new set fails, the previous set is restored.
//! - Callbacks only send a request to the controllers; they never start work directly.

use crate::keyboard::combo::KeyCombo;
use crate::settings::AppSettings;
use serde::Serialize;
use std::fmt;
use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Which hotkey an action belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HotkeyAction {
    EmergencyStop,
    ToggleAutoClicker,
    ToggleKeyPresser,
    ToggleRecording,
    TogglePlayback,
}

impl fmt::Display for HotkeyAction {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            HotkeyAction::EmergencyStop => "Emergency stop",
            HotkeyAction::ToggleAutoClicker => "Toggle Auto Clicker",
            HotkeyAction::ToggleKeyPresser => "Toggle Key Presser",
            HotkeyAction::ToggleRecording => "Start/stop recording",
            HotkeyAction::TogglePlayback => "Play/stop macro",
        })
    }
}

/// The three configured hotkeys, as text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HotkeySet {
    pub emergency_stop: String,
    pub toggle_auto_clicker: String,
    pub toggle_key_presser: String,
    pub toggle_recording: String,
    pub toggle_playback: String,
}

impl HotkeySet {
    pub fn from_settings(settings: &AppSettings) -> Self {
        Self {
            emergency_stop: settings.emergency_stop_shortcut.clone(),
            toggle_auto_clicker: settings.toggle_auto_clicker_shortcut.clone(),
            toggle_key_presser: settings.toggle_key_presser_shortcut.clone(),
            toggle_recording: settings.toggle_recording_shortcut.clone(),
            toggle_playback: settings.toggle_playback_shortcut.clone(),
        }
    }

    /// Registration order: emergency stop first, so it is the first to get a slot.
    fn entries(&self) -> [(HotkeyAction, &str); 5] {
        [
            (HotkeyAction::EmergencyStop, self.emergency_stop.as_str()),
            (
                HotkeyAction::ToggleAutoClicker,
                self.toggle_auto_clicker.as_str(),
            ),
            (
                HotkeyAction::ToggleKeyPresser,
                self.toggle_key_presser.as_str(),
            ),
            (
                HotkeyAction::ToggleRecording,
                self.toggle_recording.as_str(),
            ),
            (HotkeyAction::TogglePlayback, self.toggle_playback.as_str()),
        ]
    }

    /// Main keys that must not be recorded into a macro: the ones belonging to the
    /// shortcut that stops a recording and the emergency stop. Only the main key is
    /// excluded because the modifier presses around it are indistinguishable from a
    /// user's own Ctrl press; the recorder trims whatever is left held at the end.
    pub fn control_keys(&self) -> Vec<String> {
        [self.toggle_recording.as_str(), self.emergency_stop.as_str()]
            .iter()
            .filter_map(|text| KeyCombo::parse(text).ok())
            .map(|combo| combo.primary_label())
            .collect()
    }
}

/// Checks text and duplicates without touching the OS. Returns the first problem.
pub fn validate(set: &HotkeySet) -> Result<Vec<(HotkeyAction, Shortcut)>, String> {
    let mut parsed: Vec<(HotkeyAction, Shortcut, String)> = Vec::new();
    for (action, text) in set.entries() {
        let shortcut = parse_shortcut(text).map_err(|e| format!("{action}: {e}"))?;
        if let Some((other, _, _)) = parsed.iter().find(|(_, s, _)| *s == shortcut) {
            return Err(format!(
                "{action} uses the same shortcut as {other} ({text})."
            ));
        }
        parsed.push((action, shortcut, text.to_string()));
    }
    Ok(parsed.into_iter().map(|(a, s, _)| (a, s)).collect())
}

/// Parses "Ctrl+Alt+Shift+Pause" style text. Only a small, explicit key list is accepted.
pub fn parse_shortcut(text: &str) -> Result<Shortcut, String> {
    let combo = KeyCombo::parse(text).map_err(|e| e.to_string())?;
    let mut modifiers = Modifiers::empty();
    for m in &combo.modifiers {
        modifiers |= match m {
            crate::keyboard::combo::Modifier::Ctrl => Modifiers::CONTROL,
            crate::keyboard::combo::Modifier::Alt => Modifiers::ALT,
            crate::keyboard::combo::Modifier::Shift => Modifiers::SHIFT,
            crate::keyboard::combo::Modifier::Meta => Modifiers::SUPER,
        };
    }
    let code = code_for(&combo.key)
        .ok_or_else(|| format!("\"{text}\" cannot be used as a global hotkey."))?;
    Ok(Shortcut::new(Some(modifiers), code))
}

fn code_for(key: &crate::keyboard::combo::PrimaryKey) -> Option<Code> {
    use crate::keyboard::combo::PrimaryKey as K;
    Some(match key {
        K::Char(c) => match c.to_ascii_lowercase() {
            'a' => Code::KeyA,
            'b' => Code::KeyB,
            'c' => Code::KeyC,
            'd' => Code::KeyD,
            'e' => Code::KeyE,
            'f' => Code::KeyF,
            'g' => Code::KeyG,
            'h' => Code::KeyH,
            'i' => Code::KeyI,
            'j' => Code::KeyJ,
            'k' => Code::KeyK,
            'l' => Code::KeyL,
            'm' => Code::KeyM,
            'n' => Code::KeyN,
            'o' => Code::KeyO,
            'p' => Code::KeyP,
            'q' => Code::KeyQ,
            'r' => Code::KeyR,
            's' => Code::KeyS,
            't' => Code::KeyT,
            'u' => Code::KeyU,
            'v' => Code::KeyV,
            'w' => Code::KeyW,
            'x' => Code::KeyX,
            'y' => Code::KeyY,
            'z' => Code::KeyZ,
            '0' => Code::Digit0,
            '1' => Code::Digit1,
            '2' => Code::Digit2,
            '3' => Code::Digit3,
            '4' => Code::Digit4,
            '5' => Code::Digit5,
            '6' => Code::Digit6,
            '7' => Code::Digit7,
            '8' => Code::Digit8,
            '9' => Code::Digit9,
            _ => return None,
        },
        K::Space => Code::Space,
        K::Enter => Code::Enter,
        K::Tab => Code::Tab,
        K::Escape => Code::Escape,
        K::Backspace => Code::Backspace,
        K::Delete => Code::Delete,
        K::Insert => Code::Insert,
        K::Home => Code::Home,
        K::End => Code::End,
        K::PageUp => Code::PageUp,
        K::PageDown => Code::PageDown,
        K::Up => Code::ArrowUp,
        K::Down => Code::ArrowDown,
        K::Left => Code::ArrowLeft,
        K::Right => Code::ArrowRight,
        K::Pause => Code::Pause,
        K::F(n) => match n {
            1 => Code::F1,
            2 => Code::F2,
            3 => Code::F3,
            4 => Code::F4,
            5 => Code::F5,
            6 => Code::F6,
            7 => Code::F7,
            8 => Code::F8,
            9 => Code::F9,
            10 => Code::F10,
            11 => Code::F11,
            12 => Code::F12,
            _ => return None,
        },
    })
}

/// Registers the full set. `on_press` receives the action for each key-down.
/// Validation runs first; on any OS failure every shortcut from this call is removed.
pub fn register_all<F>(app: &AppHandle, set: &HotkeySet, on_press: F) -> Result<(), String>
where
    F: Fn(&AppHandle, HotkeyAction) + Send + Sync + Clone + 'static,
{
    let plan = validate(set)?;
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();

    let mut registered: Vec<Shortcut> = Vec::new();
    for (action, shortcut) in plan {
        let callback = on_press.clone();
        let result = manager.on_shortcut(shortcut, move |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                callback(app, action);
            }
        });
        match result {
            Ok(()) => registered.push(shortcut),
            Err(e) => {
                for s in registered {
                    let _ = manager.unregister(s);
                }
                return Err(format!("{action} could not be registered ({e}). Another program may be using this shortcut."));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(e: &str, a: &str, p: &str) -> HotkeySet {
        HotkeySet {
            emergency_stop: e.into(),
            toggle_auto_clicker: a.into(),
            toggle_key_presser: p.into(),
            toggle_recording: "Ctrl+Alt+F3".into(),
            toggle_playback: "Ctrl+Alt+F4".into(),
        }
    }

    #[test]
    fn valid_distinct_set_passes() {
        let plan = validate(&set("Ctrl+Alt+Shift+Pause", "Ctrl+Alt+F1", "Ctrl+Alt+F2")).unwrap();
        assert_eq!(plan.len(), 5);
        // Emergency stop is registered first.
        assert_eq!(plan[0].0, HotkeyAction::EmergencyStop);
    }

    #[test]
    fn duplicate_between_app_hotkeys_is_rejected() {
        let err = validate(&set("Ctrl+F1", "Ctrl+F1", "Ctrl+F2")).unwrap_err();
        assert!(err.contains("same shortcut"), "{err}");
    }

    #[test]
    fn duplicate_with_a_macro_hotkey_is_rejected() {
        let mut s = set("Ctrl+F1", "Ctrl+F2", "Ctrl+F3");
        s.toggle_playback = "Ctrl+F1".into();
        let err = validate(&s).unwrap_err();
        assert!(err.contains("Play/stop macro"), "{err}");
        assert!(err.contains("Emergency stop"), "{err}");
    }

    #[test]
    fn duplicate_ignores_modifier_order_and_case() {
        assert!(validate(&set("Shift+Ctrl+a", "Ctrl+Shift+A", "Ctrl+F2")).is_err());
    }

    #[test]
    fn invalid_text_names_the_action() {
        let err = validate(&set("Ctrl+F1", "Ctrl+", "Ctrl+F2")).unwrap_err();
        assert!(err.starts_with("Toggle Auto Clicker:"), "{err}");
    }

    #[test]
    fn control_keys_are_the_recording_and_stop_keys() {
        let keys = set("Ctrl+Alt+Shift+Pause", "Ctrl+Alt+F1", "Ctrl+Alt+F2").control_keys();
        assert_eq!(keys, vec!["F3".to_string(), "Pause".to_string()]);
    }

    #[test]
    fn unsupported_keys_are_rejected_before_registration() {
        assert!(parse_shortcut("Ctrl+F13").is_err());
        assert!(parse_shortcut("Ctrl+%").is_err());
    }

    #[test]
    fn default_emergency_shortcut_parses() {
        assert!(parse_shortcut("Ctrl+Alt+Shift+Pause").is_ok());
    }

    #[test]
    fn rejects_shortcut_without_key() {
        assert!(parse_shortcut("Ctrl+Shift").is_err());
    }

    #[test]
    fn rejects_two_keys() {
        assert!(parse_shortcut("Ctrl+A+B").is_err());
    }

    #[test]
    fn modifiers_map_to_plugin_flags() {
        let s = parse_shortcut("Ctrl+Alt+Shift+Meta+K").unwrap();
        let expected = Shortcut::new(
            Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT | Modifiers::SUPER),
            Code::KeyK,
        );
        assert_eq!(s, expected);
    }
}
