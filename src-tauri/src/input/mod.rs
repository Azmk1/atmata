//! Platform-neutral input abstraction. The execution engine only talks to
//! [`MouseInput`]; the enigo-backed implementation lives in `enigo_backend`.

use crate::clicker::config::MouseButton;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum InputError {
    #[error("Could not initialise OS input: {0}")]
    Init(String),
    #[error("Could not send mouse input: {0}")]
    Send(String),
}

pub trait MouseInput: Send {
    /// Moves the cursor to absolute screen coordinates.
    fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError>;
    /// Sends a complete press-and-release of one button.
    fn click(&mut self, button: MouseButton) -> Result<(), InputError>;
    /// Releases a button in case a press was sent without its release.
    fn release(&mut self, button: MouseButton) -> Result<(), InputError>;
}

pub mod enigo_backend;
pub mod lease;
