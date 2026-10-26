pub mod clicker;
pub mod hotkeys;
pub mod input;
pub mod keyboard;
pub mod settings;

use clicker::config::ClickerConfig;
use clicker::controller::{ClickerController, ClickerStatus, ControllerError, InputFactory};
use hotkeys::{HotkeyAction, HotkeySet};
use input::enigo_backend::EnigoMouse;
use input::lease::InputLease;
use input::MouseInput;
use keyboard::combo::KeyCombo;
use keyboard::controller::{KeyPresserController, KeyboardFactory};
use keyboard::engine::{KeyboardInput, PressPlan};
use keyboard::enigo_backend::EnigoKeyboard;
use settings::AppSettings;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

pub struct AppState {
    pub clicker: ClickerController,
    pub key_presser: KeyPresserController,
    pub settings: Mutex<AppSettings>,
    pub settings_path: PathBuf,
}

fn default_keyboard_factory() -> KeyboardFactory {
    Box::new(|| {
        EnigoKeyboard::new()
            .map(|k| Box::new(k) as Box<dyn KeyboardInput>)
            .map_err(|e| e.to_string())
    })
}

/// Stops every automation. Used by the emergency-stop hotkey and by shutdown.
pub fn stop_all(state: &AppState) {
    state.clicker.stop();
    state.key_presser.stop();
}

fn default_input_factory() -> InputFactory {
    Box::new(|| {
        EnigoMouse::new()
            .map(|m| Box::new(m) as Box<dyn MouseInput>)
            .map_err(|e| e.to_string())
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

/// Wire format for a Key Presser run. Validated again on the Rust side.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyPresserRequest {
    pub combo: String,
    pub hold_ms: u64,
    pub interval_ms: u64,
    pub start_delay_ms: u64,
    pub continuous: bool,
    pub repeat_count: u64,
}

#[tauri::command]
fn key_presser_start(state: State<'_, AppState>, request: KeyPresserRequest) -> Result<(), String> {
    let combo = KeyCombo::parse(&request.combo).map_err(|e| e.to_string())?;
    let plan = PressPlan {
        combo,
        hold_ms: request.hold_ms,
        interval_ms: request.interval_ms,
        start_delay_ms: request.start_delay_ms,
        repeat_count: if request.continuous {
            None
        } else {
            Some(request.repeat_count)
        },
    };
    validate_press_plan(&plan)?;
    state.key_presser.start(plan)
}

#[tauri::command]
fn key_presser_stop(state: State<'_, AppState>) {
    state.key_presser.stop();
}

#[tauri::command]
fn key_presser_status(state: State<'_, AppState>) -> ClickerStatus {
    state.key_presser.status()
}

/// Limits for the Key Presser, mirroring the clicker's safety bounds.
fn validate_press_plan(plan: &PressPlan) -> Result<(), String> {
    if !(10..=3_600_000).contains(&plan.interval_ms) {
        return Err(format!(
            "Key interval must be from 10 to 3600000 ms (got {}).",
            plan.interval_ms
        ));
    }
    if !(0..=3_000).contains(&plan.hold_ms) {
        return Err(format!(
            "Hold duration must be from 0 to 3000 ms (got {}).",
            plan.hold_ms
        ));
    }
    if plan.start_delay_ms > 60_000 {
        return Err(format!(
            "Start delay must be at most 60000 ms (got {}).",
            plan.start_delay_ms
        ));
    }
    if let Some(count) = plan.repeat_count {
        if !(1..=1_000_000).contains(&count) {
            return Err(format!(
                "Repeat count must be from 1 to 1000000 (got {count})."
            ));
        }
    }
    Ok(())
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
    // Register the new hotkeys first. If the OS rejects them, nothing is persisted and
    // the previous set stays in effect (register_all restores nothing on failure, so the
    // previous set is re-registered below).
    let previous = state
        .settings
        .lock()
        .expect("settings lock poisoned")
        .clone();
    let new_set = HotkeySet::from_settings(&settings);
    if new_set != HotkeySet::from_settings(&previous) {
        if let Err(message) = apply_hotkeys(&app, &new_set) {
            let _ = apply_hotkeys(&app, &HotkeySet::from_settings(&previous));
            return Err(message);
        }
    }
    settings::save(&state.settings_path, &settings)?;
    *state.settings.lock().expect("settings lock poisoned") = settings;
    Ok(())
}

/// Registers all three hotkeys. Callbacks only call the controllers.
pub fn apply_hotkeys(app: &AppHandle, set: &HotkeySet) -> Result<(), String> {
    hotkeys::register_all(app, set, |app, action| {
        let state = app.state::<AppState>();
        match action {
            HotkeyAction::EmergencyStop => stop_all(&state),
            HotkeyAction::ToggleAutoClicker => toggle_auto_clicker(&state),
            HotkeyAction::ToggleKeyPresser => toggle_key_presser(&state),
        }
    })
}

/// Starts the Auto Clicker with its saved defaults when idle, or stops it when running.
fn toggle_auto_clicker(state: &AppState) {
    if matches!(
        state.clicker.status(),
        ClickerStatus::Running | ClickerStatus::Stopping
    ) {
        state.clicker.stop();
        return;
    }
    let config = state
        .settings
        .lock()
        .expect("settings lock poisoned")
        .clicker
        .clone();
    // A conflicting or invalid start is reported through status; the hotkey itself stays silent.
    let _ = state.clicker.start(config);
}

/// Starts the Key Presser with its saved defaults when idle, or stops it when running.
fn toggle_key_presser(state: &AppState) {
    if matches!(
        state.key_presser.status(),
        ClickerStatus::Running | ClickerStatus::Stopping
    ) {
        state.key_presser.stop();
        return;
    }
    let config = state
        .settings
        .lock()
        .expect("settings lock poisoned")
        .key_presser
        .clone();
    if let Ok(plan) = config.to_plan() {
        let _ = state.key_presser.start(plan);
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
            let settings_path = dir.join("settings.json");
            let loaded = settings::load(&settings_path);
            let hotkey_set = HotkeySet::from_settings(&loaded);
            let lease = InputLease::new();
            app.manage(AppState {
                clicker: ClickerController::new(default_input_factory(), lease.clone()),
                key_presser: KeyPresserController::new(default_keyboard_factory(), lease),
                settings: Mutex::new(loaded),
                settings_path,
            });
            if let Err(message) = apply_hotkeys(app.handle(), &hotkey_set) {
                // Not fatal: the buttons still work. Surfaced to the user via settings.
                eprintln!("hotkeys unavailable: {message}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            clicker_start,
            clicker_stop,
            clicker_status,
            key_presser_start,
            key_presser_stop,
            key_presser_status,
            settings_get,
            settings_save
        ])
        .build(tauri::generate_context!())
        .expect("error while building Universal Desktop Automation");

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
            // Closing the app must not leave a synthetic button or key held down. Ask both
            // workers to stop and wait (bounded) while each releases what it owns.
            let state = app_handle.state::<AppState>();
            state
                .clicker
                .shutdown(std::time::Duration::from_millis(500));
            state
                .key_presser
                .shutdown(std::time::Duration::from_millis(500));
        }
    });
}
