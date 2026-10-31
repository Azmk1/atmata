//! Windows implementation of [`WindowProbe`]. All coordinates are physical screen
//! pixels: the application is DPI-aware, so GetWindowRect and GetCursorPos agree with the
//! coordinates enigo injects.

use super::safety::{Rect, TargetIdentity, WindowDescription, WindowProbe};
use windows_sys::Win32::Foundation::{CloseHandle, BOOL, FILETIME, HWND, LPARAM, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
use windows_sys::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetAncestor, GetClassNameW, GetClientRect, GetCursorPos, GetForegroundWindow,
    GetWindowRect, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsWindow,
    IsWindowVisible, WindowFromPoint, GA_ROOT,
};

pub struct SystemProbe;

impl SystemProbe {
    pub fn new() -> Self {
        Self
    }
}

impl Default for SystemProbe {
    fn default() -> Self {
        Self::new()
    }
}

fn hwnd_value(hwnd: HWND) -> i64 {
    hwnd as isize as i64
}

fn process_creation(pid: u32) -> Option<u64> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut creation = FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let mut exit = creation;
        let mut kernel = creation;
        let mut user = creation;
        let ok = GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user);
        CloseHandle(handle);
        if ok == 0 {
            return None;
        }
        Some(((creation.dwHighDateTime as u64) << 32) | creation.dwLowDateTime as u64)
    }
}

fn process_name(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buffer = [0u16; 1024];
        let mut length = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buffer.as_mut_ptr(), &mut length);
        CloseHandle(handle);
        if ok == 0 {
            return None;
        }
        let path = String::from_utf16_lossy(&buffer[..length as usize]);
        Some(
            path.rsplit(['\\', '/'])
                .next()
                .filter(|name| !name.is_empty())
                .unwrap_or(&path)
                .to_string(),
        )
    }
}

fn identity_of(hwnd: HWND) -> Option<TargetIdentity> {
    if hwnd.is_null() {
        return None;
    }
    unsafe {
        if IsWindow(hwnd) == 0 {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return None;
        }
        // A window that cannot identify its process (protected/system UI) is not a safe
        // automation target and is never offered.
        let created = process_creation(pid)?;
        Some(TargetIdentity {
            hwnd: hwnd_value(hwnd),
            pid,
            process_created: created,
        })
    }
}

fn class_of(hwnd: HWND) -> String {
    let mut buffer = [0u16; 256];
    let copied = unsafe { GetClassNameW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32) };
    if copied <= 0 {
        String::new()
    } else {
        String::from_utf16_lossy(&buffer[..copied as usize])
    }
}

fn title_of(hwnd: i64) -> Option<String> {
    let hwnd = hwnd as isize as HWND;
    unsafe {
        let length = GetWindowTextLengthW(hwnd);
        if length <= 0 {
            return None;
        }
        let mut buffer = vec![0u16; length as usize + 1];
        let copied = GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32);
        if copied <= 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buffer[..copied as usize]))
    }
}

unsafe extern "system" fn collect_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let list = &mut *(lparam as *mut Vec<WindowDescription>);
    if IsWindowVisible(hwnd) == 0 {
        return 1;
    }
    let Some(identity) = identity_of(hwnd) else {
        return 1;
    };
    if identity.pid == std::process::id() {
        return 1;
    }
    let Some(title) = title_of(identity.hwnd) else {
        return 1;
    };
    let Some(name) = process_name(identity.pid) else {
        return 1;
    };
    // Shell and IME windows are technically visible but cannot be an automation target
    // in any useful sense. Keeping them out makes the picker about real applications.
    let class = class_of(hwnd);
    if matches!(
        class.as_str(),
        "Progman" | "WorkerW" | "Shell_TrayWnd" | "SysShadow" | "ForegroundStaging"
    ) || name.eq_ignore_ascii_case("TextInputHost.exe")
    {
        return 1;
    }
    list.push(WindowDescription {
        identity,
        process_name: name,
        title,
    });
    1
}

impl WindowProbe for SystemProbe {
    fn foreground(&self) -> Option<i64> {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() {
                None
            } else {
                Some(hwnd_value(hwnd))
            }
        }
    }

    fn identity(&self, hwnd: i64) -> Option<TargetIdentity> {
        identity_of(hwnd as isize as HWND)
    }

    fn describe(&self, identity: &TargetIdentity) -> Option<(String, String)> {
        if identity_of(identity.hwnd as isize as HWND)? != *identity {
            return None;
        }
        Some((
            process_name(identity.pid).unwrap_or_else(|| "unknown".into()),
            title_of(identity.hwnd).unwrap_or_default(),
        ))
    }

    fn rect(&self, hwnd: i64) -> Option<Rect> {
        unsafe {
            let mut rect = std::mem::zeroed();
            if GetWindowRect(hwnd as isize as HWND, &mut rect) == 0 {
                return None;
            }
            Some(Rect {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
            })
        }
    }

    fn client_rect(&self, hwnd: i64) -> Option<Rect> {
        unsafe {
            let hwnd = hwnd as isize as HWND;
            let mut client = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if GetClientRect(hwnd, &mut client) == 0 {
                return None;
            }
            let mut origin = POINT { x: 0, y: 0 };
            if ClientToScreen(hwnd, &mut origin) == 0 {
                return None;
            }
            let mut far = POINT {
                x: client.right,
                y: client.bottom,
            };
            if ClientToScreen(hwnd, &mut far) == 0 {
                return None;
            }
            Some(Rect {
                left: origin.x,
                top: origin.y,
                right: far.x,
                bottom: far.y,
            })
        }
    }

    fn point_owner(&self, x: i32, y: i32) -> Option<i64> {
        unsafe {
            let point = POINT { x, y };
            let window = WindowFromPoint(point);
            if window.is_null() {
                return None;
            }
            let root = GetAncestor(window, GA_ROOT);
            let owner = if root.is_null() { window } else { root };
            Some(hwnd_value(owner))
        }
    }

    fn cursor_position(&self) -> Option<(i32, i32)> {
        unsafe {
            let mut point = POINT { x: 0, y: 0 };
            if GetCursorPos(&mut point) == 0 {
                None
            } else {
                Some((point.x, point.y))
            }
        }
    }

    fn key_down(&self, vk: u16) -> bool {
        // High bit set means the key is currently down. GetAsyncKeyState reports the
        // user's physical state; a synthetic release does not prove the user let go.
        unsafe { (GetAsyncKeyState(vk as i32) as u16 & 0x8000) != 0 }
    }

    fn list_windows(&self) -> Vec<WindowDescription> {
        let mut list: Vec<WindowDescription> = Vec::new();
        unsafe {
            EnumWindows(
                Some(collect_window),
                &mut list as *mut Vec<WindowDescription> as LPARAM,
            );
        }
        list.sort_by(|a, b| {
            a.title
                .to_lowercase()
                .cmp(&b.title.to_lowercase())
                .then(a.identity.hwnd.cmp(&b.identity.hwnd))
        });
        list
    }
}
