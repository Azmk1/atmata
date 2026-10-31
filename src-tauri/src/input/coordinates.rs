//! Shared mouse-coordinate model.
//!
//! Existing automations store physical desktop pixels. Window-relative automations
//! store an offset inside the target window's client area and are converted to physical
//! pixels immediately before input is sent. The conversion itself lives in
//! [`crate::input::safety::InputSafety`], next to the target and foreground checks, so
//! every tool uses one policy instead of three slightly different ones.

use serde::{Deserialize, Serialize};

/// How a stored mouse point is interpreted.
///
/// `Screen` is the legacy behaviour and the default for every old document. `Window`
/// is relative to the selected target window's client-area origin. The current cursor
/// is deliberately not a stored mode: it is an Auto Clicker start option only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CoordinateMode {
    #[default]
    Screen,
    Window,
}

impl CoordinateMode {
    /// Used by serde attributes so existing screen documents keep their old JSON.
    pub fn is_screen(&self) -> bool {
        *self == CoordinateMode::Screen
    }

    pub fn label(self) -> &'static str {
        match self {
            CoordinateMode::Screen => "screen",
            CoordinateMode::Window => "window",
        }
    }
}

/// A point plus the space it belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoordinateSpec {
    #[serde(default)]
    pub mode: CoordinateMode,
    pub x: i32,
    pub y: i32,
}

impl CoordinateSpec {
    pub fn screen(x: i32, y: i32) -> Self {
        Self {
            mode: CoordinateMode::Screen,
            x,
            y,
        }
    }

    pub fn window(x: i32, y: i32) -> Self {
        Self {
            mode: CoordinateMode::Window,
            x,
            y,
        }
    }
}

/// Stable-enough description of the window a macro was recorded against. The HWND is
/// session-only; the process id and creation time make a reused handle detectable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedWindow {
    pub hwnd: i64,
    pub pid: u32,
    pub process_created: u64,
    pub process_name: String,
    pub title: String,
}

impl RecordedWindow {
    pub fn matches(&self, hwnd: i64, pid: u32, process_created: u64) -> bool {
        self.hwnd == hwnd && self.pid == pid && self.process_created == process_created
    }

    pub fn display_name(&self) -> String {
        if self.title.trim().is_empty() {
            self.process_name.clone()
        } else {
            self.title.clone()
        }
    }
}

/// A point after safety validation. `client` is absent when the point is not inside
/// the current target or when no target is locked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedPoint {
    pub mode: CoordinateMode,
    pub screen_x: i32,
    pub screen_y: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_x: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_y: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_title: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_json_defaults_to_screen() {
        let spec: CoordinateSpec =
            serde_json::from_str(r#"{"mode":"screen","x":10,"y":20}"#).unwrap();
        assert_eq!(spec, CoordinateSpec::screen(10, 20));
        let legacy: CoordinateSpec = serde_json::from_str(r#"{"x":10,"y":20}"#).unwrap();
        assert_eq!(legacy, CoordinateSpec::screen(10, 20));
    }

    #[test]
    fn window_mode_round_trips_in_camel_case() {
        let text = serde_json::to_string(&CoordinateSpec::window(-4, 7)).unwrap();
        assert_eq!(text, r#"{"mode":"window","x":-4,"y":7}"#);
    }
}
