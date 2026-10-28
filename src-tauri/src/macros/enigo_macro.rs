//! Combined mouse and keyboard device for macro playback.
//!
//! Playback needs separate press and release for both device kinds, which neither
//! existing adapter exposes on its own. One enigo instance serves both, so a macro
//! cannot end up with two different input handles fighting over the same state.

use crate::clicker::config::MouseButton;
use crate::input::enigo_backend::map_button;
use crate::input::InputError;
use crate::keyboard::engine::KeyRef;
use crate::keyboard::enigo_backend::to_enigo;
use crate::macros::playback::MacroInput;
use enigo::{Coordinate, Direction, Enigo, Keyboard, Mouse, Settings};

pub struct EnigoMacroInput {
    enigo: Enigo,
}

impl EnigoMacroInput {
    pub fn new() -> Result<Self, InputError> {
        let enigo =
            Enigo::new(&Settings::default()).map_err(|e| InputError::Init(e.to_string()))?;
        Ok(Self { enigo })
    }
}

impl MacroInput for EnigoMacroInput {
    fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError> {
        self.enigo
            .move_mouse(x, y, Coordinate::Abs)
            .map_err(|e| InputError::Send(e.to_string()))
    }

    fn mouse_down(&mut self, button: MouseButton) -> Result<(), InputError> {
        self.enigo
            .button(map_button(button), Direction::Press)
            .map_err(|e| InputError::Send(e.to_string()))
    }

    fn mouse_up(&mut self, button: MouseButton) -> Result<(), InputError> {
        self.enigo
            .button(map_button(button), Direction::Release)
            .map_err(|e| InputError::Send(e.to_string()))
    }

    fn key_down(&mut self, key: &KeyRef) -> Result<(), InputError> {
        self.enigo
            .key(to_enigo(key), Direction::Press)
            .map_err(|e| InputError::Send(e.to_string()))
    }

    fn key_up(&mut self, key: &KeyRef) -> Result<(), InputError> {
        self.enigo
            .key(to_enigo(key), Direction::Release)
            .map_err(|e| InputError::Send(e.to_string()))
    }
}
