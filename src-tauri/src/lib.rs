pub mod clicker;
pub mod input;
pub mod settings;

use clicker::config::ClickerConfig;
use clicker::controller::{ClickerController, ClickerStatus, ControllerError, InputFactory};
use input::enigo_backend::EnigoMouse;
use input::MouseInput;
use settings::AppSettings;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

pub struct AppState {
    pub clicker: ClickerController,
    pub settings: Mutex<AppSettings>,
    pub settings_path: PathBuf,
}

fn default_input_factory() -> InputFactory {
    Box::new(|| {
        EnigoMouse::new()
            .map(|m| Box::new(m) as Box<dyn MouseInput>)
            .map_err(|e| e.to_string())
    })
}

/// Parses a shortcut string such as "Ctrl+Alt+Shift+Pause" into a plugin Shortcut.
/// Only a small, explicit grammar is accepted so arbitrary input cannot register keys.
pub fn parse_shortcut(text: &str) -> Result<Shortcut, String> {
    let mut modifiers = Modifiers::empty();
    let mut key: Option<Code> = None;
    for part in text.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => modifiers |= Modifiers::CONTROL,
            "shift" => modifiers |= Modifiers::SHIFT,
            "alt" => modifiers |= Modifiers::ALT,
            "meta" | "cmd" | "super" | "win" => modifiers |= Modifiers::SUPER,
            other => {
                if key.is_some() {
                    return Err(format!("Shortcut has more than one key: {text}"));
                }
                key = Some(parse_key(other).ok_or_else(|| format!("Unsupported key: {part}"))?);
            }
        }
    }
    let key = key.ok_or_else(|| "Shortcut needs a key, e.g. Ctrl+Alt+Shift+Pause.".to_string())?;
    Ok(Shortcut::new(Some(modifiers), key))
}

fn parse_key(name: &str) -> Option<Code> {
    Some(match name {
        "escape" | "esc" => Code::Escape,
        "f1" => Code::F1,
        "f2" => Code::F2,
        "f3" => Code::F3,
        "f4" => Code::F4,
        "f5" => Code::F5,
        "f6" => Code::F6,
        "f7" => Code::F7,
        "f8" => Code::F8,
        "f9" => Code::F9,
        "f10" => Code::F10,
        "f11" => Code::F11,
        "f12" => Code::F12,
        "space" => Code::Space,
        "pause" => Code::Pause,
        "a" => Code::KeyA,
        "b" => Code::KeyB,
        "c" => Code::KeyC,
        "d" => Code::KeyD,
        "e" => Code::KeyE,
        "f" => Code::KeyF,
        "g" => Code::KeyG,
        "h" => Code::KeyH,
        "i" => Code::KeyI,
        "j" => Code::KeyJ,
        "k" => Code::KeyK,
        "l" => Code::KeyL,
        "m" => Code::KeyM,
        "n" => Code::KeyN,
        "o" => Code::KeyO,
        "p" => Code::KeyP,
        "q" => Code::KeyQ,
        "r" => Code::KeyR,
        "s" => Code::KeyS,
        "t" => Code::KeyT,
        "u" => Code::KeyU,
        "v" => Code::KeyV,
        "w" => Code::KeyW,
        "x" => Code::KeyX,
        "y" => Code::KeyY,
        "z" => Code::KeyZ,
        _ => return None,
    })
}

#[tauri::command]
fn clicker_start(state: State<'_, AppState>, config: ClickerConfig) -> Result<(), String> {
    config.validate().map_err(|e| e.to_string())?;
    state
        .clicker
        .start(config)
        .map_err(|e: ControllerError| e.to_string())
}

#[tauri::command]
fn clicker_stop(state: State<'_, AppState>) {
    state.clicker.stop();
}

#[tauri::command]
fn clicker_status(state: State<'_, AppState>) -> ClickerStatus {
    state.clicker.status()
}

#[tauri::command]
fn settings_get(state: State<'_, AppState>) -> AppSettings {
    state
        .settings
        .lock()
        .expect("settings lock poisoned")
        .clone()
}

#[tauri::command]
fn settings_save(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    // Validate the shortcut and register it before persisting, so a bad value never gets saved.
    let previous = state
        .settings
        .lock()
        .expect("settings lock poisoned")
        .emergency_stop_shortcut
        .clone();
    if settings.emergency_stop_shortcut != previous {
        register_emergency_stop(&app, &settings.emergency_stop_shortcut)?;
    }
    settings::save(&state.settings_path, &settings)?;
    *state.settings.lock().expect("settings lock poisoned") = settings;
    Ok(())
}

/// Registers the emergency-stop shortcut, replacing whatever was registered before.
pub fn register_emergency_stop(app: &AppHandle, text: &str) -> Result<(), String> {
    let shortcut = parse_shortcut(text)?;
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();
    manager
        .on_shortcut(shortcut, |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                app.state::<AppState>().clicker.stop();
            }
        })
        .map_err(|e| format!("Could not register shortcut \"{text}\": {e}"))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
            let settings_path = dir.join("settings.json");
            let loaded = settings::load(&settings_path);
            let shortcut = loaded.emergency_stop_shortcut.clone();
            app.manage(AppState {
                clicker: ClickerController::new(default_input_factory()),
                settings: Mutex::new(loaded),
                settings_path,
            });
            if let Err(message) = register_emergency_stop(app.handle(), &shortcut) {
                // Not fatal: the Stop button still works. Surface the problem via stderr for support.
                eprintln!("emergency stop unavailable: {message}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            clicker_start,
            clicker_stop,
            clicker_status,
            settings_get,
            settings_save
        ])
        .run(tauri::generate_context!())
        .expect("error while running Universal Desktop Automation");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_default_emergency_shortcut() {
        assert!(parse_shortcut("Ctrl+Alt+Shift+Pause").is_ok());
    }

    #[test]
    fn rejects_shortcut_without_key() {
        assert!(parse_shortcut("Ctrl+Shift").is_err());
    }

    #[test]
    fn rejects_unknown_key() {
        assert!(parse_shortcut("Ctrl+Banana").is_err());
    }

    #[test]
    fn rejects_two_keys() {
        assert!(parse_shortcut("Ctrl+A+B").is_err());
    }
}
