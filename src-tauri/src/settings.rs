//! Local JSON persistence for user preferences. Nothing is sent anywhere.

use crate::clicker::config::ClickerConfig;
use crate::keyboard::config::PressConfig;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

/// Current on-disk schema version.
/// 1: Phase 1 layout (no version field).
/// 2: hotkeys and Key Presser defaults.
/// 3: macro recording and playback hotkeys.
/// 4: Start/Stop/Toggle hotkeys for every tool, plus the selected macro and workflow.
pub const SCHEMA_VERSION: u32 = 4;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub schema_version: u32,
    pub clicker: ClickerConfig,
    pub key_presser: PressConfig,
    /// Global shortcut that stops all automation, e.g. "Ctrl+Alt+Shift+Pause".
    pub emergency_stop_shortcut: String,
    /// Optional Start/Stop bindings. An empty string means "not assigned".
    pub start_auto_clicker_shortcut: String,
    pub stop_auto_clicker_shortcut: String,
    pub toggle_auto_clicker_shortcut: String,
    pub start_key_presser_shortcut: String,
    pub stop_key_presser_shortcut: String,
    pub toggle_key_presser_shortcut: String,
    /// Starts and stops a recording session.
    pub toggle_recording_shortcut: String,
    /// Start/Stop/Toggle for the selected saved macro.
    pub start_playback_shortcut: String,
    pub stop_playback_shortcut: String,
    pub toggle_playback_shortcut: String,
    /// Start/Stop/Toggle for the selected saved workflow.
    pub start_workflow_shortcut: String,
    pub stop_workflow_shortcut: String,
    pub toggle_workflow_shortcut: String,
    /// Saved items a macro/workflow hotkey may start. The UI only starts these exact
    /// ids; it never falls back to whatever was opened last.
    pub hotkey_macro_id: Option<String>,
    pub hotkey_workflow_id: Option<String>,
    pub reduced_motion: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            clicker: ClickerConfig::default(),
            key_presser: PressConfig::default(),
            emergency_stop_shortcut: "Ctrl+Alt+Shift+Pause".to_string(),
            // Existing toggles keep their established defaults. New Start and Stop
            // actions are deliberately unassigned: inventing more Ctrl+Alt+Fn defaults
            // would collide with common Windows shortcuts on many machines.
            start_auto_clicker_shortcut: String::new(),
            stop_auto_clicker_shortcut: String::new(),
            toggle_auto_clicker_shortcut: "Ctrl+Alt+F1".to_string(),
            start_key_presser_shortcut: String::new(),
            stop_key_presser_shortcut: String::new(),
            toggle_key_presser_shortcut: "Ctrl+Alt+F2".to_string(),
            toggle_recording_shortcut: "Ctrl+Alt+F3".to_string(),
            start_playback_shortcut: String::new(),
            stop_playback_shortcut: String::new(),
            toggle_playback_shortcut: "Ctrl+Alt+F4".to_string(),
            start_workflow_shortcut: String::new(),
            stop_workflow_shortcut: String::new(),
            toggle_workflow_shortcut: String::new(),
            hotkey_macro_id: None,
            hotkey_workflow_id: None,
            reduced_motion: false,
        }
    }
}

/// Brings older files up to the current schema. Older files have no `schemaVersion`
/// (Phase 1), no macro hotkeys (Phase 2A) or no Start/Stop bindings (Phase 3A); serde's
/// defaults fill in every missing field, so only the version number needs setting. No
/// existing value is overwritten.
pub fn migrate(mut settings: AppSettings) -> AppSettings {
    if settings.schema_version < SCHEMA_VERSION {
        settings.schema_version = SCHEMA_VERSION;
    }
    settings
}

/// Loads settings from `path`. Missing or unreadable files yield defaults; a corrupt
/// file is also replaced by defaults rather than blocking startup. Before defaults are
/// used, the unreadable file is copied to `settings.json.corrupt` so a later save cannot
/// silently destroy the user's previous hotkeys and selections.
pub fn load(path: &Path) -> AppSettings {
    let Ok(text) = fs::read_to_string(path) else {
        return AppSettings::default();
    };
    match serde_json::from_str::<AppSettings>(&text) {
        Ok(settings) => migrate(settings),
        Err(_) => {
            let backup = path.with_extension("json.corrupt");
            let _ = fs::copy(path, backup);
            AppSettings::default()
        }
    }
}

/// Writes settings atomically: a temp file is written then renamed over the target.
pub fn save(path: &Path, settings: &AppSettings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create settings folder: {e}"))?;
    }
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    let tmp: PathBuf = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| format!("Could not write settings: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("Could not save settings: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clicker::config::MouseButton;

    fn temp_path(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("uda-settings-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir.join(name)
    }

    #[test]
    fn missing_file_returns_defaults() {
        let path = temp_path("missing.json");
        let _ = fs::remove_file(&path);
        assert_eq!(load(&path), AppSettings::default());
    }

    #[test]
    fn corrupt_file_returns_defaults_and_keeps_a_recovery_copy() {
        let path = temp_path("corrupt.json");
        let backup = path.with_extension("json.corrupt");
        let _ = fs::remove_file(&backup);
        fs::write(&path, "{ not json").unwrap();
        assert_eq!(load(&path), AppSettings::default());
        assert_eq!(
            fs::read_to_string(&backup).unwrap(),
            "{ not json",
            "the unreadable settings must be preserved for recovery"
        );
        // The original stays in place too; only a later explicit save replaces it.
        assert_eq!(fs::read_to_string(&path).unwrap(), "{ not json");
    }

    #[test]
    fn save_then_load_round_trips() {
        let path = temp_path("roundtrip.json");
        let mut settings = AppSettings::default();
        settings.clicker.button = MouseButton::Middle;
        settings.clicker.interval_ms = 250;
        settings.reduced_motion = true;
        save(&path, &settings).unwrap();
        assert_eq!(load(&path), settings);
    }

    #[test]
    fn partial_file_fills_missing_fields_with_defaults() {
        let path = temp_path("partial.json");
        fs::write(&path, r#"{"reducedMotion": true}"#).unwrap();
        let loaded = load(&path);
        assert!(loaded.reduced_motion);
        assert_eq!(loaded.clicker, ClickerConfig::default());
    }

    /// A Phase 2A file has no macro hotkeys. Loading it must keep everything it does
    /// have and add the new fields with defaults, then report the new version.
    #[test]
    fn migrates_a_phase_2a_file_without_losing_settings() {
        let path = temp_path("phase2a.json");
        fs::write(
            &path,
            r#"{
              "schemaVersion": 2,
              "clicker": {"button":"right","intervalMs":250,"repeatMode":"count",
                "repeatCount":7,"startDelayMs":0,"positionMode":"fixed","x":10,"y":20},
              "keyPresser": {"combo":"Ctrl+S","holdMs":80,"intervalMs":400,
                "startDelayMs":0,"continuous":true,"repeatCount":3},
              "emergencyStopShortcut":"Ctrl+Alt+Shift+Pause",
              "toggleAutoClickerShortcut":"Ctrl+Alt+F1",
              "toggleKeyPresserShortcut":"Ctrl+Alt+F2",
              "reducedMotion": true
            }"#,
        )
        .unwrap();
        let loaded = load(&path);
        assert_eq!(loaded.schema_version, SCHEMA_VERSION);
        assert_eq!(loaded.clicker.interval_ms, 250);
        assert_eq!(loaded.clicker.button, MouseButton::Right);
        assert_eq!(loaded.key_presser.combo, "Ctrl+S");
        assert_eq!(loaded.toggle_key_presser_shortcut, "Ctrl+Alt+F2");
        assert!(loaded.reduced_motion);
        // New fields appear with their defaults.
        assert_eq!(loaded.toggle_recording_shortcut, "Ctrl+Alt+F3");
        assert_eq!(loaded.toggle_playback_shortcut, "Ctrl+Alt+F4");
        // Phase 3A.1 fields appear unassigned.
        assert_eq!(loaded.start_auto_clicker_shortcut, "");
        assert_eq!(loaded.start_workflow_shortcut, "");
        assert_eq!(loaded.hotkey_macro_id, None);
    }

    /// A Phase 3A file has the old toggle hotkeys but none of the Start/Stop
    /// bindings. Loading it must keep every existing value and leave the new
    /// optional bindings unassigned rather than inventing conflicts.
    #[test]
    fn migrates_a_phase_3a_file_without_losing_hotkeys() {
        let path = temp_path("phase3a.json");
        fs::write(
            &path,
            r#"{
              "schemaVersion": 3,
              "emergencyStopShortcut": "Ctrl+Alt+Shift+Pause",
              "toggleAutoClickerShortcut": "Ctrl+Alt+F6",
              "toggleKeyPresserShortcut": "Ctrl+Alt+F7",
              "toggleRecordingShortcut": "Ctrl+Alt+F8",
              "togglePlaybackShortcut": "Ctrl+Alt+F9",
              "reducedMotion": true
            }"#,
        )
        .unwrap();
        let loaded = load(&path);
        assert_eq!(loaded.schema_version, SCHEMA_VERSION);
        assert_eq!(loaded.toggle_auto_clicker_shortcut, "Ctrl+Alt+F6");
        assert_eq!(loaded.toggle_key_presser_shortcut, "Ctrl+Alt+F7");
        assert_eq!(loaded.toggle_recording_shortcut, "Ctrl+Alt+F8");
        assert_eq!(loaded.toggle_playback_shortcut, "Ctrl+Alt+F9");
        assert!(loaded.reduced_motion);
        assert_eq!(loaded.start_playback_shortcut, "");
        assert_eq!(loaded.stop_workflow_shortcut, "");
        assert_eq!(loaded.hotkey_workflow_id, None);
    }

    #[test]
    fn selected_hotkey_items_survive_a_round_trip() {
        let path = temp_path("selection.json");
        let settings = AppSettings {
            hotkey_macro_id: Some("m-1-0".into()),
            hotkey_workflow_id: Some("w-1-0".into()),
            start_workflow_shortcut: "Ctrl+Alt+F10".into(),
            ..AppSettings::default()
        };
        save(&path, &settings).unwrap();
        assert_eq!(load(&path), settings);
    }
}
