//! Macro recording, storage and playback (Phase 2B).
//!
//! A macro is structured data: an ordered list of typed events, each carrying the
//! elapsed time since the previous event. Nothing in a macro is executable, and no
//! file format here can express branches, loops or variables.

pub mod controller;
pub mod enigo_macro;
pub mod model;
pub mod playback;
pub mod recorder;
pub mod store;
pub mod validate;
