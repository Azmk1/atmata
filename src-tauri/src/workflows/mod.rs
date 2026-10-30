//! Visual workflow builder foundation: a versioned node graph, a validator that
//! resolves it into a cursor program, an executor that composes the existing input
//! engines, and a local workflow library.
//!
//! Schema 2 supports typed variables, conditions and structured bounded loops.
//! Triggers are deliberately absent; workflow files remain data, not scripts.

pub mod controller;
pub mod executor;
pub mod model;
pub mod store;
pub mod validate;
