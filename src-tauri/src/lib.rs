pub mod clicker;
pub mod hotkeys;
pub mod input;
pub mod keyboard;
pub mod macros;
pub mod platform;
pub mod settings;
pub mod shortcuts;
pub mod workflows;

#[cfg(test)]
mod acceptance;

use clicker::config::ClickerConfig;
use clicker::controller::{ClickerController, ClickerStatus, ControllerError, InputFactory};
use hotkeys::{HotkeyAction, HotkeySet};
use input::coordinates::CoordinateMode;
use input::enigo_backend::EnigoMouse;
use input::lease::InputLease;
use input::safety::{InputSafety, SafetyStatus, WindowTarget};
use keyboard::combo::KeyCombo;
use keyboard::controller::{KeyPresserController, KeyboardFactory};
use keyboard::engine::PressPlan;
use keyboard::enigo_backend::EnigoKeyboard;
use macros::controller::{
    MacroInputFactory, MacroPlaybackStatus, PlaybackController, RecorderController, RecorderState,
    RecorderStatus,
};
use macros::enigo_macro::EnigoMacroInput;
use macros::model::{MacroDocument, MacroSummary};
use macros::playback::PlaybackPlan;
use macros::recorder::{CaptureFactory, ExcludedKeys, InputCapture};
use macros::store::MacroStore;
use macros::validate;
#[cfg(not(windows))]
use platform::UnsupportedCapture as PlatformCapture;
#[cfg(windows)]
use platform::WindowsCapture as PlatformCapture;
use settings::AppSettings;
use shortcuts::ShortcutTarget;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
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
    /// Shared foreground-input owner. Exposed read-only for diagnostics.
    pub input_lease: InputLease,
    /// Directory the stores were opened against. Used by test diagnostics only.
    pub data_dir: PathBuf,
    /// Process start time in Unix milliseconds, so a reused PID is detectable.
    pub started_at_ms: u64,
    /// Macro the playback hotkey plays. Set when the user opens or saves one.
    pub active_macro: Mutex<Option<String>>,
    pub settings: Mutex<AppSettings>,
    pub settings_path: PathBuf,
    /// Why the last hotkey registration failed, if it did. Shown in Settings.
    pub hotkey_error: Mutex<Option<String>>,
    /// Shared shortcut-release barrier and target-window policy.
    pub safety: InputSafety,
    /// Starts waiting at the shortcut barrier. Stop/Toggle cancel an entry; the barrier
    /// thread only starts a controller after removing its own entry, holding this lock,
    /// so a Stop can never race a start into "started after stopped".
    pending_starts: Mutex<Vec<PendingStart>>,
    next_pending: AtomicU64,
    shutting_down: AtomicBool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HotkeyTool {
    Clicker,
    KeyPresser,
    Playback,
    Workflow,
}

impl HotkeyTool {
    fn label(self) -> &'static str {
        match self {
            HotkeyTool::Clicker => "the Auto Clicker",
            HotkeyTool::KeyPresser => "the Key Presser",
            HotkeyTool::Playback => "macro playback",
            HotkeyTool::Workflow => "the Workflow Runner",
        }
    }
}

struct PendingStart {
    id: u64,
    tool: HotkeyTool,
    cancel: Arc<AtomicBool>,
}

/// How long a global-shortcut start waits for its physical keys to come up. Long enough
/// for a normal human release, short enough to abort visibly instead of hanging.
const SHORTCUT_RELEASE_TIMEOUT: Duration = Duration::from_millis(1_200);

/// Claims the single-instance mutex for this Windows session. Two copies would each own
/// an independent input lease and fight over the same global shortcuts, so a second
/// launch brings the existing window forward and exits. Fails open if the mutex itself is
/// unavailable: a broken Windows object must not stop the app from starting.
#[cfg(windows)]
fn claim_single_instance() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::CreateMutexW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    let name: Vec<u16> = "dev.uda.desktop.single-instance\0".encode_utf16().collect();
    let title: Vec<u16> = "Universal Desktop Automation\0".encode_utf16().collect();

    unsafe {
        let handle = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
        if handle.is_null() {
            return true;
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            CloseHandle(handle);
            // Bring the existing copy forward instead of leaving a second process
            // waiting on a dialog. The OS may refuse focus, which is harmless: this
            // launch still exits without building an app or touching input.
            let existing = FindWindowW(std::ptr::null(), title.as_ptr());
            if !existing.is_null() {
                ShowWindow(existing, SW_RESTORE);
                SetForegroundWindow(existing);
            }
            return false;
        }
        // The handle is intentionally never closed: it stays open for the process
        // lifetime, and the OS releases the mutex when the process exits.
        let _ = handle;
        true
    }
}

#[cfg(not(windows))]
fn claim_single_instance() -> bool {
    true
}

fn default_keyboard_factory(safety: InputSafety) -> KeyboardFactory {
    Box::new(move || {
        EnigoKeyboard::new()
            .map(|k| safety.guard_keyboard(Box::new(k)))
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

fn default_macro_factory(safety: InputSafety) -> MacroInputFactory {
    Box::new(move || {
        EnigoMacroInput::new()
            .map(|i| safety.guard_macro(Box::new(i)))
            .map_err(|e| e.to_string())
    })
}

/// Keys excluded from recordings: the shortcuts that stop one.
fn control_keys(state: &AppState) -> ExcludedKeys {
    let settings = state.settings.lock().expect("settings lock poisoned");
    ExcludedKeys::new(HotkeySet::from_settings(&settings).control_keys())
}

fn default_input_factory(safety: InputSafety) -> InputFactory {
    Box::new(move || {
        EnigoMouse::new()
            .map(|m| safety.guard_mouse(Box::new(m)))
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
    cancel_pending(&state, HotkeyTool::Clicker);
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
    cancel_pending(&state, HotkeyTool::KeyPresser);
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
fn recorder_start(
    state: State<'_, AppState>,
    record_keys: bool,
    coordinate_mode: Option<CoordinateMode>,
) -> Result<(), String> {
    let coordinate_mode = coordinate_mode.unwrap_or_default();
    state.recorder.start_with_mode(
        record_keys,
        control_keys(&state),
        coordinate_mode,
        state.safety.clone(),
    )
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
    cancel_pending(&state, HotkeyTool::Playback);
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

/// The authoritative issue shown in the Workflow Issues panel. It calls the same
/// plan builder as Run, so the panel can never approve something Run rejects.
#[tauri::command]
fn workflow_check(
    state: State<'_, AppState>,
    document: WorkflowDocument,
) -> Option<workflows::validate::WorkflowIssue> {
    workflows::validate::check(&document, &state.macros)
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

/// Dry run: validates exactly like Run, then executes the same plan without a
/// device, OS input, macro playback, input lease or target-lock preflight.
#[tauri::command]
fn workflow_simulate(
    state: State<'_, AppState>,
    document: WorkflowDocument,
) -> Result<(), WorkflowProblem> {
    let plan = plan_for(&state, &document)?;
    state
        .workflow_runner
        .start_simulation(plan, document.id, document.name)
        .map_err(|e| WorkflowProblem::new(e.to_string()))
}

#[tauri::command]
fn workflow_stop(state: State<'_, AppState>) {
    cancel_pending(&state, HotkeyTool::Workflow);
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

/// Read-only process identity for the development MCP. `dataRoot` is deliberately
/// present only in debug builds: a release build has no alternate data root.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: &'static str,
    pid: u32,
    debug: bool,
    data_root: Option<String>,
    started_at_ms: u64,
}

#[tauri::command]
fn app_info(state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        pid: std::process::id(),
        debug: cfg!(debug_assertions),
        data_root: if cfg!(debug_assertions) {
            Some(state.data_dir.to_string_lossy().into_owned())
        } else {
            None
        },
        started_at_ms: state.started_at_ms,
    }
}

/// Read-only view of the single shared input lease. Nothing here can take or release it.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct InputLeaseStatus {
    owner: Option<input::lease::Owner>,
}

#[tauri::command]
fn input_lease_status(state: State<'_, AppState>) -> InputLeaseStatus {
    InputLeaseStatus {
        owner: state.input_lease.current(),
    }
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
            // another program took one of its keys meanwhile), keep at least a global
            // emergency stop, falling back to the built-in one rather than leaving none.
            let previous_set = HotkeySet::from_settings(&previous);
            let mut message = message;
            if let Some(restore) = apply_hotkeys_preserving_emergency(&app, &previous_set) {
                message =
                    format!("{message} The previous shortcuts could not be restored. {restore}");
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

#[tauri::command]
fn input_safety_list(state: State<'_, AppState>) -> Vec<WindowTarget> {
    state.safety.list_windows()
}

#[tauri::command]
fn input_safety_status(state: State<'_, AppState>) -> SafetyStatus {
    state.safety.status()
}

/// Locks automation to one existing top-level window for this session. The identity is
/// captured now; it is never persisted and never silently replaced.
#[tauri::command]
fn input_safety_lock(state: State<'_, AppState>, hwnd: i64) -> Result<SafetyStatus, String> {
    state.safety.lock_to(hwnd)?;
    Ok(state.safety.status())
}

#[tauri::command]
fn input_safety_unlock(state: State<'_, AppState>) -> SafetyStatus {
    state.safety.unlock();
    state.safety.status()
}

/// Registers every configured hotkey. Callbacks only send a request to the controllers;
/// they never click the app's own buttons and never run work on the callback thread.
pub fn apply_hotkeys(app: &AppHandle, set: &HotkeySet) -> Result<(), String> {
    hotkeys::register_all(app, set, |app, action, keys| {
        let state = app.state::<AppState>();
        hotkey_pressed(app, &state, action, keys);
    })
}

/// Applies `set`. If the OS refuses any part of it, keeps a global emergency stop
/// registered: first the configured shortcut alone, then the built-in default. Returns
/// the failure to show when the full set was not registered.
fn apply_hotkeys_preserving_emergency(app: &AppHandle, set: &HotkeySet) -> Option<String> {
    let failure = match apply_hotkeys(app, set) {
        Ok(()) => return None,
        Err(message) => message,
    };
    let emergency = set.emergency_only();
    let emergency_failure = match apply_hotkeys(app, &emergency) {
        Ok(()) => return Some(format!("{failure} Only the emergency stop is registered.")),
        Err(message) => message,
    };
    let fallback = HotkeySet::built_in_emergency_only();
    if fallback.emergency_stop == emergency.emergency_stop {
        return Some(format!(
            "{failure} The emergency stop could not be registered either: {emergency_failure}"
        ));
    }
    match apply_hotkeys(app, &fallback) {
        Ok(()) => Some(format!(
            "{failure} The configured emergency stop could not be registered either ({emergency_failure}); the default {} is registered instead.",
            fallback.emergency_stop
        )),
        Err(fallback_failure) => Some(format!(
            "{failure} The emergency stop could not be registered either ({emergency_failure}); the default {} could not be registered either ({fallback_failure}).",
            fallback.emergency_stop
        )),
    }
}

fn set_hotkey_error(state: &AppState, message: Option<String>) {
    *state
        .hotkey_error
        .lock()
        .expect("hotkey error lock poisoned") = message;
}

fn target_for<'a>(state: &'a AppState, tool: HotkeyTool) -> Box<dyn ShortcutTarget + 'a> {
    match tool {
        HotkeyTool::Clicker => Box::new(ClickerShortcut(state)),
        HotkeyTool::KeyPresser => Box::new(KeyPresserShortcut(state)),
        HotkeyTool::Playback => Box::new(PlaybackShortcut(state)),
        HotkeyTool::Workflow => Box::new(WorkflowShortcut(state)),
    }
}

fn pending_for(state: &AppState, tool: HotkeyTool) -> bool {
    state
        .pending_starts
        .lock()
        .expect("pending lock poisoned")
        .iter()
        .any(|pending| pending.tool == tool)
}

/// Marks every pending start for one tool cancelled. The entry stays until its barrier
/// thread removes it, so a quick Start/Stop/Start sequence cannot overlap two starts.
fn cancel_pending(state: &AppState, tool: HotkeyTool) -> bool {
    let pending = state.pending_starts.lock().expect("pending lock poisoned");
    let mut found = false;
    for entry in pending.iter() {
        if entry.tool == tool {
            entry.cancel.store(true, Ordering::Relaxed);
            found = true;
        }
    }
    found
}

fn cancel_all_pending(state: &AppState) {
    for entry in state
        .pending_starts
        .lock()
        .expect("pending lock poisoned")
        .iter()
    {
        entry.cancel.store(true, Ordering::Relaxed);
    }
}

fn remove_pending(state: &AppState, id: u64) {
    state
        .pending_starts
        .lock()
        .expect("pending lock poisoned")
        .retain(|entry| entry.id != id);
}

/// Queues a hotkey start behind the shortcut-release barrier. The callback returns at
/// once; a short-lived helper thread waits, then starts the controller only if Stop or
/// Emergency Stop has not cancelled it. No input exists before the barrier passes.
fn request_hotkey_start(app: &AppHandle, state: &AppState, tool: HotkeyTool, keys: &[u16]) {
    if state.shutting_down.load(Ordering::Relaxed) {
        return;
    }
    if target_for(state, tool).is_active() || pending_for(state, tool) {
        // Start never restarts an active run and repeated presses never duplicate one.
        return;
    }

    let id = state.next_pending.fetch_add(1, Ordering::Relaxed);
    let cancel = Arc::new(AtomicBool::new(false));
    state
        .pending_starts
        .lock()
        .expect("pending lock poisoned")
        .push(PendingStart {
            id,
            tool,
            cancel: Arc::clone(&cancel),
        });

    let app = app.clone();
    let keys = keys.to_vec();
    let spawn = std::thread::Builder::new()
        .name("hotkey-barrier".into())
        .spawn(move || {
            let state = app.state::<AppState>();
            let outcome = state.safety.wait_for_keys_released(
                &keys,
                SHORTCUT_RELEASE_TIMEOUT,
                &cancel,
            );
            match outcome {
                crate::input::safety::BarrierOutcome::Cancelled => {
                    // Stop, Emergency Stop or shutdown cancelled this start. Remove the
                    // entry, otherwise it would block every later start for this tool.
                    remove_pending(&state, id);
                }
                crate::input::safety::BarrierOutcome::TimedOut => {
                    remove_pending(&state, id);
                    set_hotkey_error(
                        &state,
                        Some(format!(
                            "{} did not start: the shortcut keys were still held after {:.1} s. Release them and press the shortcut again.",
                            tool.label(),
                            SHORTCUT_RELEASE_TIMEOUT.as_secs_f64()
                        )),
                    );
                }
                crate::input::safety::BarrierOutcome::Released => {
                    // Hold the pending lock across the start so a concurrent Stop either
                    // cancels before any start, or stops the run after it is active.
                    let mut pending = state.pending_starts.lock().expect("pending lock poisoned");
                    let Some(index) = pending.iter().position(|entry| entry.id == id) else {
                        return;
                    };
                    if cancel.load(Ordering::Relaxed)
                        || state.shutting_down.load(Ordering::Relaxed)
                    {
                        pending.remove(index);
                        return;
                    }
                    let result = target_for(&state, tool).start();
                    pending.remove(index);
                    drop(pending);
                    match result {
                        Ok(()) => set_hotkey_error(&state, None),
                        Err(message) => set_hotkey_error(&state, Some(message)),
                    }
                }
            }
        });
    if spawn.is_err() {
        remove_pending(state, id);
        set_hotkey_error(
            state,
            Some(format!(
                "{} could not start: no helper thread was available.",
                tool.label()
            )),
        );
    }
}

fn stop_from_hotkey(state: &AppState, tool: HotkeyTool) {
    cancel_pending(state, tool);
    target_for(state, tool).stop();
}

fn toggle_from_hotkey(app: &AppHandle, state: &AppState, tool: HotkeyTool, keys: &[u16]) {
    if target_for(state, tool).is_active() {
        target_for(state, tool).stop();
        return;
    }
    if cancel_pending(state, tool) {
        // A pending start is waiting at the barrier; the toggle's stop half cancels it.
        return;
    }
    request_hotkey_start(app, state, tool, keys);
}

/// Dispatch for one global hotkey. Start and Toggle start through the release barrier;
/// Stop cancels a pending start and then stops an active run.
fn hotkey_pressed(app: &AppHandle, state: &AppState, action: HotkeyAction, keys: &[u16]) {
    match action {
        HotkeyAction::EmergencyStop => {
            cancel_all_pending(state);
            stop_all(state);
        }
        HotkeyAction::StartAutoClicker => {
            request_hotkey_start(app, state, HotkeyTool::Clicker, keys)
        }
        HotkeyAction::StopAutoClicker => stop_from_hotkey(state, HotkeyTool::Clicker),
        HotkeyAction::ToggleAutoClicker => {
            toggle_from_hotkey(app, state, HotkeyTool::Clicker, keys)
        }
        HotkeyAction::StartKeyPresser => {
            request_hotkey_start(app, state, HotkeyTool::KeyPresser, keys)
        }
        HotkeyAction::StopKeyPresser => stop_from_hotkey(state, HotkeyTool::KeyPresser),
        HotkeyAction::ToggleKeyPresser => {
            toggle_from_hotkey(app, state, HotkeyTool::KeyPresser, keys)
        }
        HotkeyAction::StartPlayback => request_hotkey_start(app, state, HotkeyTool::Playback, keys),
        HotkeyAction::StopPlayback => stop_from_hotkey(state, HotkeyTool::Playback),
        HotkeyAction::TogglePlayback => toggle_from_hotkey(app, state, HotkeyTool::Playback, keys),
        HotkeyAction::StartWorkflow => request_hotkey_start(app, state, HotkeyTool::Workflow, keys),
        HotkeyAction::StopWorkflow => stop_from_hotkey(state, HotkeyTool::Workflow),
        HotkeyAction::ToggleWorkflow => toggle_from_hotkey(app, state, HotkeyTool::Workflow, keys),
        HotkeyAction::ToggleRecording => toggle_recording(state),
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

/// Test-only data root. This function exists only in debug builds, so the release
/// binary has the original config-dir call site and no extra data-root switch.
#[cfg(debug_assertions)]
fn selected_data_dir(app: &tauri::App) -> Result<PathBuf, String> {
    if let Some(value) = std::env::var_os("UDA_TEST_DATA_DIR") {
        if !value.is_empty() {
            let path = PathBuf::from(value);
            if !path.is_absolute() {
                return Err("UDA_TEST_DATA_DIR must be an absolute path".into());
            }
            return Ok(path);
        }
    }
    app.path().app_config_dir().map_err(|e| e.to_string())
}

pub fn run() {
    if !claim_single_instance() {
        return;
    }
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            #[cfg(debug_assertions)]
            let dir = selected_data_dir(app)?;
            #[cfg(not(debug_assertions))]
            let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
            let settings_path = dir.join("settings.json");
            let loaded = settings::load(&settings_path);
            let hotkey_set = HotkeySet::from_settings(&loaded);
            let lease = InputLease::new();
            let started_at_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|elapsed| elapsed.as_millis().min(u64::MAX as u128) as u64)
                .unwrap_or(0);
            let safety = InputSafety::system();
            app.manage(AppState {
                clicker: ClickerController::new(
                    default_input_factory(safety.clone()),
                    lease.clone(),
                )
                .with_safety(safety.clone()),
                key_presser: KeyPresserController::new(
                    default_keyboard_factory(safety.clone()),
                    lease.clone(),
                )
                .with_safety(safety.clone()),
                recorder: RecorderController::new(default_capture_factory(), lease.clone()),
                playback: PlaybackController::new(
                    default_macro_factory(safety.clone()),
                    lease.clone(),
                )
                .with_safety(safety.clone()),
                macros: MacroStore::new(dir.join("macros")),
                workflow_runner: WorkflowController::new(
                    default_macro_factory(safety.clone()),
                    lease.clone(),
                )
                .with_safety(safety.clone()),
                workflows: WorkflowStore::new(dir.join("workflows")),
                input_lease: lease,
                data_dir: dir,
                started_at_ms,
                active_macro: Mutex::new(None),
                settings: Mutex::new(loaded),
                settings_path,
                hotkey_error: Mutex::new(None),
                safety,
                pending_starts: Mutex::new(Vec::new()),
                next_pending: AtomicU64::new(1),
                shutting_down: AtomicBool::new(false),
            });
            if let Some(final_message) =
                apply_hotkeys_preserving_emergency(app.handle(), &hotkey_set)
            {
                // Optional bindings may collide with another program. Keep a global
                // emergency stop rather than losing all protection, and make the
                // failure visible in Settings.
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
            workflow_check,
            workflow_run,
            workflow_simulate,
            workflow_stop,
            workflow_pause,
            workflow_resume,
            workflow_status,
            app_info,
            input_lease_status,
            settings_get,
            settings_save,
            hotkey_status,
            input_safety_list,
            input_safety_status,
            input_safety_lock,
            input_safety_unlock
        ])
        .build(tauri::generate_context!())
        .expect("error while building Universal Desktop Automation");

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
            // Closing the app must not leave a synthetic button or key held down. Cancel
            // pending hotkey starts first, then ask every worker to stop and wait
            // (bounded) while it releases what it owns.
            let state = app_handle.state::<AppState>();
            state.shutting_down.store(true, Ordering::Relaxed);
            cancel_all_pending(&state);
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
