//! Windows recording backend: `WH_KEYBOARD_LL` and `WH_MOUSE_LL` low-level hooks.
//!
//! Design constraints that shaped this code:
//! - **Hook callbacks must return fast.** Windows times out a hook that takes too long
//!   (the default `LowLevelHooksTimeout` is a few hundred milliseconds) and silently
//!   drops it. The callbacks therefore do exactly three things: read the struct, skip
//!   injected input, and hand a `Copy` event to a bounded channel with `try_send`.
//!   No allocation, no logging, no locking beyond a short `try_send`.
//! - **The hook thread must pump messages.** Low-level hooks are delivered through the
//!   installing thread's message queue, so the thread installs the hooks and then sits
//!   in `GetMessageW`. Stopping posts `WM_QUIT` to that thread.
//! - **Synthetic input is skipped.** `LLKHF_INJECTED` / `LLMHF_INJECTED` mark events
//!   produced by `SendInput`, which includes this app's own playback. That is what stops
//!   a macro from recording itself.
//! - Coordinates from `MSLLHOOKSTRUCT.pt` are physical screen pixels, matching the
//!   coordinate space the app already uses for explicit positions.
//! - Keys are mapped to the same canonical names the Key Presser uses. Keys with no
//!   mapping are ignored rather than guessed at.

use crate::clicker::config::MouseButton;
use crate::macros::recorder::{CaptureEvent, CaptureSink, CapturedKind, InputCapture};
use std::cell::RefCell;
use std::io::Error;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetMessageW, PostThreadMessageW, SetWindowsHookExW,
    TranslateMessage, UnhookWindowsHookEx, KBDLLHOOKSTRUCT, MSG, MSLLHOOKSTRUCT, WH_KEYBOARD_LL,
    WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN, WM_MBUTTONUP,
    WM_MOUSEMOVE, WM_QUIT, WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
};

/// `KBDLLHOOKSTRUCT.flags` bit for synthetic keyboard input.
const LLKHF_INJECTED: u32 = 0x10;
/// `MSLLHOOKSTRUCT.flags` bit for synthetic mouse input.
const LLMHF_INJECTED: u32 = 0x01;

const LETTERS: [&str; 26] = [
    "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S",
    "T", "U", "V", "W", "X", "Y", "Z",
];
const DIGITS: [&str; 10] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
const FUNCTIONS: [&str; 24] = [
    "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "F13", "F14", "F15",
    "F16", "F17", "F18", "F19", "F20", "F21", "F22", "F23", "F24",
];

/// Maps a Windows virtual-key code to the app's canonical key name.
///
/// Left and right variants of a modifier collapse to one name, matching how the Key
/// Presser sends modifiers. Keys outside this list are not recorded.
pub fn key_name(vk: u32) -> Option<&'static str> {
    if (0x41..=0x5A).contains(&vk) {
        return Some(LETTERS[(vk - 0x41) as usize]);
    }
    if (0x30..=0x39).contains(&vk) {
        return Some(DIGITS[(vk - 0x30) as usize]);
    }
    if (0x70..=0x87).contains(&vk) {
        return Some(FUNCTIONS[(vk - 0x70) as usize]);
    }
    Some(match vk {
        0x10 | 0xA0 | 0xA1 => "Shift",
        0x11 | 0xA2 | 0xA3 => "Ctrl",
        0x12 | 0xA4 | 0xA5 => "Alt",
        0x5B | 0x5C => "Meta",
        0x20 => "Space",
        0x0D => "Enter",
        0x09 => "Tab",
        0x1B => "Escape",
        0x08 => "Backspace",
        0x2E => "Delete",
        0x2D => "Insert",
        0x24 => "Home",
        0x23 => "End",
        0x21 => "PageUp",
        0x22 => "PageDown",
        0x26 => "Up",
        0x28 => "Down",
        0x25 => "Left",
        0x27 => "Right",
        0x13 => "Pause",
        _ => return None,
    })
}

struct HookState {
    sink: CaptureSink,
    /// Test-only, see [`accept_injected_input`].
    accept_injected: bool,
}

thread_local! {
    /// Set on the hook thread before the hooks are installed, cleared after they are
    /// removed. Hooks installed by this thread are called on this thread, so a
    /// thread-local is enough and no global state is needed.
    static HOOK: RefCell<Option<HookState>> = const { RefCell::new(None) };
}

/// Whether the test-only `UDA_TEST_RECORD_INJECTED=1` flag is set.
///
/// Windows marks every event produced by `SendInput`/`mouse_event` as injected,
/// including those from another process, so a machine with no physical mouse or
/// keyboard cannot otherwise exercise the recorder end to end. The flag is read only
/// here, only for capture, and is never set by the application itself; a normal run
/// always ignores synthetic input, which is what stops playback from recording itself.
fn accept_injected_input() -> bool {
    std::env::var("UDA_TEST_RECORD_INJECTED")
        .map(|v| v == "1")
        .unwrap_or(false)
}

fn deliver(kind: CapturedKind) {
    let at = Instant::now();
    HOOK.with(|slot| {
        if let Some(state) = slot.borrow().as_ref() {
            // Never waits: a full buffer is counted, not a blocked input hook.
            state.sink.offer(CaptureEvent { at, kind });
        }
    });
}

/// True when this event should be dropped because it is synthetic.
fn skip_injected(injected: bool) -> bool {
    injected
        && !HOOK.with(|slot| {
            slot.borrow()
                .as_ref()
                .map(|state| state.accept_injected)
                .unwrap_or(false)
        })
}

unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let info = &*(lparam as *const KBDLLHOOKSTRUCT);
        if !skip_injected(info.flags & LLKHF_INJECTED != 0) {
            if let Some(key) = key_name(info.vkCode) {
                match wparam as u32 {
                    WM_KEYDOWN | WM_SYSKEYDOWN => deliver(CapturedKind::KeyDown { key }),
                    WM_KEYUP | WM_SYSKEYUP => deliver(CapturedKind::KeyUp { key }),
                    _ => {}
                }
            }
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}

unsafe extern "system" fn mouse_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let info = &*(lparam as *const MSLLHOOKSTRUCT);
        if !skip_injected(info.flags & LLMHF_INJECTED != 0) {
            let kind = match wparam as u32 {
                WM_MOUSEMOVE => Some(CapturedKind::MouseMove {
                    x: info.pt.x,
                    y: info.pt.y,
                }),
                WM_LBUTTONDOWN => Some(CapturedKind::MouseDown {
                    button: MouseButton::Left,
                }),
                WM_LBUTTONUP => Some(CapturedKind::MouseUp {
                    button: MouseButton::Left,
                }),
                WM_RBUTTONDOWN => Some(CapturedKind::MouseDown {
                    button: MouseButton::Right,
                }),
                WM_RBUTTONUP => Some(CapturedKind::MouseUp {
                    button: MouseButton::Right,
                }),
                WM_MBUTTONDOWN => Some(CapturedKind::MouseDown {
                    button: MouseButton::Middle,
                }),
                WM_MBUTTONUP => Some(CapturedKind::MouseUp {
                    button: MouseButton::Middle,
                }),
                _ => None,
            };
            if let Some(kind) = kind {
                deliver(kind);
            }
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}

/// Windows capture backend. Owns one hook thread for the whole session.
pub struct WindowsCapture {
    stop: Arc<AtomicBool>,
    thread_id: Arc<AtomicU32>,
    handle: Option<JoinHandle<()>>,
}

impl Default for WindowsCapture {
    fn default() -> Self {
        Self::new()
    }
}

impl WindowsCapture {
    pub fn new() -> Self {
        Self {
            stop: Arc::new(AtomicBool::new(false)),
            thread_id: Arc::new(AtomicU32::new(0)),
            handle: None,
        }
    }
}

impl InputCapture for WindowsCapture {
    fn start(&mut self, sink: CaptureSink, record_keys: bool) -> Result<(), String> {
        if self.handle.is_some() {
            return Err("The input hooks are already installed.".into());
        }
        self.stop.store(false, Ordering::SeqCst);
        let stop = Arc::clone(&self.stop);
        let thread_id = Arc::clone(&self.thread_id);
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();

        let handle = thread::Builder::new()
            .name("macro-hook".into())
            .spawn(move || {
                let id = unsafe { GetCurrentThreadId() };
                thread_id.store(id, Ordering::SeqCst);
                let accept_injected = accept_injected_input();
                if accept_injected {
                    eprintln!(
                        "recorder: UDA_TEST_RECORD_INJECTED=1, accepting synthetic input for testing"
                    );
                }
                HOOK.with(|slot| {
                    *slot.borrow_mut() = Some(HookState {
                        sink,
                        accept_injected,
                    })
                });

                // A null module handle is required for a hook procedure that lives in
                // the executable rather than a DLL.
                let keyboard = if record_keys {
                    unsafe {
                        SetWindowsHookExW(
                            WH_KEYBOARD_LL,
                            Some(keyboard_proc),
                            std::ptr::null_mut(),
                            0,
                        )
                    }
                } else {
                    std::ptr::null_mut()
                };
                let mouse = unsafe {
                    SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), std::ptr::null_mut(), 0)
                };

                if mouse.is_null() || (record_keys && keyboard.is_null()) {
                    let error = Error::last_os_error();
                    if !mouse.is_null() {
                        unsafe { UnhookWindowsHookEx(mouse) };
                    }
                    if !keyboard.is_null() {
                        unsafe { UnhookWindowsHookEx(keyboard) };
                    }
                    HOOK.with(|slot| *slot.borrow_mut() = None);
                    let _ = ready_tx.send(Err(format!(
                        "Windows refused to install the input hook ({error}). \
                         Another program may be blocking input hooks."
                    )));
                    return;
                }
                let _ = ready_tx.send(Ok(()));

                // Pump messages until stop posts WM_QUIT. Low-level hooks are delivered
                // through this queue, so this loop is what keeps them alive.
                let mut msg: MSG = unsafe { std::mem::zeroed() };
                loop {
                    let result = unsafe { GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) };
                    if result <= 0 {
                        break;
                    }
                    unsafe {
                        TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                    if stop.load(Ordering::Relaxed) {
                        break;
                    }
                }

                unsafe {
                    if !keyboard.is_null() {
                        UnhookWindowsHookEx(keyboard);
                    }
                    if !mouse.is_null() {
                        UnhookWindowsHookEx(mouse);
                    }
                }
                HOOK.with(|slot| *slot.borrow_mut() = None);
            })
            .map_err(|e| format!("Could not start the input hook thread: {e}"))?;
        self.handle = Some(handle);

        match ready_rx.recv_timeout(Duration::from_secs(3)) {
            Ok(Ok(())) => Ok(()),
            Ok(Err(message)) => {
                if let Some(handle) = self.handle.take() {
                    let _ = handle.join();
                }
                Err(message)
            }
            Err(_) => {
                // Do not leave a hook thread behind if the handshake never arrived.
                self.stop();
                Err("The input hook did not start in time.".into())
            }
        }
    }

    fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let id = self.thread_id.load(Ordering::SeqCst);
        if id != 0 {
            unsafe {
                PostThreadMessageW(id, WM_QUIT, 0, 0);
            }
        }
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
        self.thread_id.store(0, Ordering::SeqCst);
    }
}

impl Drop for WindowsCapture {
    fn drop(&mut self) {
        // Never leave a global input hook installed after the recorder is gone.
        if self.handle.is_some() {
            self.stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_letters_digits_and_function_keys() {
        assert_eq!(key_name(0x41), Some("A"));
        assert_eq!(key_name(0x5A), Some("Z"));
        assert_eq!(key_name(0x30), Some("0"));
        assert_eq!(key_name(0x39), Some("9"));
        assert_eq!(key_name(0x70), Some("F1"));
        assert_eq!(key_name(0x87), Some("F24"));
    }

    #[test]
    fn collapses_left_and_right_modifiers() {
        assert_eq!(key_name(0xA0), Some("Shift"));
        assert_eq!(key_name(0xA1), Some("Shift"));
        assert_eq!(key_name(0x11), Some("Ctrl"));
        assert_eq!(key_name(0xA4), Some("Alt"));
        assert_eq!(key_name(0x5B), Some("Meta"));
    }

    #[test]
    fn maps_named_keys_and_ignores_everything_else() {
        assert_eq!(key_name(0x20), Some("Space"));
        assert_eq!(key_name(0x0D), Some("Enter"));
        assert_eq!(key_name(0x1B), Some("Escape"));
        assert_eq!(key_name(0x26), Some("Up"));
        // Media keys, layout-specific keys and AltGr characters are not recorded.
        assert_eq!(key_name(0xB0), None);
        assert_eq!(key_name(0xA6), None);
        assert_eq!(key_name(0xE2), None);
    }

    #[test]
    fn synthetic_input_is_skipped_unless_the_test_flag_is_set() {
        // Outside a hook thread there is no state, so injected input is skipped.
        assert!(skip_injected(true));
        assert!(!skip_injected(false));

        let (tx, _rx) = mpsc::sync_channel(4);
        let sink = CaptureSink::new(tx, Arc::new(std::sync::atomic::AtomicU64::new(0)));
        HOOK.with(|slot| {
            *slot.borrow_mut() = Some(HookState {
                sink,
                accept_injected: true,
            })
        });
        // The test-only flag lets the harness feed synthetic events through the hook.
        assert!(!skip_injected(true));
        HOOK.with(|slot| *slot.borrow_mut() = None);
        assert!(skip_injected(true));
    }

    #[test]
    fn every_mapped_name_parses_as_a_macro_key() {
        let mut codes: Vec<u32> = (0x30..=0x39)
            .chain(0x41..=0x5A)
            .chain(0x70..=0x87)
            .collect();
        codes.extend([
            0x10, 0x11, 0x12, 0x5B, 0x20, 0x0D, 0x09, 0x1B, 0x08, 0x2E, 0x2D, 0x24, 0x23, 0x21,
            0x22, 0x26, 0x28, 0x25, 0x27, 0x13,
        ]);
        for code in codes {
            let name = key_name(code).unwrap_or_else(|| panic!("no name for {code:#x}"));
            crate::macros::validate::parse_key_name(name)
                .unwrap_or_else(|e| panic!("{name} does not parse: {e}"));
        }
    }
}
