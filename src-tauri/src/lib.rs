pub mod clicker;
pub mod hotkeys;
pub mod input;
pub mod keyboard;
pub mod macros;
pub mod platform;
pub mod settings;
pub mod shortcuts;
pub mod workflows;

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
use macros::controller::{
    MacroInputFactory, MacroPlaybackStatus, PlaybackController, RecorderController, RecorderState,
    RecorderStatus,
};
use macros::enigo_macro::EnigoMacroInput;
use macros::model::{MacroDocument, MacroSummary};
use macros::playback::{MacroInput, PlaybackPlan};
use macros::recorder::{CaptureFactory, ExcludedKeys, InputCapture};
use macros::store::MacroStore;
use macros::validate;
#[cfg(not(windows))]
use platform::UnsupportedCapture as PlatformCapture;
#[cfg(windows)]
use platform::WindowsCapture as PlatformCapture;
use settings::AppSettings;
use shortcuts::{ShortcutAction, ShortcutTarget};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};
use workflows::controller::WorkflowController;
use workflows::model::{WorkflowDocument, WorkflowSummary};
use workflows::store::WorkflowStore;
use workflows::validate::{WorkflowPlan, WorkflowProblem};

pub struct AppState {
    pub clicker: ClickerController,
    pub key_presser: KeyPresserController,
    pub recorder: RecorderController,
    pub playback: PlaybackController,
    pub macros: MacroStore,
    pub workflow_runner: WorkflowController,
    pub workflows: WorkflowStore,
    /// Macro the playback hotkey plays. Set when the user opens or saves one.
    pub active_macro: Mutex<Option<String>>,
    pub settings: Mutex<AppSettings>,
    pub settings_path: PathBuf,
    /// Why the last hotkey registration failed, if it did. Shown in Settings.
    pub hotkey_error: Mutex<Option<String>>,
}

fn default_keyboard_factory() -> KeyboardFactory {
    Box::new(|| {
        EnigoKeyboard::new()
            .map(|k| Box::new(k) as Box<dyn KeyboardInput>)
            .map_err(|e| e.to_string())
    })
}

/// Stops every automation. Used by the emergency-stop hotkey and by shutdown.
///
/// Recording is stopped too: the emergency stop means "stop everything now", and a
/// recording left running would keep watching input after the user asked it to stop.
/// Whatever was captured up to that point stays available to save.
pub fn stop_all(state: &AppState) {
    state.clicker.stop();
    state.key_presser.stop();
    state.playback.stop();
    state.workflow_runner.stop();
    state.recorder.stop();
}

fn default_capture_factory() -> CaptureFactory {
    Box::new(|| Ok(Box::new(PlatformCapture::new()) as Box<dyn InputCapture>))
}

fn default_macro_factory() -> MacroInputFactory {
    Box::new(|| {
        EnigoMacroInput::new()
            .map(|i| Box::new(i) as Box<dyn MacroInput>)
            .map_err(|e| e.to_string())
    })
}

/// Keys excluded from recordings: the shortcuts that stop one.
fn control_keys(state: &AppState) -> ExcludedKeys {
    let settings = state.settings.lock().expect("settings lock poisoned");
    ExcludedKeys::new(HotkeySet::from_settings(&settings).control_keys())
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

// ------------------------------------------------------------------ macros

#[tauri::command]
fn recorder_start(state: State<'_, AppState>, record_keys: bool) -> Result<(), String> {
    state.recorder.start(record_keys, control_keys(&state))
}

#[tauri::command]
fn recorder_stop(state: State<'_, AppState>) {
    state.recorder.stop();
}

#[tauri::command]
fn recorder_status(state: State<'_, AppState>) -> RecorderStatus {
    state.recorder.status()
}

/// Hands the finished recording to the UI. Nothing is written to disk until it is saved.
#[tauri::command]
fn recorder_take(state: State<'_, AppState>) -> Option<MacroDocument> {
    state.recorder.take()
}

#[tauri::command]
fn recorder_discard(state: State<'_, AppState>) -> Result<(), String> {
    state.recorder.discard()
}

/// A blank draft with a fresh id, so the editor can start from nothing.
#[tauri::command]
fn macro_new(name: String) -> MacroDocument {
    let name = if name.trim().is_empty() {
        "Untitled macro"
    } else {
        name.trim()
    };
    MacroDocument::new(name, macros::store::new_id())
}

#[tauri::command]
fn macro_list(state: State<'_, AppState>) -> Result<Vec<MacroSummary>, String> {
    state.macros.list()
}

#[tauri::command]
fn macro_load(state: State<'_, AppState>, id: String) -> Result<MacroDocument, String> {
    let doc = state.macros.load(&id)?;
    *state
        .active_macro
        .lock()
        .expect("active macro lock poisoned") = Some(doc.id.clone());
    Ok(doc)
}

#[tauri::command]
fn macro_save(state: State<'_, AppState>, document: MacroDocument) -> Result<(), String> {
    state.macros.save(&document)?;
    *state
        .active_macro
        .lock()
        .expect("active macro lock poisoned") = Some(document.id);
    Ok(())
}

#[tauri::command]
fn macro_delete(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.macros.delete(&id)?;
    let mut active = state
        .active_macro
        .lock()
        .expect("active macro lock poisoned");
    if active.as_deref() == Some(id.as_str()) {
        *active = None;
    }
    Ok(())
}

#[tauri::command]
fn macro_duplicate(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<MacroDocument, String> {
    state.macros.duplicate(&id, &name)
}

#[tauri::command]
fn macro_rename(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<MacroDocument, String> {
    state.macros.rename(&id, &name)
}

#[tauri::command]
fn macro_export(state: State<'_, AppState>, id: String) -> Result<String, String> {
    state.macros.export(&id)
}

#[tauri::command]
fn macro_import(state: State<'_, AppState>, json: String) -> Result<MacroDocument, String> {
    state.macros.import(&json)
}

/// Result of a repair: the cleaned document plus a plain description of what changed.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct RepairOutcome {
    document: MacroDocument,
    removed: usize,
    notes: Vec<String>,
}

/// Removes only impossible events (stray releases, duplicate or unreleased presses).
/// It never adds an event, so the user's intent is preserved.
#[tauri::command]
fn macro_repair(document: MacroDocument) -> RepairOutcome {
    let report = validate::repair(&document.events);
    let mut document = document;
    document.events = report.events;
    RepairOutcome {
        document,
        removed: report.removed,
        notes: report.notes,
    }
}

#[tauri::command]
fn macro_play(
    state: State<'_, AppState>,
    document: MacroDocument,
    repeat_count: u32,
    speed: f64,
    start_delay_ms: u64,
) -> Result<(), String> {
    // Never replay a macro that is not valid: an unbalanced sequence could leave a key
    // or button held when playback stops.
    validate::validate(&document)?;
    let plan = PlaybackPlan::build(&document.events, repeat_count, speed, start_delay_ms)?;
    *state
        .active_macro
        .lock()
        .expect("active macro lock poisoned") = Some(document.id);
    state.playback.start(plan)
}

#[tauri::command]
fn macro_pause(state: State<'_, AppState>) -> bool {
    state.playback.pause()
}

#[tauri::command]
fn macro_resume(state: State<'_, AppState>) -> bool {
    state.playback.resume()
}

#[tauri::command]
fn macro_stop_playback(state: State<'_, AppState>) {
    state.playback.stop();
}

#[tauri::command]
fn macro_playback_status(state: State<'_, AppState>) -> MacroPlaybackStatus {
    state.playback.status()
}

// --------------------------------------------------------------- workflows

#[tauri::command]
fn workflow_new(name: String) -> WorkflowDocument {
    let name = if name.trim().is_empty() {
        "Untitled workflow"
    } else {
        name.trim()
    };
    WorkflowDocument::new(name, workflows::store::new_id())
}

#[tauri::command]
fn workflow_list(state: State<'_, AppState>) -> Result<Vec<WorkflowSummary>, String> {
    state.workflows.list()
}

#[tauri::command]
fn workflow_load(state: State<'_, AppState>, id: String) -> Result<WorkflowDocument, String> {
    state.workflows.load(&id)
}

/// Saves structure and node configuration. A reference to a missing macro is
/// allowed here so an incomplete workflow can be kept, but it can never run.
#[tauri::command]
fn workflow_save(state: State<'_, AppState>, document: WorkflowDocument) -> Result<(), String> {
    state.workflows.save(&document)
}

#[tauri::command]
fn workflow_delete(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.workflows.delete(&id)
}

#[tauri::command]
fn workflow_duplicate(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<WorkflowDocument, String> {
    state.workflows.duplicate(&id, &name)
}

#[tauri::command]
fn workflow_rename(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<WorkflowDocument, String> {
    state.workflows.rename(&id, &name)
}

#[tauri::command]
fn workflow_export(state: State<'_, AppState>, id: String) -> Result<String, String> {
    state.workflows.export(&id)
}

#[tauri::command]
fn workflow_import(state: State<'_, AppState>, json: String) -> Result<WorkflowDocument, String> {
    state.workflows.import(&json)
}

/// Builds the runnable plan. Every structural and configuration check happens here,
/// including resolving each Run Macro node.
fn plan_for(
    state: &AppState,
    document: &WorkflowDocument,
) -> Result<WorkflowPlan, WorkflowProblem> {
    workflows::validate::build_plan(document, &state.macros)
}

#[tauri::command]
fn workflow_validate(
    state: State<'_, AppState>,
    document: WorkflowDocument,
) -> Result<(), WorkflowProblem> {
    plan_for(&state, &document).map(|_| ())
}

#[tauri::command]
fn workflow_run(
    state: State<'_, AppState>,
    document: WorkflowDocument,
) -> Result<(), WorkflowProblem> {
    let plan = plan_for(&state, &document)?;
    state
        .workflow_runner
        .start(plan, document.id, document.name)
        .map_err(|e| WorkflowProblem::new(e.to_string()))
}

#[tauri::command]
fn workflow_stop(state: State<'_, AppState>) {
    state.workflow_runner.stop();
}

#[tauri::command]
fn workflow_pause(state: State<'_, AppState>) -> bool {
    state.workflow_runner.set_paused(true)
}

#[tauri::command]
fn workflow_resume(state: State<'_, AppState>) -> bool {
    state.workflow_runner.set_paused(false)
}

#[tauri::command]
fn workflow_status(state: State<'_, AppState>) -> workflows::controller::WorkflowStatus {
    state.workflow_runner.status()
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
    // Validate the whole new set (duplicates, invalid text, empty emergency stop)
    // before touching the OS or the file, so a bad edit never persists.
    let previous = state
        .settings
        .lock()
        .expect("settings lock poisoned")
        .clone();
    let new_set = HotkeySet::from_settings(&settings);
    hotkeys::validate(&new_set)?;
    // A selected macro or workflow must still exist. Selecting a deleted item is
    // rejected instead of silently pointing at something else.
    if let Some(id) = settings
        .hotkey_macro_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty())
    {
        state.macros.load(id).map_err(|e| {
            format!("That macro can no longer be selected ({e}). Choose a saved macro.")
        })?;
    }
    if let Some(id) = settings
        .hotkey_workflow_id
        .as_deref()
        .map(str::trim)
        .filter(|id| !id.is_empty())
    {
        state.workflows.load(id).map_err(|e| {
            format!("That workflow can no longer be selected ({e}). Choose a saved workflow.")
        })?;
    }
    // Register the new shortcuts first. If the OS rejects them, nothing is persisted and
    // the previous set is re-registered, so a working configuration is never erased.
    if new_set != HotkeySet::from_settings(&previous) {
        if let Err(message) = apply_hotkeys(&app, &new_set) {
            // Restore the working set. If it no longer registers either (for example
            // another program took one of its keys meanwhile), keep at least the
            // emergency stop instead of leaving no global stop at all.
            let previous_set = HotkeySet::from_settings(&previous);
            if apply_hotkeys(&app, &previous_set).is_err() {
                let _ = apply_hotkeys(&app, &previous_set.emergency_only());
            }
            *state
                .hotkey_error
                .lock()
                .expect("hotkey error lock poisoned") = Some(message.clone());
            return Err(message);
        }
    }
    settings::save(&state.settings_path, &settings)?;
    *state.settings.lock().expect("settings lock poisoned") = settings;
    *state
        .hotkey_error
        .lock()
        .expect("hotkey error lock poisoned") = None;
    Ok(())
}

/// Why the last hotkey registration failed, or None. Shown in Settings so a startup
/// refusal by the OS is visible rather than only in the log.
#[tauri::command]
fn hotkey_status(state: State<'_, AppState>) -> Option<String> {
    state
        .hotkey_error
        .lock()
        .expect("hotkey error lock poisoned")
        .clone()
}

/// Registers every configured hotkey. Callbacks only send a request to the controllers;
/// they never click the app's own buttons and never run work on the callback thread.
pub fn apply_hotkeys(app: &AppHandle, set: &HotkeySet) -> Result<(), String> {
    hotkeys::register_all(app, set, |app, action| {
        let state = app.state::<AppState>();
        hotkey_pressed(&state, action);
    })
}

/// Dispatch for one global hotkey. Start/Stop/Toggle semantics live in `shortcuts`.
fn hotkey_pressed(state: &AppState, action: HotkeyAction) {
    match action {
        HotkeyAction::EmergencyStop => stop_all(state),
        HotkeyAction::StartAutoClicker => {
            run_shortcut(state, &ClickerShortcut(state), ShortcutAction::Start)
        }
        HotkeyAction::StopAutoClicker => {
            run_shortcut(state, &ClickerShortcut(state), ShortcutAction::Stop)
        }
        HotkeyAction::ToggleAutoClicker => {
            run_shortcut(state, &ClickerShortcut(state), ShortcutAction::Toggle)
        }
        HotkeyAction::StartKeyPresser => {
            run_shortcut(state, &KeyPresserShortcut(state), ShortcutAction::Start)
        }
        HotkeyAction::StopKeyPresser => {
            run_shortcut(state, &KeyPresserShortcut(state), ShortcutAction::Stop)
        }
        HotkeyAction::ToggleKeyPresser => {
            run_shortcut(state, &KeyPresserShortcut(state), ShortcutAction::Toggle)
        }
        HotkeyAction::StartPlayback => {
            run_shortcut(state, &PlaybackShortcut(state), ShortcutAction::Start)
        }
        HotkeyAction::StopPlayback => {
            run_shortcut(state, &PlaybackShortcut(state), ShortcutAction::Stop)
        }
        HotkeyAction::TogglePlayback => {
            run_shortcut(state, &PlaybackShortcut(state), ShortcutAction::Toggle)
        }
        HotkeyAction::StartWorkflow => {
            run_shortcut(state, &WorkflowShortcut(state), ShortcutAction::Start)
        }
        HotkeyAction::StopWorkflow => {
            run_shortcut(state, &WorkflowShortcut(state), ShortcutAction::Stop)
        }
        HotkeyAction::ToggleWorkflow => {
            run_shortcut(state, &WorkflowShortcut(state), ShortcutAction::Toggle)
        }
        HotkeyAction::ToggleRecording => toggle_recording(state),
    }
}

/// Runs one shortcut and keeps its error for Settings. A refused start (missing
/// selection, invalid config, another tool owning input) therefore never fails silently.
fn run_shortcut<T: ShortcutTarget + ?Sized>(state: &AppState, target: &T, action: ShortcutAction) {
    // Do the work before taking the error lock: starting a workflow can load and
    // validate files, and Settings must never wait on that to read the status.
    let result = shortcuts::apply(target, action);
    let mut error = state
        .hotkey_error
        .lock()
        .expect("hotkey error lock poisoned");
    match result {
        Some(Err(message)) => *error = Some(message),
        // A later successful action clears an older refusal, so Settings never shows a
        // stale problem after the user has fixed it.
        _ => *error = None,
    }
}

/// The four controllers, seen through the same Start/Stop/Toggle rules.
struct ClickerShortcut<'a>(&'a AppState);
struct KeyPresserShortcut<'a>(&'a AppState);
struct PlaybackShortcut<'a>(&'a AppState);
struct WorkflowShortcut<'a>(&'a AppState);

impl ShortcutTarget for ClickerShortcut<'_> {
    fn is_active(&self) -> bool {
        matches!(
            self.0.clicker.status(),
            ClickerStatus::Running | ClickerStatus::Stopping
        )
    }
    fn start(&self) -> Result<(), String> {
        let config = self
            .0
            .settings
            .lock()
            .expect("settings lock poisoned")
            .clicker
            .clone();
        self.0.clicker.start(config).map_err(|e| e.to_string())
    }
    fn stop(&self) {
        self.0.clicker.stop();
    }
}

impl ShortcutTarget for KeyPresserShortcut<'_> {
    fn is_active(&self) -> bool {
        matches!(
            self.0.key_presser.status(),
            ClickerStatus::Running | ClickerStatus::Stopping
        )
    }
    fn start(&self) -> Result<(), String> {
        let config = self
            .0
            .settings
            .lock()
            .expect("settings lock poisoned")
            .key_presser
            .clone();
        let plan = config.to_plan()?;
        validate_press_plan(&plan)?;
        self.0.key_presser.start(plan)
    }
    fn stop(&self) {
        self.0.key_presser.stop();
    }
}

impl ShortcutTarget for PlaybackShortcut<'_> {
    fn is_active(&self) -> bool {
        self.0.playback.status().state.is_active()
    }
    /// Plays exactly the macro selected in Settings, with 1 repeat, 1× speed and no
    /// start delay. A missing or invalid selection is an error, never a fallback.
    fn start(&self) -> Result<(), String> {
        let selected = self
            .0
            .settings
            .lock()
            .expect("settings lock poisoned")
            .hotkey_macro_id
            .clone();
        let doc = shortcuts::load_selected_macro(&self.0.macros, selected.as_deref())?;
        validate::validate(&doc)?;
        let plan = PlaybackPlan::build(&doc.events, 1, 1.0, 0)?;
        self.0.playback.start(plan)
    }
    fn stop(&self) {
        self.0.playback.stop();
    }
}

impl ShortcutTarget for WorkflowShortcut<'_> {
    fn is_active(&self) -> bool {
        self.0.workflow_runner.status().state.is_active()
    }
    /// Runs exactly the workflow selected in Settings. The plan is validated before the
    /// controller takes the lease, so invalid graphs inject no input.
    fn start(&self) -> Result<(), String> {
        let selected = self
            .0
            .settings
            .lock()
            .expect("settings lock poisoned")
            .hotkey_workflow_id
            .clone();
        let doc = shortcuts::load_selected_workflow(&self.0.workflows, selected.as_deref())?;
        let plan = plan_for(self.0, &doc).map_err(|p| p.message)?;
        self.0
            .workflow_runner
            .start(plan, doc.id, doc.name)
            .map_err(|e| e.to_string())
    }
    fn stop(&self) {
        self.0.workflow_runner.stop();
    }
}

/// Starts a recording with keys included, or stops the one in progress.
/// A refused start (unsaved recording, another automation running) is reported in the
/// recorder status, which the page and Dashboard already poll.
fn toggle_recording(state: &AppState) {
    match state.recorder.status().state {
        RecorderState::Preparing | RecorderState::Recording | RecorderState::Stopping => {
            state.recorder.stop()
        }
        _ => {
            let _ = state.recorder.start(true, control_keys(state));
        }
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
                key_presser: KeyPresserController::new(default_keyboard_factory(), lease.clone()),
                recorder: RecorderController::new(default_capture_factory(), lease.clone()),
                playback: PlaybackController::new(default_macro_factory(), lease.clone()),
                macros: MacroStore::new(dir.join("macros")),
                workflow_runner: WorkflowController::new(default_macro_factory(), lease),
                workflows: WorkflowStore::new(dir.join("workflows")),
                active_macro: Mutex::new(None),
                settings: Mutex::new(loaded),
                settings_path,
                hotkey_error: Mutex::new(None),
            });
            if let Err(message) = apply_hotkeys(app.handle(), &hotkey_set) {
                // Optional bindings may collide with another program. Keep the emergency
                // stop registered on its own rather than losing all protection, and make
                // the failure visible in Settings.
                let fallback = hotkey_set.emergency_only();
                let final_message = match apply_hotkeys(app.handle(), &fallback) {
                    Ok(()) => format!("{message} Only the emergency stop is registered."),
                    Err(e) => {
                        format!("{message} The emergency stop could not be registered either: {e}")
                    }
                };
                eprintln!("hotkeys unavailable: {final_message}");
                *app.state::<AppState>()
                    .hotkey_error
                    .lock()
                    .expect("hotkey error lock poisoned") = Some(final_message);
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
            recorder_start,
            recorder_stop,
            recorder_status,
            recorder_take,
            recorder_discard,
            macro_new,
            macro_list,
            macro_load,
            macro_save,
            macro_delete,
            macro_duplicate,
            macro_rename,
            macro_export,
            macro_import,
            macro_repair,
            macro_play,
            macro_pause,
            macro_resume,
            macro_stop_playback,
            macro_playback_status,
            workflow_new,
            workflow_list,
            workflow_load,
            workflow_save,
            workflow_delete,
            workflow_duplicate,
            workflow_rename,
            workflow_export,
            workflow_import,
            workflow_validate,
            workflow_run,
            workflow_stop,
            workflow_pause,
            workflow_resume,
            workflow_status,
            settings_get,
            settings_save,
            hotkey_status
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
            // A workflow run holds keys and buttons and may be inside a macro node.
            state
                .workflow_runner
                .shutdown(std::time::Duration::from_millis(500));
            // Playback holds keys and buttons, and the recorder owns an OS input hook:
            // both have to finish before the process disappears.
            state
                .playback
                .shutdown(std::time::Duration::from_millis(500));
            state
                .recorder
                .shutdown(std::time::Duration::from_millis(500));
        }
    });
}
