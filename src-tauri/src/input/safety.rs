//! Shared input-safety policy for every automation tool.
//!
//! Two guarantees live here:
//!
//! 1. **Shortcut-release barrier.** When a global shortcut starts an automation, the
//!    physical keys that triggered the shortcut may still be down. Injecting input then
//!    would make the target see e.g. Ctrl+Alt+E instead of E. [`InputSafety::wait_for_keys_released`]
//!    waits (bounded) for those keys to come up before the first automated input.
//! 2. **Optional target-window lock.** When locked, every input action first verifies
//!    that the chosen window still exists with the same identity and owns the foreground.
//!    Mouse actions additionally verify that the window owns the exact target point.
//!    A failure aborts the run and releases automation-owned input; it never silently
//!    falls back to unlocked behaviour.
//!
//! The policy sits immediately in front of the OS input calls through the guarded
//! device wrappers, so the clicker, key presser, macro playback and workflows (including
//! nested Run Macro nodes) cannot bypass it.

use crate::clicker::config::MouseButton;
use crate::input::coordinates::{CoordinateMode, CoordinateSpec, ResolvedPoint};
use crate::input::lease::Owner;
use crate::input::{InputError, MouseInput};
use crate::keyboard::engine::{KeyRef, KeyboardInput};
use crate::macros::playback::MacroInput;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// Physical key state is polled this often while waiting at the barrier or during a hold.
const POLL: Duration = Duration::from_millis(5);
/// The barrier must have observed the keys up twice, this far apart, before it passes.
/// That rejects a transient "up" between two auto-repeat key-downs.
const SETTLE: Duration = Duration::from_millis(15);

const WINDOW_TARGET_REQUIRED: &str =
    "Window-relative input requires a target window. Choose and focus one in Input safety first.";
const CLIENT_RECT_UNREADABLE: &str =
    "The target window's client area could not be read. It may be minimized or closing.";

/// A short display name for a window's owner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowTarget {
    pub hwnd: i64,
    pub pid: u32,
    pub process_name: String,
    pub title: String,
    pub foreground: bool,
    pub available: bool,
}

/// What the UI shows about input safety. Session-only: no identity is persisted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyStatus {
    pub locked: bool,
    pub target: Option<WindowTarget>,
    /// Human-readable reason the lock cannot currently be honoured, if any.
    pub error: Option<String>,
}

/// Identity of a top-level window. HWND alone is reusable, so the owning process and
/// its creation time are part of the identity. Titles are display-only.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TargetIdentity {
    pub hwnd: i64,
    pub pid: u32,
    pub process_created: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn contains(self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowDescription {
    pub identity: TargetIdentity,
    pub process_name: String,
    pub title: String,
}

/// Windows window/process/keyboard-state queries. Behind a trait so every rule above can
/// be tested deterministically without touching the desktop.
pub trait WindowProbe: Send + Sync {
    fn foreground(&self) -> Option<i64>;
    fn identity(&self, hwnd: i64) -> Option<TargetIdentity>;
    fn describe(&self, identity: &TargetIdentity) -> Option<(String, String)>;
    fn rect(&self, hwnd: i64) -> Option<Rect>;
    /// The client area in physical screen coordinates. This is the origin every
    /// window-relative point is measured against.
    fn client_rect(&self, hwnd: i64) -> Option<Rect>;
    /// Root window owning the point, so a click on a child control still counts as the
    /// top-level target.
    fn point_owner(&self, x: i32, y: i32) -> Option<i64>;
    fn cursor_position(&self) -> Option<(i32, i32)>;
    fn key_down(&self, vk: u16) -> bool;
    fn list_windows(&self) -> Vec<WindowDescription>;
}

/// What an input action needs from the policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SafetyAction {
    /// Keyboard input: identity and foreground ownership only.
    Key,
    /// Mouse input at a fixed physical point.
    Point(i32, i32),
    /// Mouse input at the current cursor position.
    Cursor,
    /// Mouse input at a typed point, resolved against the current target geometry.
    Coordinate(CoordinateSpec),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BarrierOutcome {
    Released,
    TimedOut,
    Cancelled,
}

#[derive(Clone)]
pub struct InputSafety {
    inner: Arc<Inner>,
}

struct Inner {
    probe: Arc<dyn WindowProbe>,
    target: Mutex<Option<Target>>,
    /// First safety failure of the current run. Read by the controllers so a focus loss
    /// is reported as a failure instead of an ordinary stop.
    lost: Mutex<Option<String>>,
}

#[derive(Clone)]
struct Target {
    identity: TargetIdentity,
    process_name: String,
    title: String,
}

impl InputSafety {
    pub fn new(probe: Arc<dyn WindowProbe>) -> Self {
        Self {
            inner: Arc::new(Inner {
                probe,
                target: Mutex::new(None),
                lost: Mutex::new(None),
            }),
        }
    }

    /// The real Windows probe. On other platforms nothing can be locked.
    pub fn system() -> Self {
        Self::new(crate::input::default_probe())
    }

    /// An unlocked policy for tests and for code paths that never inject input.
    pub fn unlocked() -> Self {
        Self::new(Arc::new(UnsupportedProbe))
    }

    pub fn is_locked(&self) -> bool {
        self.inner
            .target
            .lock()
            .expect("target lock poisoned")
            .is_some()
    }

    /// Locks to a currently running top-level window. The identity is captured now; it is
    /// session-only and is never restored after a restart.
    pub fn lock_to(&self, hwnd: i64) -> Result<(), String> {
        let identity = self.inner.probe.identity(hwnd).ok_or_else(|| {
            "That window is no longer available. Pick another window.".to_string()
        })?;
        let (process_name, title) = self
            .inner
            .probe
            .describe(&identity)
            .ok_or_else(|| "That window's process could not be identified.".to_string())?;
        if self.inner.probe.foreground() == Some(hwnd) {
            // Fine: a target may be foreground. No focus change is ever performed.
        }
        *self.inner.target.lock().expect("target lock poisoned") = Some(Target {
            identity,
            process_name,
            title,
        });
        self.clear_lost();
        Ok(())
    }

    pub fn unlock(&self) {
        *self.inner.target.lock().expect("target lock poisoned") = None;
        self.clear_lost();
    }

    pub fn status(&self) -> SafetyStatus {
        let target = self
            .inner
            .target
            .lock()
            .expect("target lock poisoned")
            .clone();
        let Some(target) = target else {
            return SafetyStatus {
                locked: false,
                target: None,
                error: None,
            };
        };
        let probe = &self.inner.probe;
        let current = probe.identity(target.identity.hwnd);
        let available = current == Some(target.identity);
        let foreground = available && probe.foreground() == Some(target.identity.hwnd);
        let error = if available {
            None
        } else if current.is_some() {
            Some(
                "The locked window handle now belongs to a different window. Select the target again."
                    .to_string(),
            )
        } else {
            Some(
                "The locked target window is no longer available. Select another window or turn off target lock."
                    .to_string(),
            )
        };
        SafetyStatus {
            locked: true,
            target: Some(WindowTarget {
                hwnd: target.identity.hwnd,
                pid: target.identity.pid,
                process_name: target.process_name,
                title: target.title,
                foreground,
                available,
            }),
            error,
        }
    }

    pub fn list_windows(&self) -> Vec<WindowTarget> {
        self.inner
            .probe
            .list_windows()
            .into_iter()
            .map(|w| {
                let available = self.inner.probe.identity(w.identity.hwnd) == Some(w.identity);
                WindowTarget {
                    hwnd: w.identity.hwnd,
                    pid: w.identity.pid,
                    process_name: w.process_name,
                    title: w.title,
                    foreground: self.inner.probe.foreground() == Some(w.identity.hwnd),
                    available,
                }
            })
            .collect()
    }

    /// Clears the first-failure marker at the start of a new run.
    pub fn begin_run(&self) {
        self.clear_lost();
    }

    pub fn clear_lost(&self) {
        *self.inner.lost.lock().expect("lost lock poisoned") = None;
    }

    pub fn lost_message(&self) -> Option<String> {
        self.inner.lost.lock().expect("lost lock poisoned").clone()
    }

    fn record_lost(&self, message: &str) {
        let mut lost = self.inner.lost.lock().expect("lost lock poisoned");
        if lost.is_none() {
            *lost = Some(message.to_string());
        }
    }

    /// Start-of-run check. Rejects a wrong or missing target before the lease is taken and
    /// before any worker starts.
    pub fn preflight(&self, action: SafetyAction) -> Result<(), String> {
        self.clear_lost();
        self.validate(action)
    }

    /// Per-action check used immediately before each OS input call. Also records the
    /// first failure so a hold loop that notices it reports a failure, not a stop.
    pub fn check(&self, action: SafetyAction) -> Result<(), String> {
        match self.validate(action) {
            Ok(()) => Ok(()),
            Err(message) => {
                self.record_lost(&message);
                Err(message)
            }
        }
    }

    /// During a held key or button: identity and foreground only.
    pub fn check_hold(&self) -> Result<(), String> {
        self.check(SafetyAction::Key)
    }

    fn validate(&self, action: SafetyAction) -> Result<(), String> {
        let target = self
            .inner
            .target
            .lock()
            .expect("target lock poisoned")
            .clone();
        let Some(target) = target else {
            if matches!(action, SafetyAction::Coordinate(spec) if spec.mode == CoordinateMode::Window)
            {
                return Err(WINDOW_TARGET_REQUIRED.to_string());
            }
            // No lock: preserve the existing unrestricted behavior exactly.
            return Ok(());
        };
        self.ensure_target(&target)?;
        match action {
            SafetyAction::Key => Ok(()),
            SafetyAction::Point(x, y) => self.check_point(&target, x, y),
            SafetyAction::Cursor => {
                let (x, y) = self.inner.probe.cursor_position().ok_or_else(|| {
                    "The cursor position could not be read, so the locked target cannot be verified."
                        .to_string()
                })?;
                self.check_point(&target, x, y).map_err(|message| {
                    if message.starts_with("The point") {
                        "The cursor is outside the locked target window. Move it inside the target or turn off target lock."
                            .to_string()
                    } else {
                        message
                    }
                })
            }
            SafetyAction::Coordinate(spec) => {
                if spec.mode == CoordinateMode::Window {
                    self.resolve_window(&target, spec)?;
                    Ok(())
                } else {
                    self.check_point(&target, spec.x, spec.y)
                }
            }
        }
    }

    /// Verifies that the selected window still exists, still has the same identity,
    /// and still owns the foreground. No focus is ever changed.
    fn ensure_target(&self, target: &Target) -> Result<(), String> {
        let probe = &self.inner.probe;
        let current = probe.identity(target.identity.hwnd);
        if current.is_none() {
            return Err(
                "The locked target window is no longer available. Select another window or turn off target lock."
                    .to_string(),
            );
        }
        if current != Some(target.identity) {
            return Err(
                "The locked window handle now belongs to a different window. Select the target again."
                    .to_string(),
            );
        }
        if probe.foreground() != Some(target.identity.hwnd) {
            return Err(format!(
                "\"{}\" is not in the foreground. Focus it and try again; target lock never changes focus for you.",
                target.title
            ));
        }
        Ok(())
    }

    /// Resolves one typed point against the current target immediately before dispatch.
    ///
    /// A screen point keeps the legacy meaning. A window point is relative to the
    /// target's client-area origin and is rejected unless a locked target is present,
    /// foreground and owns the resolved physical point. There is deliberately no
    /// absolute fallback for a missing target.
    pub fn resolve(&self, spec: CoordinateSpec) -> Result<ResolvedPoint, String> {
        let target = self
            .inner
            .target
            .lock()
            .expect("target lock poisoned")
            .clone();
        match spec.mode {
            CoordinateMode::Screen => {
                if let Some(target) = target.as_ref() {
                    self.ensure_target(target)?;
                    self.check_point(target, spec.x, spec.y)?;
                }
                Ok(ResolvedPoint {
                    mode: CoordinateMode::Screen,
                    screen_x: spec.x,
                    screen_y: spec.y,
                    client_x: None,
                    client_y: None,
                    target_title: target.map(|t| t.title),
                })
            }
            CoordinateMode::Window => {
                let Some(target) = target else {
                    return Err(WINDOW_TARGET_REQUIRED.to_string());
                };
                self.ensure_target(&target)?;
                self.resolve_window(&target, spec)
            }
        }
    }

    /// Converts one physical screen point into client coordinates for recording.
    /// Recording relative input requires the same live, foreground target the resolver
    /// uses; a point outside its client area is refused rather than clamped.
    pub fn client_point(&self, x: i32, y: i32) -> Result<(i32, i32), String> {
        let target = self
            .inner
            .target
            .lock()
            .expect("target lock poisoned")
            .clone()
            .ok_or_else(|| WINDOW_TARGET_REQUIRED.to_string())?;
        self.ensure_target(&target)?;
        let rect = self
            .inner
            .probe
            .client_rect(target.identity.hwnd)
            .ok_or_else(|| CLIENT_RECT_UNREADABLE.to_string())?;
        if rect.right <= rect.left || rect.bottom <= rect.top {
            return Err("The target window has an empty client area.".to_string());
        }
        if !rect.contains(x, y) {
            return Err(format!(
                "The cursor is outside the target's client area. Keep the pointer over \"{}\" while recording window-relative input.",
                target.title
            ));
        }
        let cx = x.checked_sub(rect.left).ok_or_else(|| {
            "The client-relative coordinate overflowed the 32-bit range.".to_string()
        })?;
        let cy = y.checked_sub(rect.top).ok_or_else(|| {
            "The client-relative coordinate overflowed the 32-bit range.".to_string()
        })?;
        Ok((cx, cy))
    }

    /// Fails closed unless a live target is selected. Used before recording relative
    /// input or previewing a relative action.
    pub fn window_target_ready(&self) -> Result<(), String> {
        let target = self
            .inner
            .target
            .lock()
            .expect("target lock poisoned")
            .clone()
            .ok_or_else(|| WINDOW_TARGET_REQUIRED.to_string())?;
        self.ensure_target(&target)
    }

    /// Verifies that the cursor is exactly where the resolver placed it, then rechecks
    /// foreground and point ownership. A window press calls the resolver again first, so
    /// geometry that changed after the move event cannot leave the press at a stale
    /// physical point.
    fn verify_cursor_at(&self, resolved: &ResolvedPoint) -> Result<(), String> {
        let (x, y) = self.inner.probe.cursor_position().ok_or_else(|| {
            "The cursor position could not be read, so the resolved point cannot be verified."
                .to_string()
        })?;
        if (x, y) != (resolved.screen_x, resolved.screen_y) {
            return Err(format!(
                "The cursor did not reach the resolved client point ({}, {}). Expected physical ({}, {}), found ({} {}). No input was sent.",
                resolved.client_x.unwrap_or_default(),
                resolved.client_y.unwrap_or_default(),
                resolved.screen_x,
                resolved.screen_y,
                x,
                y
            ));
        }
        self.check(SafetyAction::Cursor)
    }

    fn resolve_window(
        &self,
        target: &Target,
        spec: CoordinateSpec,
    ) -> Result<ResolvedPoint, String> {
        let rect = self
            .inner
            .probe
            .client_rect(target.identity.hwnd)
            .ok_or_else(|| CLIENT_RECT_UNREADABLE.to_string())?;
        if rect.right <= rect.left || rect.bottom <= rect.top {
            return Err("The target window has an empty client area.".to_string());
        }
        let screen_x = rect.left.checked_add(spec.x).ok_or_else(|| {
            "The client-relative X coordinate overflowed the physical screen range.".to_string()
        })?;
        let screen_y = rect.top.checked_add(spec.y).ok_or_else(|| {
            "The client-relative Y coordinate overflowed the physical screen range.".to_string()
        })?;
        if !rect.contains(screen_x, screen_y) {
            return Err(format!(
                "The client point ({}, {}) is outside the target's {}×{} client area.",
                spec.x,
                spec.y,
                rect.right - rect.left,
                rect.bottom - rect.top
            ));
        }
        if self.inner.probe.point_owner(screen_x, screen_y) != Some(target.identity.hwnd) {
            return Err(format!(
                "Another window covers the client point ({}, {}). Bring the target to the front or turn off target lock.",
                spec.x, spec.y
            ));
        }
        Ok(ResolvedPoint {
            mode: CoordinateMode::Window,
            screen_x,
            screen_y,
            client_x: Some(spec.x),
            client_y: Some(spec.y),
            target_title: Some(target.title.clone()),
        })
    }

    fn check_point(&self, target: &Target, x: i32, y: i32) -> Result<(), String> {
        let rect =
            self.inner.probe.rect(target.identity.hwnd).ok_or_else(|| {
                "The locked target window's position could not be read.".to_string()
            })?;
        if !rect.contains(x, y) {
            return Err(format!(
                "The point ({x}, {y}) is outside the locked target window. Move it inside the target or turn off target lock."
            ));
        }
        if self.inner.probe.point_owner(x, y) != Some(target.identity.hwnd) {
            return Err(format!(
                "Another window covers the point ({x}, {y}). Bring the target to the front or turn off target lock."
            ));
        }
        Ok(())
    }

    /// Waits until none of `keys` is physically down, or the bounded timeout expires.
    /// `cancel` is checked every poll, so Stop and Emergency Stop abort a pending start.
    /// Synthetic releases cannot satisfy this: the probe reads the user's physical state.
    pub fn wait_for_keys_released(
        &self,
        keys: &[u16],
        timeout: Duration,
        cancel: &AtomicBool,
    ) -> BarrierOutcome {
        if keys.is_empty() {
            return BarrierOutcome::Released;
        }
        let deadline = Instant::now() + timeout;
        loop {
            if cancel.load(Ordering::Relaxed) {
                return BarrierOutcome::Cancelled;
            }
            if keys.iter().all(|vk| !self.inner.probe.key_down(*vk)) {
                // Require the keys to stay up through one settle interval.
                thread::sleep(SETTLE);
                if cancel.load(Ordering::Relaxed) {
                    return BarrierOutcome::Cancelled;
                }
                if keys.iter().all(|vk| !self.inner.probe.key_down(*vk)) {
                    return BarrierOutcome::Released;
                }
            }
            if Instant::now() >= deadline {
                return BarrierOutcome::TimedOut;
            }
            thread::sleep(POLL);
        }
    }

    // ------------------------------------------------------------ guarded devices

    pub fn guard_mouse(&self, inner: Box<dyn MouseInput>) -> Box<dyn MouseInput> {
        Box::new(GuardedMouse {
            safety: self.clone(),
            inner,
            window_point: None,
        })
    }

    pub fn guard_keyboard(&self, inner: Box<dyn KeyboardInput>) -> Box<dyn KeyboardInput> {
        Box::new(GuardedKeyboard {
            safety: self.clone(),
            inner,
        })
    }

    pub fn guard_macro(&self, inner: Box<dyn MacroInput>) -> Box<dyn MacroInput> {
        Box::new(GuardedMacro {
            safety: self.clone(),
            inner,
            window_point: None,
        })
    }
}

struct GuardedMouse {
    safety: InputSafety,
    inner: Box<dyn MouseInput>,
    /// Last window-relative point this run moved to. A press re-resolves it so a window
    /// that moved between the move and the click cannot receive the click at an offset.
    window_point: Option<CoordinateSpec>,
}

impl MouseInput for GuardedMouse {
    fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
        self.safety
            .check(SafetyAction::Point(x, y))
            .map_err(InputError::Safety)?;
        self.inner.move_to(x, y)
    }

    fn move_to_coordinate(&mut self, spec: CoordinateSpec) -> Result<(), InputError> {
        let resolved = self.safety.resolve(spec).map_err(InputError::Safety)?;
        self.inner.move_to(resolved.screen_x, resolved.screen_y)?;
        self.safety
            .verify_cursor_at(&resolved)
            .map_err(InputError::Safety)?;
        self.window_point = (spec.mode == CoordinateMode::Window).then_some(spec);
        Ok(())
    }

    fn click(&mut self, button: MouseButton) -> Result<(), InputError> {
        if let Some(spec) = self.window_point {
            // Resolve and reposition immediately before the press. This closes the gap
            // where the window moved after the move event but before the button went down.
            let resolved = self.safety.resolve(spec).map_err(InputError::Safety)?;
            self.inner.move_to(resolved.screen_x, resolved.screen_y)?;
            self.safety
                .verify_cursor_at(&resolved)
                .map_err(InputError::Safety)?;
        } else {
            // Recheck the actual cursor immediately before the press: the cursor may have
            // been moved by something else, or a foreign window may now cover the point.
            self.safety
                .check(SafetyAction::Cursor)
                .map_err(InputError::Safety)?;
        }
        self.inner.click(button)
    }

    fn release(&mut self, button: MouseButton) -> Result<(), InputError> {
        // Releases are never blocked: a button this automation pressed must come up even
        // after the target disappears.
        self.inner.release(button)
    }

    fn check_hold(&self) -> Result<(), InputError> {
        self.safety.check_hold().map_err(InputError::Safety)
    }
}

struct GuardedKeyboard {
    safety: InputSafety,
    inner: Box<dyn KeyboardInput>,
}

impl KeyboardInput for GuardedKeyboard {
    fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
        self.safety
            .check(SafetyAction::Key)
            .map_err(InputError::Safety)?;
        self.inner.key_down(key)
    }

    fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
        // A key this run pressed must be released even if focus moved away. This sends a
        // release only, never a new press into the newly focused application.
        self.inner.key_up(key)
    }

    fn check_hold(&self) -> Result<(), InputError> {
        self.safety.check_hold().map_err(InputError::Safety)
    }
}

struct GuardedMacro {
    safety: InputSafety,
    inner: Box<dyn MacroInput>,
    /// Last window-relative move in this macro. A press re-resolves it so a target that
    /// moved during the event delay is still clicked at the stored client point.
    window_point: Option<CoordinateSpec>,
}

impl MacroInput for GuardedMacro {
    fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
        self.safety
            .check(SafetyAction::Point(x, y))
            .map_err(InputError::Safety)?;
        self.inner.move_to(x, y)
    }

    fn move_to_coordinate(&mut self, spec: CoordinateSpec) -> Result<(), InputError> {
        let resolved = self.safety.resolve(spec).map_err(InputError::Safety)?;
        self.inner.move_to(resolved.screen_x, resolved.screen_y)?;
        self.safety
            .verify_cursor_at(&resolved)
            .map_err(InputError::Safety)?;
        self.window_point = (spec.mode == CoordinateMode::Window).then_some(spec);
        Ok(())
    }

    fn mouse_down(&mut self, button: MouseButton) -> Result<(), InputError> {
        if let Some(spec) = self.window_point {
            let resolved = self.safety.resolve(spec).map_err(InputError::Safety)?;
            self.inner.move_to(resolved.screen_x, resolved.screen_y)?;
            self.safety
                .verify_cursor_at(&resolved)
                .map_err(InputError::Safety)?;
        } else {
            self.safety
                .check(SafetyAction::Cursor)
                .map_err(InputError::Safety)?;
        }
        self.inner.mouse_down(button)
    }

    fn mouse_up(&mut self, button: MouseButton) -> Result<(), InputError> {
        self.inner.mouse_up(button)
    }

    fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
        self.safety
            .check(SafetyAction::Key)
            .map_err(InputError::Safety)?;
        self.inner.key_down(key)
    }

    fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
        self.inner.key_up(key)
    }

    fn check_hold(&self) -> Result<(), InputError> {
        self.safety.check_hold().map_err(InputError::Safety)
    }
}

/// A non-Windows platform (or an inert test policy) has no windows to lock or key state
/// to inspect. Keeping the probe explicit avoids cfg branches in the policy.
pub struct UnsupportedProbe;

impl WindowProbe for UnsupportedProbe {
    fn foreground(&self) -> Option<i64> {
        None
    }
    fn identity(&self, _hwnd: i64) -> Option<TargetIdentity> {
        None
    }
    fn describe(&self, _identity: &TargetIdentity) -> Option<(String, String)> {
        None
    }
    fn rect(&self, _hwnd: i64) -> Option<Rect> {
        None
    }
    fn client_rect(&self, _hwnd: i64) -> Option<Rect> {
        None
    }
    fn point_owner(&self, _x: i32, _y: i32) -> Option<i64> {
        None
    }
    fn cursor_position(&self) -> Option<(i32, i32)> {
        None
    }
    fn key_down(&self, _vk: u16) -> bool {
        false
    }
    fn list_windows(&self) -> Vec<WindowDescription> {
        Vec::new()
    }
}

/// Ties a controller's status to the shared safety marker. Kept here so every tool uses
/// the same wording for a target failure.
pub fn safety_failure(safety: &InputSafety) -> Option<String> {
    safety.lost_message()
}

/// Owner label used when reporting which tool was refused.
pub fn owner_label(owner: Owner) -> &'static str {
    match owner {
        Owner::AutoClicker => "the Auto Clicker",
        Owner::KeyPresser => "the Key Presser",
        Owner::MacroRecorder => "the Macro Recorder",
        Owner::MacroPlayback => "macro playback",
        Owner::Workflow => "the Workflow Runner",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::atomic::AtomicBool;

    #[derive(Default)]
    struct FakeProbe {
        state: Mutex<FakeState>,
    }

    #[derive(Clone)]
    struct FakeState {
        foreground: Option<i64>,
        windows: HashMap<i64, (TargetIdentity, String, String, Rect)>,
        client: Rect,
        point_owner: Option<i64>,
        cursor: (i32, i32),
        keys: Vec<u16>,
    }

    impl Default for FakeState {
        fn default() -> Self {
            let identity = identity(10, 100);
            Self {
                foreground: Some(10),
                windows: HashMap::from([(
                    10,
                    (
                        identity,
                        "target.exe".into(),
                        "Target".into(),
                        Rect {
                            left: 0,
                            top: 0,
                            right: 800,
                            bottom: 600,
                        },
                    ),
                )]),
                client: Rect {
                    left: 20,
                    top: 30,
                    right: 780,
                    bottom: 570,
                },
                point_owner: Some(10),
                cursor: (400, 300),
                keys: Vec::new(),
            }
        }
    }

    fn identity(hwnd: i64, created: u64) -> TargetIdentity {
        TargetIdentity {
            hwnd,
            pid: 4242,
            process_created: created,
        }
    }

    impl WindowProbe for FakeProbe {
        fn foreground(&self) -> Option<i64> {
            self.state.lock().unwrap().foreground
        }
        fn identity(&self, hwnd: i64) -> Option<TargetIdentity> {
            if hwnd < 0 {
                return None;
            }
            self.state
                .lock()
                .unwrap()
                .windows
                .get(&hwnd)
                .map(|(id, _, _, _)| *id)
        }
        fn describe(&self, identity: &TargetIdentity) -> Option<(String, String)> {
            self.state
                .lock()
                .unwrap()
                .windows
                .get(&identity.hwnd)
                .map(|(_, p, t, _)| (p.clone(), t.clone()))
        }
        fn rect(&self, hwnd: i64) -> Option<Rect> {
            self.state
                .lock()
                .unwrap()
                .windows
                .get(&hwnd)
                .map(|(_, _, _, r)| *r)
        }
        fn client_rect(&self, hwnd: i64) -> Option<Rect> {
            if hwnd < 0 {
                return None;
            }
            self.state.lock().unwrap().windows.get(&hwnd)?;
            Some(self.state.lock().unwrap().client)
        }
        fn point_owner(&self, _x: i32, _y: i32) -> Option<i64> {
            self.state.lock().unwrap().point_owner
        }
        fn cursor_position(&self) -> Option<(i32, i32)> {
            Some(self.state.lock().unwrap().cursor)
        }
        fn key_down(&self, vk: u16) -> bool {
            self.state.lock().unwrap().keys.contains(&vk)
        }
        fn list_windows(&self) -> Vec<WindowDescription> {
            self.state
                .lock()
                .unwrap()
                .windows
                .values()
                .map(|(id, p, t, _)| WindowDescription {
                    identity: *id,
                    process_name: p.clone(),
                    title: t.clone(),
                })
                .collect()
        }
    }

    fn locked(probe: Arc<FakeProbe>) -> InputSafety {
        let safety = InputSafety::new(probe);
        safety.lock_to(10).unwrap();
        safety
    }

    #[test]
    fn unlocked_policy_accepts_everything_and_does_not_list_windows() {
        let safety = InputSafety::unlocked();
        assert!(!safety.is_locked());
        assert!(safety.preflight(SafetyAction::Key).is_ok());
        assert!(safety.check(SafetyAction::Point(-5, -5)).is_ok());
        assert!(safety.list_windows().is_empty());
    }

    #[test]
    fn locked_policy_accepts_foreground_target_and_inside_point() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe);
        assert!(safety.is_locked());
        assert!(safety.preflight(SafetyAction::Key).is_ok());
        assert!(safety.preflight(SafetyAction::Point(470, 400)).is_ok());
        assert!(safety.preflight(SafetyAction::Cursor).is_ok());
    }

    #[test]
    fn focus_loss_is_rejected_with_an_actionable_message() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        probe.state.lock().unwrap().foreground = Some(99);
        let message = safety.preflight(SafetyAction::Key).unwrap_err();
        assert!(message.contains("not in the foreground"), "{message}");
        assert!(message.contains("never changes focus"), "{message}");
    }

    #[test]
    fn a_closed_target_is_rejected_and_marked_lost() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        probe.state.lock().unwrap().windows.clear();
        let message = safety.check(SafetyAction::Key).unwrap_err();
        assert!(message.contains("no longer available"), "{message}");
        assert_eq!(safety.lost_message().as_deref(), Some(message.as_str()));
        assert!(!safety.status().target.unwrap().available);
    }

    #[test]
    fn a_reused_handle_is_rejected() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        let mut state = probe.state.lock().unwrap();
        let rect = state.windows.get(&10).unwrap().3;
        state.windows.insert(
            10,
            (identity(10, 999), "other.exe".into(), "Other".into(), rect),
        );
        drop(state);
        let message = safety.preflight(SafetyAction::Key).unwrap_err();
        assert!(message.contains("different window"), "{message}");
    }

    #[test]
    fn a_point_outside_the_target_is_rejected() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe);
        let message = safety.preflight(SafetyAction::Point(900, 300)).unwrap_err();
        assert!(message.contains("outside the locked target"), "{message}");
    }

    /// Physical coordinates are not normalised or clamped, so a window on a monitor
    /// left of or above the primary one has a negative rect. The origin edge is inside,
    /// the far edge is outside, exactly like a half-open rectangle.
    #[test]
    fn a_negative_multi_monitor_rect_uses_half_open_bounds() {
        let rect = Rect {
            left: -1920,
            top: -200,
            right: 0,
            bottom: 880,
        };
        assert!(rect.contains(-1920, -200));
        assert!(rect.contains(-1, 879));
        assert!(!rect.contains(0, 100), "right edge must be exclusive");
        assert!(!rect.contains(-100, 880), "bottom edge must be exclusive");
        assert!(!rect.contains(-1921, 0));
        assert!(!rect.contains(-100, -201));
    }

    #[test]
    fn a_negative_point_inside_the_locked_target_is_accepted() {
        let probe = Arc::new(FakeProbe::default());
        {
            let mut state = probe.state.lock().unwrap();
            let (id, name, title, _) = state.windows.get(&10).unwrap().clone();
            state.windows.insert(
                10,
                (
                    id,
                    name,
                    title,
                    Rect {
                        left: -1920,
                        top: -200,
                        right: 0,
                        bottom: 880,
                    },
                ),
            );
            state.cursor = (-100, -50);
        }
        let safety = locked(probe);
        assert!(safety.preflight(SafetyAction::Point(-100, -50)).is_ok());
        assert!(safety.preflight(SafetyAction::Cursor).is_ok());
        let message = safety.preflight(SafetyAction::Point(0, 100)).unwrap_err();
        assert!(message.contains("outside the locked target"), "{message}");
    }

    #[test]
    fn a_foreign_window_covering_the_point_is_rejected() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        probe.state.lock().unwrap().point_owner = Some(77);
        let message = safety.preflight(SafetyAction::Point(470, 400)).unwrap_err();
        assert!(message.contains("Another window covers"), "{message}");
    }

    #[test]
    fn window_coordinates_require_a_locked_target() {
        let safety = InputSafety::unlocked();
        let message = safety
            .resolve(CoordinateSpec::window(100, 100))
            .unwrap_err();
        assert!(message.contains("requires a target window"), "{message}");
    }

    #[test]
    fn window_coordinates_resolve_against_the_client_origin() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe);
        let resolved = safety
            .resolve(CoordinateSpec::window(100, 100))
            .expect("the point is inside the client area");
        assert_eq!(resolved.mode, CoordinateMode::Window);
        assert_eq!((resolved.screen_x, resolved.screen_y), (120, 130));
        assert_eq!(
            (resolved.client_x, resolved.client_y),
            (Some(100), Some(100))
        );
        assert_eq!(resolved.target_title.as_deref(), Some("Target"));
    }

    #[test]
    fn the_same_client_point_follows_a_moved_target() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        let first = safety.resolve(CoordinateSpec::window(100, 100)).unwrap();
        probe.state.lock().unwrap().client = Rect {
            left: -200,
            top: 50,
            right: 400,
            bottom: 350,
        };
        let moved = safety.resolve(CoordinateSpec::window(100, 100)).unwrap();
        assert_eq!((first.screen_x, first.screen_y), (120, 130));
        assert_eq!((moved.screen_x, moved.screen_y), (-100, 150));
        assert_eq!((moved.client_x, moved.client_y), (Some(100), Some(100)));
    }

    #[test]
    fn a_client_point_outside_the_client_area_is_rejected() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe);
        let message = safety
            .resolve(CoordinateSpec::window(800, 800))
            .unwrap_err();
        assert!(message.contains("outside the target's"), "{message}");
    }

    #[test]
    fn an_empty_or_overflowing_client_area_fails_closed() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        probe.state.lock().unwrap().client = Rect {
            left: 20,
            top: 30,
            right: 20,
            bottom: 570,
        };
        let message = safety.resolve(CoordinateSpec::window(0, 0)).unwrap_err();
        assert!(message.contains("empty client area"), "{message}");
        probe.state.lock().unwrap().client = Rect {
            left: i32::MAX - 10,
            top: 0,
            right: i32::MAX,
            bottom: 100,
        };
        let message = safety.resolve(CoordinateSpec::window(100, 0)).unwrap_err();
        assert!(message.contains("overflowed"), "{message}");
    }

    #[test]
    fn recording_converts_physical_points_to_client_offsets() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe);
        assert_eq!(safety.client_point(120, 130).unwrap(), (100, 100));
        let message = safety.client_point(5, 5).unwrap_err();
        assert!(
            message.contains("outside the target's client area"),
            "{message}"
        );
    }

    #[derive(Clone)]
    struct PointerDevice {
        probe: Arc<FakeProbe>,
        moves: Arc<Mutex<Vec<(i32, i32)>>>,
        clicks: Arc<Mutex<usize>>,
        downs: Arc<Mutex<usize>>,
    }

    impl PointerDevice {
        fn new(probe: Arc<FakeProbe>) -> Self {
            Self {
                probe,
                moves: Arc::new(Mutex::new(Vec::new())),
                clicks: Arc::new(Mutex::new(0)),
                downs: Arc::new(Mutex::new(0)),
            }
        }
    }

    impl MouseInput for PointerDevice {
        fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
            self.probe.state.lock().unwrap().cursor = (x, y);
            self.moves.lock().unwrap().push((x, y));
            Ok(())
        }
        fn click(&mut self, _: MouseButton) -> Result<(), InputError> {
            *self.clicks.lock().unwrap() += 1;
            Ok(())
        }
        fn release(&mut self, _: MouseButton) -> Result<(), InputError> {
            Ok(())
        }
    }

    impl MacroInput for PointerDevice {
        fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
            MouseInput::move_to(self, x, y)
        }
        fn mouse_down(&mut self, _: MouseButton) -> Result<(), InputError> {
            *self.downs.lock().unwrap() += 1;
            Ok(())
        }
        fn mouse_up(&mut self, _: MouseButton) -> Result<(), InputError> {
            Ok(())
        }
        fn key_down(&mut self, _: &KeyRef) -> Result<(), InputError> {
            Ok(())
        }
        fn key_up(&mut self, _: &KeyRef) -> Result<(), InputError> {
            Ok(())
        }
    }

    fn move_target_by(state: &mut FakeState, dx: i32, dy: i32) {
        state.client = Rect {
            left: state.client.left + dx,
            top: state.client.top + dy,
            right: state.client.right + dx,
            bottom: state.client.bottom + dy,
        };
        if let Some((_, _, _, rect)) = state.windows.get_mut(&10) {
            *rect = Rect {
                left: rect.left + dx,
                top: rect.top + dy,
                right: rect.right + dx,
                bottom: rect.bottom + dy,
            };
        }
    }

    #[test]
    fn a_guarded_device_moves_to_the_resolved_physical_point() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        let device = PointerDevice::new(probe);
        let moves = Arc::clone(&device.moves);
        let mut device = safety.guard_mouse(Box::new(device));
        device
            .move_to_coordinate(CoordinateSpec::window(100, 100))
            .unwrap();
        assert_eq!(*moves.lock().unwrap(), vec![(120, 130)]);
    }

    #[test]
    fn a_window_click_re_resolves_after_the_target_moves() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        let device = PointerDevice::new(probe.clone());
        let moves = Arc::clone(&device.moves);
        let clicks = Arc::clone(&device.clicks);
        let mut device = safety.guard_mouse(Box::new(device));

        device
            .move_to_coordinate(CoordinateSpec::window(100, 100))
            .unwrap();
        move_target_by(&mut probe.state.lock().unwrap(), 3, 8);
        device.click(MouseButton::Left).unwrap();

        assert_eq!(*moves.lock().unwrap(), vec![(120, 130), (123, 138)]);
        assert_eq!(*clicks.lock().unwrap(), 1);
        assert_eq!(probe.state.lock().unwrap().cursor, (123, 138));
    }

    #[test]
    fn a_window_macro_press_re_resolves_after_the_target_moves() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        let device = PointerDevice::new(probe.clone());
        let moves = Arc::clone(&device.moves);
        let downs = Arc::clone(&device.downs);
        let mut device = safety.guard_macro(Box::new(device));

        device
            .move_to_coordinate(CoordinateSpec::window(100, 100))
            .unwrap();
        move_target_by(&mut probe.state.lock().unwrap(), 3, 8);
        device.mouse_down(MouseButton::Left).unwrap();

        assert_eq!(*moves.lock().unwrap(), vec![(120, 130), (123, 138)]);
        assert_eq!(*downs.lock().unwrap(), 1);
    }

    #[test]
    fn a_pointer_that_cannot_reach_the_point_fails_closed() {
        struct Stuck;
        impl MouseInput for Stuck {
            fn move_to(&mut self, _: i32, _: i32) -> Result<(), InputError> {
                Ok(())
            }
            fn click(&mut self, _: MouseButton) -> Result<(), InputError> {
                panic!("a failed move must not click")
            }
            fn release(&mut self, _: MouseButton) -> Result<(), InputError> {
                Ok(())
            }
        }
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe);
        let mut device = safety.guard_mouse(Box::new(Stuck));
        let message = device
            .move_to_coordinate(CoordinateSpec::window(100, 100))
            .unwrap_err()
            .to_string();
        assert!(message.contains("did not reach"), "{message}");
    }

    #[test]
    fn a_cursor_outside_the_target_is_rejected_without_moving_it() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        probe.state.lock().unwrap().cursor = (900, 30);
        let message = safety.preflight(SafetyAction::Cursor).unwrap_err();
        assert!(message.contains("cursor is outside"), "{message}");
        assert_eq!(probe.state.lock().unwrap().cursor, (900, 30));
    }

    #[test]
    fn guarded_devices_block_presses_but_never_block_releases() {
        #[derive(Default)]
        struct Device {
            presses: usize,
            releases: usize,
        }
        impl KeyboardInput for Device {
            fn key_down(&mut self, _: &KeyRef) -> Result<(), InputError> {
                self.presses += 1;
                Ok(())
            }
            fn key_up(&mut self, _: &KeyRef) -> Result<(), InputError> {
                self.releases += 1;
                Ok(())
            }
        }

        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        let mut device = safety.guard_keyboard(Box::new(Device::default()));
        let key = KeyRef::Primary(crate::keyboard::combo::PrimaryKey::Char('e'));
        assert!(device.key_down(&key).is_ok());
        probe.state.lock().unwrap().foreground = Some(99);
        assert!(device.key_down(&key).is_err());
        // A release still reaches the device, so nothing is left down.
        assert!(device.key_up(&key).is_ok());
    }

    #[test]
    fn the_barrier_waits_for_every_key_and_honours_left_right_variants() {
        let probe = Arc::new(FakeProbe::default());
        let safety = InputSafety::new(probe.clone());
        let cancel = Arc::new(AtomicBool::new(false));
        // Generic Ctrl, left/right Alt and F6 are what the caller passes.
        probe.state.lock().unwrap().keys = vec![0xA2, 0x12, 0x75];
        let waiter = {
            let safety = safety.clone();
            let probe = probe.clone();
            let cancel = cancel.clone();
            std::thread::spawn(move || {
                let outcome = safety.wait_for_keys_released(
                    &[0x11, 0xA2, 0xA3, 0x12, 0xA4, 0xA5, 0x75],
                    Duration::from_millis(800),
                    &cancel,
                );
                (outcome, probe)
            })
        };
        thread::sleep(Duration::from_millis(60));
        probe.state.lock().unwrap().keys.clear();
        let (outcome, _) = waiter.join().unwrap();
        assert_eq!(outcome, BarrierOutcome::Released);
    }

    #[test]
    fn the_barrier_times_out_when_keys_stay_held() {
        let probe = Arc::new(FakeProbe::default());
        probe.state.lock().unwrap().keys = vec![0xA2];
        let safety = InputSafety::new(probe);
        let cancel = AtomicBool::new(false);
        let outcome =
            safety.wait_for_keys_released(&[0x11, 0xA2], Duration::from_millis(120), &cancel);
        assert_eq!(outcome, BarrierOutcome::TimedOut);
    }

    #[test]
    fn the_barrier_aborts_when_cancelled() {
        let probe = Arc::new(FakeProbe::default());
        probe.state.lock().unwrap().keys = vec![0xA2];
        let safety = InputSafety::new(probe);
        let cancel = Arc::new(AtomicBool::new(false));
        let waiter = {
            let safety = safety.clone();
            let cancel = cancel.clone();
            std::thread::spawn(move || {
                safety.wait_for_keys_released(&[0xA2], Duration::from_secs(2), &cancel)
            })
        };
        thread::sleep(Duration::from_millis(30));
        cancel.store(true, Ordering::Relaxed);
        assert_eq!(waiter.join().unwrap(), BarrierOutcome::Cancelled);
    }

    #[test]
    fn the_barrier_passes_immediately_when_no_shortcut_key_is_down() {
        let safety = InputSafety::new(Arc::new(FakeProbe::default()));
        let cancel = AtomicBool::new(false);
        assert_eq!(
            safety.wait_for_keys_released(&[0x11, 0x12, 0x75], Duration::from_millis(200), &cancel),
            BarrierOutcome::Released
        );
    }

    #[test]
    fn a_barrier_of_no_keys_is_released() {
        let safety = InputSafety::new(Arc::new(FakeProbe::default()));
        let cancel = AtomicBool::new(false);
        assert_eq!(
            safety.wait_for_keys_released(&[], Duration::from_millis(10), &cancel),
            BarrierOutcome::Released
        );
    }

    #[test]
    fn lock_status_reports_foreground_and_availability() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        let status = safety.status();
        assert!(status.locked);
        let target = status.target.unwrap();
        assert!(target.foreground);
        assert!(target.available);
        assert_eq!(target.process_name, "target.exe");
        probe.state.lock().unwrap().foreground = Some(1);
        assert!(!safety.status().target.unwrap().foreground);
        safety.unlock();
        assert!(!safety.is_locked());
        assert!(safety.status().target.is_none());
    }

    #[test]
    fn macro_playback_releases_a_held_key_when_focus_is_lost() {
        use crate::macros::model::{EventKind, MacroEvent};
        use crate::macros::playback::{
            run_playback, Control, MacroInput, PlaybackOutcome, PlaybackPlan,
        };

        #[derive(Clone, Default)]
        struct Log(Arc<Mutex<Vec<String>>>);

        impl MacroInput for Log {
            fn move_to(&mut self, _: i32, _: i32) -> Result<(), InputError> {
                Ok(())
            }
            fn mouse_down(&mut self, _: MouseButton) -> Result<(), InputError> {
                Ok(())
            }
            fn mouse_up(&mut self, _: MouseButton) -> Result<(), InputError> {
                Ok(())
            }
            fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
                self.0.lock().unwrap().push(format!("down {key:?}"));
                Ok(())
            }
            fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
                self.0.lock().unwrap().push(format!("up {key:?}"));
                Ok(())
            }
        }

        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe.clone());
        let log = Log::default();
        let device = safety.guard_macro(Box::new(log.clone()));
        let events = vec![
            MacroEvent::new(0, EventKind::KeyDown { key: "E".into() }),
            MacroEvent::new(1000, EventKind::KeyUp { key: "E".into() }),
        ];
        let plan = PlaybackPlan::build(&events, 1, 1.0, 0).unwrap();
        let control = Control::new(Default::default());
        control.set_safety(safety.clone());
        let handle = std::thread::spawn(move || {
            let mut device = device;
            run_playback(device.as_mut(), &plan, &control)
        });
        thread::sleep(Duration::from_millis(40));
        // Another window takes the foreground while E is held.
        probe.state.lock().unwrap().foreground = Some(99);
        let outcome = handle.join().unwrap();
        assert!(
            matches!(outcome, PlaybackOutcome::Failed { .. }),
            "expected a target failure, got {outcome:?}"
        );
        let events = log.0.lock().unwrap().clone();
        assert!(events.iter().any(|e| e.starts_with("down")), "{events:?}");
        assert!(
            events.iter().any(|e| e.starts_with("up")),
            "held key was not released: {events:?}"
        );
    }

    #[test]
    fn list_windows_reports_identity_and_foreground() {
        let probe = Arc::new(FakeProbe::default());
        let safety = InputSafety::new(probe);
        let windows = safety.list_windows();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].hwnd, 10);
        assert_eq!(windows[0].pid, 4242);
        assert!(windows[0].foreground);
        assert!(windows[0].available);
    }

    /// Bounded resolver sample. Ignored by default because it prints a measurement
    /// rather than making a timing assertion that would be flaky on a busy CI host.
    /// Run with `cargo test --lib measure_coordinate_resolution -- --ignored --nocapture`.
    #[test]
    #[ignore = "prints a latency sample; run explicitly for performance evidence"]
    fn measure_coordinate_resolution() {
        let probe = Arc::new(FakeProbe::default());
        let safety = locked(probe);
        let spec = CoordinateSpec::window(100, 100);
        let samples = 2_000usize;
        let mut micros = Vec::with_capacity(samples);
        for _ in 0..samples {
            let started = Instant::now();
            let resolved = safety.resolve(spec).unwrap();
            assert_eq!((resolved.screen_x, resolved.screen_y), (120, 130));
            micros.push(started.elapsed().as_secs_f64() * 1_000_000.0);
        }
        micros.sort_by(|a, b| a.total_cmp(b));
        let median = micros[samples / 2];
        let p95 = micros[(samples * 95) / 100];
        let max = *micros.last().unwrap();
        println!(
            "coordinate-resolution samples={samples} median_us={median:.2} p95_us={p95:.2} max_us={max:.2}"
        );
    }
}
