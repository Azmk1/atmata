//! Global hotkey registration: emergency stop, Start/Stop/Toggle for each automation
//! and the recording control.
//!
//! Rules:
//! - Every non-empty shortcut is parsed and checked for duplicates among the app's own
//!   hotkeys before anything is registered, so a bad edit never reaches the OS.
//! - Empty text means "not assigned". Only the emergency stop is mandatory.
//! - The emergency stop is registered first and has priority. If it fails the caller
//!   keeps (or restores) the previous emergency stop instead of leaving none.
//! - Changing a shortcut unregisters only the app's previous shortcuts, then registers
//!   the new set. If the new set fails, the caller restores the previous set.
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
    StartAutoClicker,
    StopAutoClicker,
    ToggleAutoClicker,
    StartKeyPresser,
    StopKeyPresser,
    ToggleKeyPresser,
    StartPlayback,
    StopPlayback,
    TogglePlayback,
    ToggleRecording,
    StartWorkflow,
    StopWorkflow,
    ToggleWorkflow,
}

impl fmt::Display for HotkeyAction {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            HotkeyAction::EmergencyStop => "Emergency stop",
            HotkeyAction::StartAutoClicker => "Start Auto Clicker",
            HotkeyAction::StopAutoClicker => "Stop Auto Clicker",
            HotkeyAction::ToggleAutoClicker => "Toggle Auto Clicker",
            HotkeyAction::StartKeyPresser => "Start Key Presser",
            HotkeyAction::StopKeyPresser => "Stop Key Presser",
            HotkeyAction::ToggleKeyPresser => "Toggle Key Presser",
            HotkeyAction::StartPlayback => "Start macro playback",
            HotkeyAction::StopPlayback => "Stop macro playback",
            HotkeyAction::TogglePlayback => "Toggle macro playback",
            HotkeyAction::ToggleRecording => "Start/stop recording",
            HotkeyAction::StartWorkflow => "Start workflow",
            HotkeyAction::StopWorkflow => "Stop workflow",
            HotkeyAction::ToggleWorkflow => "Toggle workflow",
        })
    }
}

/// The configured hotkeys, as text. Empty text means the action is unassigned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HotkeySet {
    pub emergency_stop: String,
    pub start_auto_clicker: String,
    pub stop_auto_clicker: String,
    pub toggle_auto_clicker: String,
    pub start_key_presser: String,
    pub stop_key_presser: String,
    pub toggle_key_presser: String,
    pub toggle_recording: String,
    pub start_playback: String,
    pub stop_playback: String,
    pub toggle_playback: String,
    pub start_workflow: String,
    pub stop_workflow: String,
    pub toggle_workflow: String,
}

impl HotkeySet {
    pub fn from_settings(settings: &AppSettings) -> Self {
        Self {
            emergency_stop: settings.emergency_stop_shortcut.clone(),
            start_auto_clicker: settings.start_auto_clicker_shortcut.clone(),
            stop_auto_clicker: settings.stop_auto_clicker_shortcut.clone(),
            toggle_auto_clicker: settings.toggle_auto_clicker_shortcut.clone(),
            start_key_presser: settings.start_key_presser_shortcut.clone(),
            stop_key_presser: settings.stop_key_presser_shortcut.clone(),
            toggle_key_presser: settings.toggle_key_presser_shortcut.clone(),
            toggle_recording: settings.toggle_recording_shortcut.clone(),
            start_playback: settings.start_playback_shortcut.clone(),
            stop_playback: settings.stop_playback_shortcut.clone(),
            toggle_playback: settings.toggle_playback_shortcut.clone(),
            start_workflow: settings.start_workflow_shortcut.clone(),
            stop_workflow: settings.stop_workflow_shortcut.clone(),
            toggle_workflow: settings.toggle_workflow_shortcut.clone(),
        }
    }

    /// The built-in emergency stop on its own. Used only when the user's configured
    /// emergency shortcut is refused by the OS, so a bad hotkey cannot leave the app
    /// with no global stop at all.
    pub fn built_in_emergency_only() -> Self {
        Self::from_settings(&AppSettings::default()).emergency_only()
    }

    /// A set containing only the emergency stop. Used as the fallback when an optional
    /// binding is refused by the OS: protection matters more than the other shortcuts.
    pub fn emergency_only(&self) -> Self {
        let mut set = Self::from_settings(&AppSettings::default());
        set.emergency_stop = self.emergency_stop.clone();
        set.start_auto_clicker.clear();
        set.stop_auto_clicker.clear();
        set.toggle_auto_clicker.clear();
        set.start_key_presser.clear();
        set.stop_key_presser.clear();
        set.toggle_key_presser.clear();
        set.toggle_recording.clear();
        set.start_playback.clear();
        set.stop_playback.clear();
        set.toggle_playback.clear();
        set.start_workflow.clear();
        set.stop_workflow.clear();
        set.toggle_workflow.clear();
        set
    }

    /// Registration order: emergency stop first, then every Stop, then toggles and the
    /// recording control, then Start actions. Safety actions get OS slots first.
    fn entries(&self) -> Vec<(HotkeyAction, &str)> {
        vec![
            (HotkeyAction::EmergencyStop, self.emergency_stop.as_str()),
            (
                HotkeyAction::StopAutoClicker,
                self.stop_auto_clicker.as_str(),
            ),
            (HotkeyAction::StopKeyPresser, self.stop_key_presser.as_str()),
            (HotkeyAction::StopPlayback, self.stop_playback.as_str()),
            (HotkeyAction::StopWorkflow, self.stop_workflow.as_str()),
            (
                HotkeyAction::ToggleAutoClicker,
                self.toggle_auto_clicker.as_str(),
            ),
            (
                HotkeyAction::ToggleKeyPresser,
                self.toggle_key_presser.as_str(),
            ),
            (HotkeyAction::TogglePlayback, self.toggle_playback.as_str()),
            (HotkeyAction::ToggleWorkflow, self.toggle_workflow.as_str()),
            (
                HotkeyAction::ToggleRecording,
                self.toggle_recording.as_str(),
            ),
            (
                HotkeyAction::StartAutoClicker,
                self.start_auto_clicker.as_str(),
            ),
            (
                HotkeyAction::StartKeyPresser,
                self.start_key_presser.as_str(),
            ),
            (HotkeyAction::StartPlayback, self.start_playback.as_str()),
            (HotkeyAction::StartWorkflow, self.start_workflow.as_str()),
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

/// Checks text and duplicates without touching the OS. Empty optional bindings are
/// skipped; an empty emergency stop is an error. Returns the first problem.
pub fn validate(set: &HotkeySet) -> Result<Vec<(HotkeyAction, Shortcut)>, String> {
    let mut parsed: Vec<(HotkeyAction, Shortcut, String)> = Vec::new();
    for (action, text) in set.entries() {
        if text.trim().is_empty() {
            if action == HotkeyAction::EmergencyStop {
                return Err(
                    "Emergency stop cannot be unassigned. Give it a shortcut such as Ctrl+Alt+Shift+Pause."
                        .to_string(),
                );
            }
            continue;
        }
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

/// Registers the full set. `on_press` receives the action and the physical virtual-key
/// codes of the triggering shortcut, so the caller can wait for those keys to be released
/// before injecting input.
/// Validation runs first; on any OS failure every shortcut from this call is removed.
pub fn register_all<F>(app: &AppHandle, set: &HotkeySet, on_press: F) -> Result<(), String>
where
    F: Fn(&AppHandle, HotkeyAction, &[u16]) + Send + Sync + Clone + 'static,
{
    let plan = validate(set)?;
    let plan: Vec<(HotkeyAction, Shortcut, Vec<u16>)> = plan
        .into_iter()
        .map(|(action, shortcut)| (action, shortcut, trigger_keys(set, action)))
        .collect();
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();

    register_plan_with_keys(
        &plan,
        |action, shortcut, keys| {
            let callback = on_press.clone();
            manager
                .on_shortcut(shortcut, move |app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        callback(app, action, &keys);
                    }
                })
                .map_err(|e| e.to_string())
        },
        |shortcut| {
            let _ = manager.unregister(shortcut);
        },
    )
}

/// The physical keys that can still be down after a shortcut fires. Modifiers include
/// the generic code and both left/right variants: Windows reports either, and the barrier
/// must not pass while one side is still held.
fn trigger_keys(set: &HotkeySet, action: HotkeyAction) -> Vec<u16> {
    let text = set
        .entries()
        .into_iter()
        .find(|(a, _)| *a == action)
        .map(|(_, text)| text)
        .unwrap_or("");
    virtual_keys(text)
}

/// Virtual-key codes for a shortcut's modifiers and main key. Empty or unparsable text
/// yields an empty list, which makes the barrier pass immediately.
fn virtual_keys(text: &str) -> Vec<u16> {
    let Ok(combo) = KeyCombo::parse(text) else {
        return Vec::new();
    };
    let mut keys = Vec::new();
    for modifier in &combo.modifiers {
        let mut codes: Vec<u16> = match modifier {
            crate::keyboard::combo::Modifier::Ctrl => vec![0x11, 0xA2, 0xA3],
            crate::keyboard::combo::Modifier::Alt => vec![0x12, 0xA4, 0xA5],
            crate::keyboard::combo::Modifier::Shift => vec![0x10, 0xA0, 0xA1],
            crate::keyboard::combo::Modifier::Meta => vec![0x5B, 0x5C],
        };
        for code in codes.drain(..) {
            if !keys.contains(&code) {
                keys.push(code);
            }
        }
    }
    if let Some(vk) = primary_virtual_key(&combo.key) {
        if !keys.contains(&vk) {
            keys.push(vk);
        }
    }
    keys
}

fn primary_virtual_key(key: &crate::keyboard::combo::PrimaryKey) -> Option<u16> {
    use crate::keyboard::combo::PrimaryKey as K;
    Some(match key {
        K::Char(c) => match c.to_ascii_uppercase() {
            'A'..='Z' => c.to_ascii_uppercase() as u16,
            '0'..='9' => c.to_ascii_uppercase() as u16,
            _ => return None,
        },
        K::Space => 0x20,
        K::Enter => 0x0D,
        K::Tab => 0x09,
        K::Escape => 0x1B,
        K::Backspace => 0x08,
        K::Delete => 0x2E,
        K::Insert => 0x2D,
        K::Home => 0x24,
        K::End => 0x23,
        K::PageUp => 0x21,
        K::PageDown => 0x22,
        K::Up => 0x26,
        K::Down => 0x28,
        K::Left => 0x25,
        K::Right => 0x27,
        K::Pause => 0x13,
        K::F(n) if (1..=12).contains(n) => 0x70 + (*n as u16 - 1),
        K::F(_) => return None,
    })
}

/// Registers a validated plan in order and undoes this call's registrations on failure.
/// Separated from the plugin so the rollback rules are unit-tested.
#[cfg(test)]
fn register_plan<R, U>(
    plan: &[(HotkeyAction, Shortcut)],
    mut register: R,
    unregister: U,
) -> Result<(), String>
where
    R: FnMut(HotkeyAction, Shortcut) -> Result<(), String>,
    U: FnMut(Shortcut),
{
    let with_keys: Vec<(HotkeyAction, Shortcut, Vec<u16>)> = plan
        .iter()
        .map(|(action, shortcut)| (*action, *shortcut, Vec::new()))
        .collect();
    register_plan_with_keys(
        &with_keys,
        |action, shortcut, _| register(action, shortcut),
        unregister,
    )
}

fn register_plan_with_keys<R, U>(
    plan: &[(HotkeyAction, Shortcut, Vec<u16>)],
    mut register: R,
    mut unregister: U,
) -> Result<(), String>
where
    R: FnMut(HotkeyAction, Shortcut, Vec<u16>) -> Result<(), String>,
    U: FnMut(Shortcut),
{
    let mut registered: Vec<Shortcut> = Vec::new();
    for (action, shortcut, keys) in plan.iter() {
        match register(*action, *shortcut, keys.clone()) {
            Ok(()) => registered.push(*shortcut),
            Err(e) => {
                for s in registered {
                    unregister(s);
                }
                return Err(format!(
                    "{action} could not be registered ({e}). Another program may be using this shortcut."
                ));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Defaults plus explicit overrides; unspecified optional bindings stay empty.
    fn set() -> HotkeySet {
        HotkeySet::from_settings(&AppSettings::default())
    }

    #[test]
    fn default_set_registers_five_bindings_and_skips_unassigned_actions() {
        let plan = validate(&set()).unwrap();
        assert_eq!(plan.len(), 5, "only non-empty defaults should register");
        assert_eq!(plan[0].0, HotkeyAction::EmergencyStop);
        assert!(!plan
            .iter()
            .any(|(action, _)| *action == HotkeyAction::StartAutoClicker));
    }

    #[test]
    fn duplicate_between_app_hotkeys_is_rejected() {
        let mut s = set();
        s.start_auto_clicker = "Ctrl+Alt+F1".into(); // already the clicker toggle
        let err = validate(&s).unwrap_err();
        assert!(err.contains("same shortcut"), "{err}");
        assert!(err.contains("Toggle Auto Clicker"), "{err}");
    }

    #[test]
    fn duplicate_with_a_macro_hotkey_is_rejected() {
        let mut s = set();
        s.toggle_playback = "Ctrl+Alt+F1".into();
        let err = validate(&s).unwrap_err();
        assert!(err.contains("Toggle macro playback"), "{err}");
        assert!(err.contains("Toggle Auto Clicker"), "{err}");
    }

    #[test]
    fn duplicate_ignores_modifier_order_and_case() {
        let mut s = set();
        s.start_workflow = "Shift+Ctrl+A".into();
        s.stop_workflow = "Ctrl+Shift+A".into();
        assert!(validate(&s).is_err());
    }

    #[test]
    fn invalid_text_names_the_action() {
        let mut s = set();
        s.stop_key_presser = "Ctrl+".into();
        let err = validate(&s).unwrap_err();
        assert!(err.starts_with("Stop Key Presser:"), "{err}");
    }

    #[test]
    fn unassigned_optional_actions_are_allowed() {
        let mut s = set();
        s.start_auto_clicker.clear();
        s.stop_auto_clicker.clear();
        s.toggle_workflow.clear();
        s.toggle_recording.clear();
        let plan = validate(&s).unwrap();
        assert!(plan
            .iter()
            .all(|(a, _)| *a != HotkeyAction::ToggleRecording));
    }

    #[test]
    fn emergency_stop_cannot_be_unassigned() {
        let mut s = set();
        s.emergency_stop = "  ".into();
        let err = validate(&s).unwrap_err();
        assert!(err.contains("Emergency stop cannot be unassigned"), "{err}");
    }

    #[test]
    fn stop_actions_are_registered_before_toggles_and_starts() {
        let mut s = set();
        s.start_auto_clicker = "Ctrl+Alt+F5".into();
        s.stop_auto_clicker = "Ctrl+Alt+F6".into();
        s.start_workflow = "Ctrl+Alt+F7".into();
        let plan = validate(&s).unwrap();
        let index = |action: HotkeyAction| plan.iter().position(|(a, _)| *a == action).unwrap();
        assert!(index(HotkeyAction::EmergencyStop) < index(HotkeyAction::StopAutoClicker));
        assert!(index(HotkeyAction::StopAutoClicker) < index(HotkeyAction::ToggleAutoClicker));
        assert!(index(HotkeyAction::ToggleAutoClicker) < index(HotkeyAction::StartAutoClicker));
        assert!(index(HotkeyAction::StartAutoClicker) < index(HotkeyAction::StartWorkflow));
    }

    #[test]
    fn built_in_emergency_fallback_is_the_default_shortcut_alone() {
        let fallback = HotkeySet::built_in_emergency_only();
        assert_eq!(
            fallback.emergency_stop,
            AppSettings::default().emergency_stop_shortcut
        );
        let plan = validate(&fallback).unwrap();
        assert_eq!(plan.len(), 1);
        assert_eq!(plan[0].0, HotkeyAction::EmergencyStop);
    }

    #[test]
    fn emergency_only_keeps_only_the_emergency_stop() {
        let mut s = set();
        s.start_workflow = "Ctrl+Alt+F9".into();
        let only = s.emergency_only();
        let plan = validate(&only).unwrap();
        assert_eq!(plan.len(), 1);
        assert_eq!(plan[0].0, HotkeyAction::EmergencyStop);
    }

    #[test]
    fn register_rolls_back_everything_this_call_registered() {
        let mut s = set();
        s.start_auto_clicker = "Ctrl+Alt+F5".into();
        let plan = validate(&s).unwrap();
        let mut registered = Vec::new();
        let mut undone = Vec::new();
        let mut calls = 0;
        let result = register_plan(
            &plan,
            |_, shortcut| {
                calls += 1;
                if calls == 2 {
                    return Err("already in use".into());
                }
                registered.push(shortcut);
                Ok(())
            },
            |shortcut| undone.push(shortcut),
        );
        assert!(result.is_err());
        let message = result.unwrap_err();
        assert!(message.contains("could not be registered"), "{message}");
        assert_eq!(undone, registered, "only this call's registrations undone");
        assert_eq!(registered.len(), 1);
    }

    #[test]
    fn register_succeeds_for_the_full_plan() {
        let plan = validate(&set()).unwrap();
        let mut count = 0;
        let result = register_plan(
            &plan,
            |_, _| {
                count += 1;
                Ok(())
            },
            |_| panic!("nothing should be undone"),
        );
        assert!(result.is_ok());
        assert_eq!(count, plan.len());
    }

    #[test]
    fn control_keys_are_the_recording_and_stop_keys() {
        let keys = set().control_keys();
        assert_eq!(keys, vec!["F3".to_string(), "Pause".to_string()]);
    }

    #[test]
    fn unsupported_keys_are_rejected_before_registration() {
        assert!(parse_shortcut("Ctrl+F13").is_err());
        assert!(parse_shortcut("Ctrl+%").is_err());
    }

    #[test]
    fn trigger_keys_cover_both_modifier_sides_and_the_main_key() {
        let keys = virtual_keys("Ctrl+Alt+F6");
        assert!(keys.contains(&0x11) && keys.contains(&0xA2) && keys.contains(&0xA3));
        assert!(keys.contains(&0x12) && keys.contains(&0xA4) && keys.contains(&0xA5));
        assert!(keys.contains(&0x75), "F6 should be 0x75: {keys:?}");
        assert_eq!(virtual_keys("Shift+Escape"), vec![0x10, 0xA0, 0xA1, 0x1B]);
        assert!(virtual_keys("Meta+Space").contains(&0x5B));
        assert!(virtual_keys("Ctrl+Pause").contains(&0x13));
        assert!(virtual_keys("").is_empty());
    }

    #[test]
    fn every_default_binding_has_trigger_keys() {
        let set = set();
        for (action, _) in validate(&set).unwrap() {
            // An empty list would silently skip the barrier, so every configured default
            // must map to physical virtual-key codes.
            assert!(
                !trigger_keys(&set, action).is_empty(),
                "{action} has no virtual keys"
            );
        }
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
