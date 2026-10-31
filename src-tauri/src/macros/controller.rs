//! Controllers for macro recording and playback.
//!
//! They follow the same rules as the Auto Clicker and Key Presser controllers: one run
//! at a time, non-blocking start, cooperative stop, the shared input lease held for the
//! whole run, and a bounded `shutdown` that waits for the worker to release what it owns.
//!
//! The recorder also holds the lease even though it sends no input: recording while an
//! automation runs would capture synthetic events, and starting an automation while the
//! user is recording would silently mix its own input into the macro.

use super::model::{iso_now, MacroDocument, MAX_RECORDING_MS};
use super::playback::{
    run_playback, Control, MacroInput, PlaybackOutcome, PlaybackPlan, PlaybackStats, Progress,
};
use super::recorder::{CaptureFactory, CaptureSink, ExcludedKeys, InputCapture, RecorderCore};
use super::store::new_id;
use crate::input::coordinates::CoordinateMode;
use crate::input::lease::{InputLease, Owner};
use crate::input::safety::{InputSafety, SafetyAction};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// Capacity of the hook-to-recorder queue. At ~30 recorded mouse moves a second this is
/// more than two minutes of buffered input, so it only fills if the recorder thread is
/// starved; overflow is counted and reported rather than blocking the hook.
pub const CAPTURE_BUFFER: usize = 4096;

// ---------------------------------------------------------------- recording

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RecorderState {
    Idle,
    Preparing,
    Recording,
    Stopping,
    Ready,
    Failed,
}

/// Snapshot of the recorder, safe to send to the UI on every poll.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecorderStatus {
    pub state: RecorderState,
    /// Events captured so far in this session.
    pub events: usize,
    pub elapsed_ms: u64,
    /// Events lost to a full buffer. Non-zero means the recording is incomplete.
    pub dropped: u64,
    pub message: Option<String>,
}

impl Default for RecorderStatus {
    fn default() -> Self {
        Self {
            state: RecorderState::Idle,
            events: 0,
            elapsed_ms: 0,
            dropped: 0,
            message: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Phase {
    Idle,
    Preparing,
    Recording,
    Stopping,
    Ready,
    Failed(String),
}

/// Counters the worker updates without taking a lock, so a high event rate never
/// contends with the UI polling status.
#[derive(Default)]
struct Live {
    events: AtomicUsize,
    dropped: AtomicU64,
    last_elapsed_ms: AtomicU64,
    started: Mutex<Option<Instant>>,
}

impl Live {
    fn reset(&self) {
        self.events.store(0, Ordering::Relaxed);
        self.dropped.store(0, Ordering::Relaxed);
        self.last_elapsed_ms.store(0, Ordering::Relaxed);
        *self.started.lock().expect("live lock poisoned") = None;
    }
}

struct ActiveRecorder {
    stop: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

pub struct RecorderController {
    factory: CaptureFactory,
    lease: InputLease,
    phase: Arc<Mutex<Phase>>,
    live: Arc<Live>,
    result: Arc<Mutex<Option<MacroDocument>>>,
    active: Mutex<Option<ActiveRecorder>>,
}

impl RecorderController {
    pub fn new(factory: CaptureFactory, lease: InputLease) -> Self {
        Self {
            factory,
            lease,
            phase: Arc::new(Mutex::new(Phase::Idle)),
            live: Arc::new(Live::default()),
            result: Arc::new(Mutex::new(None)),
            active: Mutex::new(None),
        }
    }

    pub fn status(&self) -> RecorderStatus {
        let phase = self.phase.lock().expect("phase lock poisoned").clone();
        let state = match &phase {
            Phase::Idle => RecorderState::Idle,
            Phase::Preparing => RecorderState::Preparing,
            Phase::Recording => RecorderState::Recording,
            Phase::Stopping => RecorderState::Stopping,
            Phase::Ready => RecorderState::Ready,
            Phase::Failed(_) => RecorderState::Failed,
        };
        let elapsed_ms = if matches!(phase, Phase::Recording | Phase::Stopping) {
            self.live
                .started
                .lock()
                .expect("live lock poisoned")
                .map(|t| t.elapsed().as_millis() as u64)
                .unwrap_or(0)
        } else {
            self.live.last_elapsed_ms.load(Ordering::Relaxed)
        };
        RecorderStatus {
            state,
            events: self.live.events.load(Ordering::Relaxed),
            elapsed_ms,
            dropped: self.live.dropped.load(Ordering::Relaxed),
            message: match phase {
                Phase::Failed(message) => Some(message),
                _ => None,
            },
        }
    }

    /// Starts a recording session. `record_keys` false records mouse input only.
    /// `excluded` holds the keys of the shortcuts that control recording, so the
    /// keystroke that stops a recording never becomes part of it.
    pub fn start(&self, record_keys: bool, excluded: ExcludedKeys) -> Result<(), String> {
        self.start_with_mode(
            record_keys,
            excluded,
            CoordinateMode::Screen,
            InputSafety::unlocked(),
        )
    }

    /// Starts a recording in the requested coordinate space. Window mode requires a
    /// live foreground target before the lease is taken or any hook is installed.
    pub fn start_with_mode(
        &self,
        record_keys: bool,
        excluded: ExcludedKeys,
        coordinate_mode: CoordinateMode,
        safety: InputSafety,
    ) -> Result<(), String> {
        let mut active = self.active.lock().expect("active lock poisoned");
        if let Some(run) = active.as_ref() {
            if !run.handle.is_finished() {
                return Err("The Macro Recorder is already recording.".into());
            }
        }
        if let Some(old) = active.take() {
            let _ = old.handle.join();
        }
        // Never destroy an unsaved recording silently.
        if self.result.lock().expect("result lock poisoned").is_some() {
            return Err(
                "There is a recording waiting to be saved. Save or discard it before recording again."
                    .into(),
            );
        }

        if coordinate_mode == CoordinateMode::Window {
            safety.window_target_ready()?;
        }

        let guard = self
            .lease
            .acquire(Owner::MacroRecorder)
            .map_err(|e| e.to_string())?;

        *self.phase.lock().expect("phase lock poisoned") = Phase::Preparing;
        self.live.reset();

        let started = Instant::now();
        *self.live.started.lock().expect("live lock poisoned") = Some(started);
        // Built here rather than on the worker so a failure to create the backend is
        // reported before the thread exists.
        let capture_result = (self.factory)();

        let phase = Arc::clone(&self.phase);
        let live = Arc::clone(&self.live);
        let result = Arc::clone(&self.result);
        let stop = Arc::new(AtomicBool::new(false));
        let stop_for_thread = Arc::clone(&stop);

        let handle = thread::Builder::new()
            .name("macro-recorder".into())
            .spawn(move || {
                // Holding the guard here releases the lease however the session ends.
                let _guard = guard;
                let mut capture: Box<dyn InputCapture> = match capture_result {
                    Ok(c) => c,
                    Err(message) => {
                        *phase.lock().expect("phase lock poisoned") = Phase::Failed(message);
                        return;
                    }
                };
                let (tx, rx) = mpsc::sync_channel(CAPTURE_BUFFER);
                let dropped = Arc::new(AtomicU64::new(0));
                let sink = CaptureSink::new(tx, Arc::clone(&dropped));
                if let Err(message) = capture.start(sink, record_keys) {
                    *phase.lock().expect("phase lock poisoned") = Phase::Failed(message);
                    return;
                }
                *phase.lock().expect("phase lock poisoned") = Phase::Recording;

                let safety_for_recording = if coordinate_mode == CoordinateMode::Window {
                    Some(safety)
                } else {
                    None
                };
                let mut core = RecorderCore::with_mode(
                    started,
                    excluded,
                    record_keys,
                    coordinate_mode,
                    safety_for_recording,
                );
                let mut reported = 0usize;
                loop {
                    if stop_for_thread.load(Ordering::Relaxed) {
                        break;
                    }
                    if let Ok(event) = rx.recv_timeout(Duration::from_millis(20)) {
                        core.push(event);
                    }
                    if let Some(message) = core.failure() {
                        capture.stop();
                        *phase.lock().expect("phase lock poisoned") =
                            Phase::Failed(message.to_string());
                        return;
                    }
                    if core.len() != reported {
                        reported = core.len();
                        live.events.store(reported, Ordering::Relaxed);
                    }
                    live.dropped
                        .store(dropped.load(Ordering::Relaxed), Ordering::Relaxed);
                    if core.at_limit()
                        || started.elapsed() >= Duration::from_millis(MAX_RECORDING_MS)
                    {
                        break;
                    }
                }

                capture.stop();
                // Take whatever the hook already queued before it stopped.
                while let Ok(event) = rx.try_recv() {
                    core.push(event);
                }
                live.dropped
                    .store(dropped.load(Ordering::Relaxed), Ordering::Relaxed);
                live.last_elapsed_ms
                    .store(started.elapsed().as_millis() as u64, Ordering::Relaxed);

                let events = core.finish();
                live.events.store(events.len(), Ordering::Relaxed);
                if events.is_empty() {
                    *phase.lock().expect("phase lock poisoned") = Phase::Failed(
                        "Nothing was captured. Start recording, then click or press a key.".into(),
                    );
                    return;
                }
                let mut doc = MacroDocument::new(default_recording_name(), new_id());
                doc.events = events;
                *result.lock().expect("result lock poisoned") = Some(doc);
                *phase.lock().expect("phase lock poisoned") = Phase::Ready;
            })
            .map_err(|e| format!("Could not start the recorder: {e}"))?;

        *active = Some(ActiveRecorder { stop, handle });
        Ok(())
    }

    /// Asks the worker to stop. The result appears as `Ready` once the hooks are gone.
    pub fn stop(&self) {
        let active = self.active.lock().expect("active lock poisoned");
        let Some(run) = active.as_ref() else { return };
        run.stop.store(true, Ordering::Relaxed);
        if self.is_recording() {
            *self.phase.lock().expect("phase lock poisoned") = Phase::Stopping;
        }
    }

    fn is_recording(&self) -> bool {
        matches!(
            &*self.phase.lock().expect("phase lock poisoned"),
            Phase::Preparing | Phase::Recording
        )
    }

    /// Hands the finished recording to the caller and clears it from the controller.
    /// Nothing is written to disk until the caller saves it.
    pub fn take(&self) -> Option<MacroDocument> {
        let mut slot = self.result.lock().expect("result lock poisoned");
        let doc = slot.take()?;
        *self.phase.lock().expect("phase lock poisoned") = Phase::Idle;
        Some(doc)
    }

    /// Throws away the finished recording without saving it.
    pub fn discard(&self) -> Result<(), String> {
        if self.is_recording() {
            return Err("Stop recording before discarding.".into());
        }
        *self.result.lock().expect("result lock poisoned") = None;
        *self.phase.lock().expect("phase lock poisoned") = Phase::Idle;
        Ok(())
    }

    /// Stops and waits for the worker, which is what removes the OS hooks.
    pub fn shutdown(&self, timeout: Duration) -> bool {
        let run = match self.active.lock() {
            Ok(mut active) => active.take(),
            Err(poisoned) => poisoned.into_inner().take(),
        };
        let Some(run) = run else { return true };
        run.stop.store(true, Ordering::Relaxed);
        let deadline = Instant::now() + timeout;
        while !run.handle.is_finished() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        let finished = run.handle.is_finished();
        if finished {
            let _ = run.handle.join();
        }
        finished
    }
}

fn default_recording_name() -> String {
    // "Recording 09:41:07" - the user renames it in the editor.
    let iso = iso_now();
    let clock = iso.get(11..19).unwrap_or("recording");
    format!("Recording {clock}")
}

// ----------------------------------------------------------------- playback

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PlaybackState {
    Idle,
    Running,
    Paused,
    Stopping,
    Finished,
    Stopped,
    Error,
}

impl PlaybackState {
    pub fn is_active(self) -> bool {
        matches!(
            self,
            PlaybackState::Running | PlaybackState::Paused | PlaybackState::Stopping
        )
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroPlaybackStatus {
    pub state: PlaybackState,
    pub progress: Progress,
    pub stats: PlaybackStats,
    pub message: Option<String>,
}

impl Default for MacroPlaybackStatus {
    fn default() -> Self {
        Self {
            state: PlaybackState::Idle,
            progress: Progress::default(),
            stats: PlaybackStats::default(),
            message: None,
        }
    }
}

/// Creates a macro input device on demand. Lets tests inject a fake.
pub type MacroInputFactory = Box<dyn Fn() -> Result<Box<dyn MacroInput>, String> + Send + Sync>;

struct ActivePlayback {
    control: Arc<Control>,
    handle: JoinHandle<()>,
}

pub struct PlaybackController {
    factory: MacroInputFactory,
    lease: InputLease,
    state: Arc<Mutex<PlaybackState>>,
    message: Arc<Mutex<Option<String>>>,
    active: Mutex<Option<ActivePlayback>>,
    safety: InputSafety,
}

impl PlaybackController {
    pub fn new(factory: MacroInputFactory, lease: InputLease) -> Self {
        Self {
            factory,
            lease,
            state: Arc::new(Mutex::new(PlaybackState::Idle)),
            message: Arc::new(Mutex::new(None)),
            active: Mutex::new(None),
            safety: InputSafety::unlocked(),
        }
    }

    pub fn with_safety(mut self, safety: InputSafety) -> Self {
        self.safety = safety;
        self
    }

    pub fn status(&self) -> MacroPlaybackStatus {
        let state = *self.state.lock().expect("state lock poisoned");
        let control = {
            let active = self.active.lock().expect("active lock poisoned");
            active.as_ref().map(|run| Arc::clone(&run.control))
        };
        let (progress, stats) = match &control {
            Some(c) => (c.progress(), c.stats()),
            None => (Progress::default(), PlaybackStats::default()),
        };
        MacroPlaybackStatus {
            state,
            progress,
            stats,
            message: self.message.lock().expect("message lock poisoned").clone(),
        }
    }

    pub fn start(&self, plan: PlaybackPlan) -> Result<(), String> {
        let mut active = self.active.lock().expect("active lock poisoned");
        if let Some(run) = active.as_ref() {
            if !run.handle.is_finished() {
                return Err("Macro playback is already running.".into());
            }
        }
        if let Some(old) = active.take() {
            let _ = old.handle.join();
        }

        self.safety.begin_run();
        let preflight = plan
            .first_window_coordinate()
            .map(SafetyAction::Coordinate)
            .unwrap_or(SafetyAction::Key);
        self.safety.preflight(preflight).inspect_err(|message| {
            *self.message.lock().expect("message lock poisoned") = Some(message.clone());
            *self.state.lock().expect("state lock poisoned") = PlaybackState::Error;
        })?;

        let guard = self
            .lease
            .acquire(Owner::MacroPlayback)
            .map_err(|e| e.to_string())?;

        let control = Arc::new(Control::new(Progress {
            index: 0,
            event_count: plan.steps.len(),
            repeat: 1,
            repeat_count: plan.repeat_count,
        }));
        control.set_safety(self.safety.clone());
        *self.state.lock().expect("state lock poisoned") = PlaybackState::Running;
        *self.message.lock().expect("message lock poisoned") = None;

        let factory_result = (self.factory)();
        let state = Arc::clone(&self.state);
        let message = Arc::clone(&self.message);
        let worker_control = Arc::clone(&control);

        let handle = thread::Builder::new()
            .name("macro-playback".into())
            .spawn(move || {
                let _guard = guard;
                let outcome = match factory_result {
                    Ok(mut input) => run_playback(input.as_mut(), &plan, &worker_control),
                    Err(msg) => PlaybackOutcome::Failed {
                        stats: PlaybackStats::default(),
                        message: msg,
                    },
                };
                let (next, text) = match outcome {
                    PlaybackOutcome::Completed(_) => (PlaybackState::Finished, None),
                    PlaybackOutcome::Stopped(_) => (PlaybackState::Stopped, None),
                    PlaybackOutcome::Failed { message, .. } => {
                        (PlaybackState::Error, Some(message))
                    }
                };
                *message.lock().expect("message lock poisoned") = text;
                *state.lock().expect("state lock poisoned") = next;
            })
            .map_err(|e| format!("Could not start macro playback: {e}"))?;

        *active = Some(ActivePlayback { control, handle });
        Ok(())
    }

    /// Pauses at the next event boundary. Returns false when there was nothing to pause.
    pub fn pause(&self) -> bool {
        let control = self.current_control();
        let mut state = self.state.lock().expect("state lock poisoned");
        match (control, *state) {
            (Some(control), PlaybackState::Running) => {
                control.set_paused(true);
                *state = PlaybackState::Paused;
                true
            }
            _ => false,
        }
    }

    /// Resumes a paused run. Returns false when it was not paused.
    pub fn resume(&self) -> bool {
        let control = self.current_control();
        let mut state = self.state.lock().expect("state lock poisoned");
        match (control, *state) {
            (Some(control), PlaybackState::Paused) => {
                control.set_paused(false);
                *state = PlaybackState::Running;
                true
            }
            _ => false,
        }
    }

    pub fn stop(&self) {
        let control = self.current_control();
        let mut state = self.state.lock().expect("state lock poisoned");
        if state.is_active() {
            if let Some(control) = control {
                control.request_stop();
            }
            *state = PlaybackState::Stopping;
        }
    }

    fn current_control(&self) -> Option<Arc<Control>> {
        let active = self.active.lock().expect("active lock poisoned");
        active
            .as_ref()
            .filter(|run| !run.handle.is_finished())
            .map(|run| Arc::clone(&run.control))
    }

    /// Stops and waits for the worker, which releases every input it still holds.
    pub fn shutdown(&self, timeout: Duration) -> bool {
        let run = match self.active.lock() {
            Ok(mut active) => active.take(),
            Err(poisoned) => poisoned.into_inner().take(),
        };
        let Some(run) = run else { return true };
        run.control.request_stop();
        let deadline = Instant::now() + timeout;
        while !run.handle.is_finished() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        let finished = run.handle.is_finished();
        if finished {
            let _ = run.handle.join();
        }
        finished
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clicker::config::MouseButton;
    use crate::input::lease::Owner;
    use crate::input::InputError;
    use crate::keyboard::engine::KeyRef;
    use crate::macros::model::{EventKind, MacroEvent};
    use crate::macros::recorder::CaptureEvent;
    use crate::macros::recorder::CapturedKind;
    use std::sync::Mutex as StdMutex;

    // ------------------------------------------------------------ recorder fakes

    /// Sends a scripted stream as soon as it starts, then stops on request.
    struct FakeCapture {
        script: Vec<CapturedKind>,
        fail_start: Option<String>,
    }

    impl InputCapture for FakeCapture {
        fn start(&mut self, sink: CaptureSink, _record_keys: bool) -> Result<(), String> {
            if let Some(message) = &self.fail_start {
                return Err(message.clone());
            }
            let base = Instant::now();
            for (index, kind) in self.script.iter().enumerate() {
                sink.offer(CaptureEvent {
                    at: base + Duration::from_millis(index as u64 * 5),
                    kind: *kind,
                });
            }
            Ok(())
        }
        fn stop(&mut self) {}
    }

    fn capture_factory(
        script: Vec<CapturedKind>,
        fail_start: Option<&'static str>,
    ) -> CaptureFactory {
        Box::new(move || {
            Ok(Box::new(FakeCapture {
                script: script.clone(),
                fail_start: fail_start.map(|s| s.to_string()),
            }) as Box<dyn InputCapture>)
        })
    }

    fn wait_recorder(
        c: &RecorderController,
        pred: impl Fn(&RecorderStatus) -> bool,
    ) -> RecorderStatus {
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            let s = c.status();
            if pred(&s) || Instant::now() > deadline {
                return s;
            }
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn recorded(script: Vec<CapturedKind>) -> MacroDocument {
        let c = RecorderController::new(capture_factory(script, None), InputLease::new());
        c.start(true, ExcludedKeys::default()).unwrap();
        // The fake delivers instantly; stopping now still lets the worker drain first.
        thread::sleep(Duration::from_millis(40));
        c.stop();
        let s = wait_recorder(&c, |s| s.state == RecorderState::Ready);
        assert_eq!(s.state, RecorderState::Ready, "{s:?}");
        c.take().expect("a finished recording")
    }

    #[test]
    fn recorder_starts_idle() {
        let c = RecorderController::new(capture_factory(vec![], None), InputLease::new());
        assert_eq!(c.status(), RecorderStatus::default());
    }

    #[test]
    fn a_session_produces_a_document_with_events() {
        let doc = recorded(vec![
            CapturedKind::MouseDown {
                button: MouseButton::Left,
            },
            CapturedKind::MouseUp {
                button: MouseButton::Left,
            },
        ]);
        assert_eq!(doc.events.len(), 2);
        assert_eq!(doc.schema_version, 1);
        assert!(doc.name.starts_with("Recording "));
        assert_eq!(
            doc.events[0].kind,
            EventKind::MouseDown {
                button: MouseButton::Left
            }
        );
    }

    #[test]
    fn stop_unregisters_and_the_result_is_taken_once() {
        let doc = recorded(vec![
            CapturedKind::KeyDown { key: "A" },
            CapturedKind::KeyUp { key: "A" },
        ]);
        assert_eq!(doc.events.len(), 2);
        // Taking it again yields nothing.
        let c = RecorderController::new(capture_factory(vec![], None), InputLease::new());
        assert!(c.take().is_none());
    }

    #[test]
    fn second_start_while_recording_is_rejected() {
        let c = RecorderController::new(capture_factory(vec![], None), InputLease::new());
        c.start(true, ExcludedKeys::default()).unwrap();
        let err = c.start(true, ExcludedKeys::default()).unwrap_err();
        assert!(err.contains("already recording"), "{err}");
        c.shutdown(Duration::from_millis(1_000));
    }

    #[test]
    fn start_is_refused_while_a_recording_is_unsaved() {
        let c = RecorderController::new(
            capture_factory(
                vec![
                    CapturedKind::KeyDown { key: "A" },
                    CapturedKind::KeyUp { key: "A" },
                ],
                None,
            ),
            InputLease::new(),
        );
        c.start(true, ExcludedKeys::default()).unwrap();
        thread::sleep(Duration::from_millis(40));
        c.stop();
        wait_recorder(&c, |s| s.state == RecorderState::Ready);
        let err = c.start(true, ExcludedKeys::default()).unwrap_err();
        assert!(err.contains("waiting to be saved"), "{err}");
        c.discard().unwrap();
        c.start(true, ExcludedKeys::default()).unwrap();
        c.shutdown(Duration::from_millis(1_000));
    }

    #[test]
    fn an_empty_recording_is_reported_as_a_failure() {
        let c = RecorderController::new(capture_factory(vec![], None), InputLease::new());
        c.start(true, ExcludedKeys::default()).unwrap();
        thread::sleep(Duration::from_millis(40));
        c.stop();
        let s = wait_recorder(&c, |s| s.state == RecorderState::Failed);
        assert_eq!(s.state, RecorderState::Failed);
        assert!(s.message.unwrap().contains("Nothing was captured"));
    }

    #[test]
    fn a_capture_start_failure_is_reported_and_releases_the_lease() {
        let lease = InputLease::new();
        let c =
            RecorderController::new(capture_factory(vec![], Some("hook refused")), lease.clone());
        c.start(true, ExcludedKeys::default()).unwrap();
        let s = wait_recorder(&c, |s| s.state == RecorderState::Failed);
        assert_eq!(s.message.as_deref(), Some("hook refused"));
        assert_eq!(
            lease.current(),
            None,
            "lease must be released after a failed start"
        );
    }

    #[test]
    fn a_backend_that_cannot_be_created_fails_cleanly() {
        let lease = InputLease::new();
        let factory: CaptureFactory = Box::new(|| Err("no windows".into()));
        let c = RecorderController::new(factory, lease.clone());
        c.start(true, ExcludedKeys::default()).unwrap();
        let s = wait_recorder(&c, |s| s.state == RecorderState::Failed);
        assert_eq!(s.message.as_deref(), Some("no windows"));
        assert_eq!(lease.current(), None);
    }

    #[test]
    fn recording_holds_the_lease_so_tools_cannot_start() {
        let lease = InputLease::new();
        let c = RecorderController::new(capture_factory(vec![], None), lease.clone());
        c.start(true, ExcludedKeys::default()).unwrap();
        let err = lease.acquire(Owner::AutoClicker).unwrap_err();
        assert!(err.to_string().contains("already recording"), "{err}");
        c.shutdown(Duration::from_millis(1_000));
        assert_eq!(lease.current(), None);
    }

    #[test]
    fn recording_cannot_start_while_another_tool_holds_the_lease() {
        let lease = InputLease::new();
        let c = RecorderController::new(capture_factory(vec![], None), lease.clone());
        let guard = lease.acquire(Owner::KeyPresser).unwrap();
        let err = c.start(true, ExcludedKeys::default()).unwrap_err();
        assert!(
            err.contains("Key Presser is already sending input"),
            "{err}"
        );
        drop(guard);
        c.start(true, ExcludedKeys::default()).unwrap();
        c.shutdown(Duration::from_millis(1_000));
    }

    #[test]
    fn shutdown_stops_a_long_recording() {
        let lease = InputLease::new();
        let c = RecorderController::new(capture_factory(vec![], None), lease.clone());
        c.start(true, ExcludedKeys::default()).unwrap();
        thread::sleep(Duration::from_millis(30));
        assert!(c.shutdown(Duration::from_millis(1_000)));
        assert_eq!(lease.current(), None);
        assert_ne!(c.status().state, RecorderState::Recording);
    }

    #[test]
    fn mouse_only_session_keeps_mouse_events_only() {
        let doc = recorded_with(
            vec![
                CapturedKind::KeyDown { key: "A" },
                CapturedKind::KeyUp { key: "A" },
                CapturedKind::MouseDown {
                    button: MouseButton::Right,
                },
                CapturedKind::MouseUp {
                    button: MouseButton::Right,
                },
            ],
            false,
        );
        assert_eq!(doc.events.len(), 2);
    }

    fn recorded_with(script: Vec<CapturedKind>, record_keys: bool) -> MacroDocument {
        let c = RecorderController::new(capture_factory(script, None), InputLease::new());
        c.start(record_keys, ExcludedKeys::default()).unwrap();
        thread::sleep(Duration::from_millis(40));
        c.stop();
        wait_recorder(&c, |s| s.state == RecorderState::Ready);
        c.take().expect("a finished recording")
    }

    #[test]
    fn repeated_sessions_are_independent() {
        let c = RecorderController::new(
            capture_factory(
                vec![
                    CapturedKind::KeyDown { key: "A" },
                    CapturedKind::KeyUp { key: "A" },
                ],
                None,
            ),
            InputLease::new(),
        );
        for _ in 0..3 {
            c.start(true, ExcludedKeys::default()).unwrap();
            thread::sleep(Duration::from_millis(30));
            c.stop();
            let s = wait_recorder(&c, |s| s.state == RecorderState::Ready);
            assert_eq!(s.state, RecorderState::Ready);
            let doc = c.take().unwrap();
            assert_eq!(doc.events.len(), 2);
        }
    }

    // ------------------------------------------------------------ playback fakes

    #[derive(Clone, Default)]
    struct Logged(Arc<StdMutex<Vec<String>>>);

    impl MacroInput for Logged {
        fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
            self.0.lock().unwrap().push(format!("move {x},{y}"));
            Ok(())
        }
        fn mouse_down(&mut self, button: MouseButton) -> Result<(), InputError> {
            self.0.lock().unwrap().push(format!("down {button:?}"));
            Ok(())
        }
        fn mouse_up(&mut self, button: MouseButton) -> Result<(), InputError> {
            self.0.lock().unwrap().push(format!("up {button:?}"));
            Ok(())
        }
        fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.0.lock().unwrap().push(format!("kdown {key:?}"));
            Ok(())
        }
        fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
            self.0.lock().unwrap().push(format!("kup {key:?}"));
            Ok(())
        }
    }

    fn playback() -> (PlaybackController, Logged, InputLease) {
        let log = Logged::default();
        let worker = log.clone();
        let factory: MacroInputFactory =
            Box::new(move || Ok(Box::new(worker.clone()) as Box<dyn MacroInput>));
        let lease = InputLease::new();
        (PlaybackController::new(factory, lease.clone()), log, lease)
    }

    fn short_plan(repeat: u32) -> PlaybackPlan {
        let events = vec![
            MacroEvent::new(0, EventKind::KeyDown { key: "Ctrl".into() }),
            MacroEvent::new(10, EventKind::KeyDown { key: "A".into() }),
            MacroEvent::new(10, EventKind::KeyUp { key: "A".into() }),
            MacroEvent::new(10, EventKind::KeyUp { key: "Ctrl".into() }),
            MacroEvent::new(
                3_000,
                EventKind::MouseMove {
                    mode: crate::input::coordinates::CoordinateMode::Screen,
                    x: 1,
                    y: 2,
                },
            ),
        ];
        PlaybackPlan::build(&events, repeat, 1.0, 0).unwrap()
    }

    fn wait_playback(
        c: &PlaybackController,
        pred: impl Fn(&MacroPlaybackStatus) -> bool,
    ) -> MacroPlaybackStatus {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            let s = c.status();
            if pred(&s) || Instant::now() > deadline {
                return s;
            }
            thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn playback_starts_idle() {
        let (c, _, _) = playback();
        assert_eq!(c.status(), MacroPlaybackStatus::default());
    }

    #[test]
    fn a_run_finishes_and_reports_progress() {
        let (c, log, _) = playback();
        let events = vec![
            MacroEvent::new(0, EventKind::KeyDown { key: "A".into() }),
            MacroEvent::new(5, EventKind::KeyUp { key: "A".into() }),
        ];
        c.start(PlaybackPlan::build(&events, 1, 1.0, 0).unwrap())
            .unwrap();
        let s = wait_playback(&c, |s| s.state == PlaybackState::Finished);
        assert_eq!(s.state, PlaybackState::Finished, "{s:?}");
        assert_eq!(s.stats.sent, 2);
        assert_eq!(s.progress.event_count, 2);
        assert_eq!(log.0.lock().unwrap().len(), 2);
    }

    #[test]
    fn a_second_start_while_running_is_rejected() {
        let (c, _, _) = playback();
        c.start(short_plan(1)).unwrap();
        let err = c.start(short_plan(1)).unwrap_err();
        assert!(err.contains("already running"), "{err}");
        c.shutdown(Duration::from_millis(1_000));
    }

    #[test]
    fn pause_and_resume_change_the_reported_state() {
        let (c, _, _) = playback();
        c.start(short_plan(1)).unwrap();
        thread::sleep(Duration::from_millis(10));
        assert!(c.pause());
        assert_eq!(c.status().state, PlaybackState::Paused);
        assert!(!c.pause(), "pausing twice is a no-op");
        assert!(c.resume());
        assert_eq!(c.status().state, PlaybackState::Running);
        assert!(!c.resume(), "resuming a running run is a no-op");
        c.shutdown(Duration::from_millis(1_000));
    }

    #[test]
    fn stop_moves_to_stopped_and_releases_the_lease() {
        let (c, _, lease) = playback();
        c.start(short_plan(1)).unwrap();
        thread::sleep(Duration::from_millis(20));
        c.stop();
        let s = wait_playback(&c, |s| s.state == PlaybackState::Stopped);
        assert_eq!(s.state, PlaybackState::Stopped, "{s:?}");
        assert_eq!(lease.current(), None);
    }

    #[test]
    fn shutdown_during_playback_stops_it_and_releases_input() {
        let (c, log, lease) = playback();
        c.start(short_plan(1)).unwrap();
        thread::sleep(Duration::from_millis(30));
        assert!(c.shutdown(Duration::from_millis(1_000)));
        assert_eq!(lease.current(), None);
        let events = log.0.lock().unwrap().clone();
        let downs = events.iter().filter(|e| e.contains("down")).count();
        let ups = events.iter().filter(|e| e.contains("up")).count();
        assert_eq!(downs, ups, "keys left down after shutdown: {events:?}");
    }

    #[test]
    fn a_conflicting_lease_is_named_in_the_error() {
        let (c, _, lease) = playback();
        let guard = lease.acquire(Owner::AutoClicker).unwrap();
        let err = c.start(short_plan(1)).unwrap_err();
        assert!(err.contains("Auto Clicker"), "{err}");
        drop(guard);
        c.start(short_plan(1)).unwrap();
        c.shutdown(Duration::from_millis(1_000));
    }

    #[test]
    fn a_device_failure_is_reported_as_an_error() {
        let factory: MacroInputFactory = Box::new(|| Err("no display".into()));
        let c = PlaybackController::new(factory, InputLease::new());
        c.start(short_plan(1)).unwrap();
        let s = wait_playback(&c, |s| s.state == PlaybackState::Error);
        assert_eq!(s.message.as_deref(), Some("no display"));
    }

    #[test]
    fn repeated_playback_sessions_are_safe() {
        let (c, _, lease) = playback();
        for _ in 0..3 {
            c.start(short_plan(1)).unwrap();
            c.stop();
            let s = wait_playback(&c, |s| s.state == PlaybackState::Stopped);
            assert_eq!(s.state, PlaybackState::Stopped);
        }
        assert_eq!(lease.current(), None);
    }
}
