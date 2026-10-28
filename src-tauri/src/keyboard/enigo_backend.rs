//! Keyboard input through enigo (SendInput on Windows, CoreGraphics on macOS, XTest on X11).
//! Wayland is not supported by enigo.

use super::combo::{Modifier, PrimaryKey};
use super::engine::{KeyRef, KeyboardInput};
use crate::input::InputError;
use enigo::{Direction, Enigo, Key, Keyboard, Settings};

pub(crate) fn map_modifier(m: Modifier) -> Key {
    match m {
        Modifier::Ctrl => Key::Control,
        Modifier::Alt => Key::Alt,
        Modifier::Shift => Key::Shift,
        Modifier::Meta => Key::Meta,
    }
}

pub(crate) fn map_primary(key: &PrimaryKey) -> Key {
    match key {
        PrimaryKey::Char(c) => Key::Unicode(*c),
        PrimaryKey::Space => Key::Space,
        PrimaryKey::Enter => Key::Return,
        PrimaryKey::Tab => Key::Tab,
        PrimaryKey::Escape => Key::Escape,
        PrimaryKey::Backspace => Key::Backspace,
        PrimaryKey::Delete => Key::Delete,
        PrimaryKey::Insert => Key::Insert,
        PrimaryKey::Home => Key::Home,
        PrimaryKey::End => Key::End,
        PrimaryKey::PageUp => Key::PageUp,
        PrimaryKey::PageDown => Key::PageDown,
        PrimaryKey::Up => Key::UpArrow,
        PrimaryKey::Down => Key::DownArrow,
        PrimaryKey::Left => Key::LeftArrow,
        PrimaryKey::Right => Key::RightArrow,
        PrimaryKey::Pause => Key::Pause,
        PrimaryKey::F(n) => function_key(*n),
    }
}

fn function_key(n: u8) -> Key {
    match n {
        1 => Key::F1,
        2 => Key::F2,
        3 => Key::F3,
        4 => Key::F4,
        5 => Key::F5,
        6 => Key::F6,
        7 => Key::F7,
        8 => Key::F8,
        9 => Key::F9,
        10 => Key::F10,
        11 => Key::F11,
        12 => Key::F12,
        13 => Key::F13,
        14 => Key::F14,
        15 => Key::F15,
        16 => Key::F16,
        17 => Key::F17,
        18 => Key::F18,
        19 => Key::F19,
        20 => Key::F20,
        21 => Key::F21,
        22 => Key::F22,
        23 => Key::F23,
        _ => Key::F24,
    }
}

/// Maps an engine key to the enigo key. Shared with macro playback.
pub(crate) fn to_enigo(key: &KeyRef) -> Key {
    match key {
        KeyRef::Modifier(m) => map_modifier(*m),
        KeyRef::Primary(p) => map_primary(p),
    }
}

/// Keyboard device backed by enigo. The engine guarantees matching down/up pairs.
pub struct EnigoKeyboard {
    enigo: Enigo,
}

impl EnigoKeyboard {
    pub fn new() -> Result<Self, InputError> {
        let enigo =
            Enigo::new(&Settings::default()).map_err(|e| InputError::Init(e.to_string()))?;
        Ok(Self { enigo })
    }
}

impl KeyboardInput for EnigoKeyboard {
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
