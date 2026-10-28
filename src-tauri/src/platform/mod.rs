//! Platform-specific input capture backends.
//!
//! Only Windows has a real implementation in this phase. Other platforms get a stub
//! that reports a clear, honest error rather than pretending recording works.

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::WindowsCapture;

#[cfg(not(windows))]
mod unsupported;
#[cfg(not(windows))]
pub use unsupported::UnsupportedCapture;
