//! Platform-neutral input abstraction. The execution engine only talks to
//! [`MouseInput`]; the enigo-backed implementation lives in `enigo_backend`.
//!
//! [`safety`] sits in front of every device and enforces the shortcut-release barrier and
//! the optional target-window lock.

use crate::clicker::config::MouseButton;
use coordinates::CoordinateSpec;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum InputError {
    #[error("Could not initialise OS input: {0}")]
    Init(String),
    #[error("Could not send mouse input: {0}")]
    Send(String),
    /// Refused by the input-safety layer. The message is already actionable.
    #[error("{0}")]
    Safety(String),
}

pub trait MouseInput: Send {
    /// Moves the cursor to absolute screen coordinates.
    fn move_to(&mut self, x: i32, y: i32) -> Result<(), InputError>;
    /// Resolves a typed point and moves there. Unlocked devices and test fakes treat
    /// every mode as its raw coordinates; the guarded device performs the real check.
    fn move_to_coordinate(&mut self, spec: CoordinateSpec) -> Result<(), InputError> {
        self.move_to(spec.x, spec.y)
    }
    /// Sends a complete press-and-release of one button.
    fn click(&mut self, button: MouseButton) -> Result<(), InputError>;
    /// Releases a button in case a press was sent without its release.
    fn release(&mut self, button: MouseButton) -> Result<(), InputError>;
    /// Checked during start delays and intervals, so a locked run notices a lost
    /// target before the next click. Fakes and unlocked devices accept by default.
    fn check_hold(&self) -> Result<(), InputError> {
        Ok(())
    }
}

pub mod coordinates;
pub mod enigo_backend;
pub mod lease;
pub mod safety;
#[cfg(windows)]
mod windows_probe;

#[cfg(windows)]
pub use windows_probe::SystemProbe;

/// The real probe on this platform. Without Windows there is no window or physical key
/// state to inspect, so locking is never offered.
pub fn default_probe() -> std::sync::Arc<dyn safety::WindowProbe> {
    #[cfg(windows)]
    {
        std::sync::Arc::new(SystemProbe::new())
    }
    #[cfg(not(windows))]
    {
        std::sync::Arc::new(safety::UnsupportedProbe)
    }
}
