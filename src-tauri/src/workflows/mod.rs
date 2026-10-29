//! Visual workflow builder foundation: a versioned node graph, a validator that
//! resolves it into one linear plan, an executor that composes the existing input
//! engines, and a local workflow library.
//!
//! Phase 3A supports a single Start → … → End path. Branches, loops, variables and
//! triggers are deliberately absent; the schema leaves room for them.

pub mod controller;
pub mod executor;
pub mod model;
pub mod store;
pub mod validate;
