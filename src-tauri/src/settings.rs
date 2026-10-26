//! Local JSON persistence for user preferences. Nothing is sent anywhere.

use crate::clicker::config::ClickerConfig;
use crate::keyboard::config::PressConfig;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

/// Current on-disk schema version. Version 1 was the Phase 1 layout (no version field).
pub const SCHEMA_VERSION: u32 = 2;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub schema_version: u32,
    pub clicker: ClickerConfig,
    pub key_presser: PressConfig,
    /// Global shortcut that stops all automation, e.g. "Ctrl+Alt+Shift+Pause".
    pub emergency_stop_shortcut: String,
    pub toggle_auto_clicker_shortcut: String,
    pub toggle_key_presser_shortcut: String,
    pub reduced_motion: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            clicker: ClickerConfig::default(),
            key_presser: PressConfig::default(),
            emergency_stop_shortcut: "Ctrl+Alt+Shift+Pause".to_string(),
            toggle_auto_clicker_shortcut: "Ctrl+Alt+F1".to_string(),
            toggle_key_presser_shortcut: "Ctrl+Alt+F2".to_string(),
            reduced_motion: false,
        }
    }
}

/// Brings older files up to the current schema. Version 1 files have no `schemaVersion`
/// and no hotkey or key presser fields; serde's defaults fill those in, so only the
/// version number needs setting.
pub fn migrate(mut settings: AppSettings) -> AppSettings {
    if settings.schema_version < SCHEMA_VERSION {
        settings.schema_version = SCHEMA_VERSION;
    }
    settings
}

/// Loads settings from `path`. Missing or unreadable files yield defaults; a corrupt
/// file is also replaced by defaults rather than blocking startup.
pub fn load(path: &Path) -> AppSettings {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<AppSettings>(&text).ok())
        .map(migrate)
        .unwrap_or_default()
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
    fn corrupt_file_returns_defaults() {
        let path = temp_path("corrupt.json");
        fs::write(&path, "{ not json").unwrap();
        assert_eq!(load(&path), AppSettings::default());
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
}
