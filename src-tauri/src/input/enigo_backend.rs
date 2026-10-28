use super::{InputError, MouseInput};
use crate::clicker::config::MouseButton;
use enigo::{Button, Coordinate, Direction, Enigo, Mouse, Settings};

/// Maps a configured mouse button to the enigo button. Shared with macro playback.
pub(crate) fn map_button(button: MouseButton) -> Button {
    match button {
        MouseButton::Left => Button::Left,
        MouseButton::Right => Button::Right,
        MouseButton::Middle => Button::Middle,
    }
}

/// Mouse input using the OS-native APIs through enigo (SendInput on Windows,
/// CoreGraphics on macOS, XTest on X11). Wayland is not supported by enigo.
pub struct EnigoMouse {
    enigo: Enigo,
}

impl EnigoMouse {
    pub fn new() -> Result<Self, InputError> {
        let enigo =
            Enigo::new(&Settings::default()).map_err(|e| InputError::Init(e.to_string()))?;
        Ok(Self { enigo })
    }
}

impl MouseInput for EnigoMouse {
    fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
        self.enigo
            .move_mouse(x, y, Coordinate::Abs)
            .map_err(|e| InputError::Send(e.to_string()))
    }

    fn click(&mut self, button: MouseButton) -> Result<(), InputError> {
        self.enigo
            .button(map_button(button), Direction::Click)
            .map_err(|e| InputError::Send(e.to_string()))
    }

    fn release(&mut self, button: MouseButton) -> Result<(), InputError> {
        self.enigo
            .button(map_button(button), Direction::Release)
            .map_err(|e| InputError::Send(e.to_string()))
    }
}
