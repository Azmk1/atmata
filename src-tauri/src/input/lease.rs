//! Exclusive foreground-input lease. Only one automation may send synthetic
//! input at a time. Acquisition never blocks: a conflicting request is rejected
//! with a message naming the current owner. The lease is released when its guard
//! is dropped, so completion, cancellation, failure and panic all release it.

use serde::Serialize;
use std::sync::{Arc, Mutex};

/// Which automation holds the lease.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Owner {
    AutoClicker,
    KeyPresser,
    MacroRecorder,
    MacroPlayback,
    Workflow,
}

impl Owner {
    fn label(self) -> &'static str {
        match self {
            Owner::AutoClicker => "the Auto Clicker",
            Owner::KeyPresser => "the Key Presser",
            Owner::MacroRecorder => "the Macro Recorder",
            Owner::MacroPlayback => "macro playback",
            Owner::Workflow => "the Workflow Runner",
        }
    }

    /// What the owner is doing, so the conflict reads naturally for every owner type.
    fn activity(self) -> &'static str {
        match self {
            Owner::AutoClicker | Owner::KeyPresser => "sending input",
            Owner::MacroRecorder => "recording input",
            Owner::MacroPlayback => "playing back a macro",
            Owner::Workflow => "running a workflow",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{} is already {}. Stop it before starting {}.", .current.label(), .current.activity(), .requested.label())]
pub struct LeaseConflict {
    pub current: Owner,
    pub requested: Owner,
}

/// Shared handle. Clone it into each controller; all clones see the same lease.
#[derive(Clone, Default)]
pub struct InputLease {
    owner: Arc<Mutex<Option<Owner>>>,
}

/// Held while an automation owns input. Dropping it releases the lease.
pub struct LeaseGuard {
    owner_slot: Arc<Mutex<Option<Owner>>>,
    owner: Owner,
}

impl InputLease {
    pub fn new() -> Self {
        Self::default()
    }

    /// Tries to take the lease. Never blocks beyond the short mutex hold.
    pub fn acquire(&self, requested: Owner) -> Result<LeaseGuard, LeaseConflict> {
        let mut slot = self.owner.lock().expect("lease lock poisoned");
        match *slot {
            // Same owner asking again is still a conflict: it already holds the lease.
            Some(current) => Err(LeaseConflict { current, requested }),
            None => {
                *slot = Some(requested);
                Ok(LeaseGuard {
                    owner_slot: Arc::clone(&self.owner),
                    owner: requested,
                })
            }
        }
    }

    /// The current holder, if any. Used for status display only.
    pub fn current(&self) -> Option<Owner> {
        *self.owner.lock().expect("lease lock poisoned")
    }
}

impl std::fmt::Debug for LeaseGuard {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LeaseGuard")
            .field("owner", &self.owner)
            .finish()
    }
}

impl LeaseGuard {
    pub fn owner(&self) -> Owner {
        self.owner
    }
}

impl Drop for LeaseGuard {
    fn drop(&mut self) {
        // Clear only if we still own it, so a stale guard can never free someone else's lease.
        let mut slot = match self.owner_slot.lock() {
            Ok(s) => s,
            Err(poisoned) => poisoned.into_inner(),
        };
        if *slot == Some(self.owner) {
            *slot = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_acquire_succeeds_and_reports_owner() {
        let lease = InputLease::new();
        let guard = lease.acquire(Owner::AutoClicker).unwrap();
        assert_eq!(guard.owner(), Owner::AutoClicker);
        assert_eq!(lease.current(), Some(Owner::AutoClicker));
    }

    #[test]
    fn conflicting_owner_is_rejected_with_clear_error() {
        let lease = InputLease::new();
        let _guard = lease.acquire(Owner::AutoClicker).unwrap();
        let err = lease.acquire(Owner::KeyPresser).unwrap_err();
        assert_eq!(err.current, Owner::AutoClicker);
        assert_eq!(err.requested, Owner::KeyPresser);
        assert!(err
            .to_string()
            .contains("the Auto Clicker is already sending input"));
    }

    #[test]
    fn dropping_guard_releases_lease() {
        let lease = InputLease::new();
        {
            let _guard = lease.acquire(Owner::KeyPresser).unwrap();
        }
        assert_eq!(lease.current(), None);
        assert!(lease.acquire(Owner::AutoClicker).is_ok());
    }

    #[test]
    fn same_owner_cannot_acquire_twice() {
        let lease = InputLease::new();
        let _guard = lease.acquire(Owner::AutoClicker).unwrap();
        assert!(lease.acquire(Owner::AutoClicker).is_err());
    }

    #[test]
    fn recorder_and_playback_conflicts_read_naturally() {
        let lease = InputLease::new();
        let guard = lease.acquire(Owner::MacroRecorder).unwrap();
        let err = lease.acquire(Owner::MacroPlayback).unwrap_err().to_string();
        assert_eq!(
            err,
            "the Macro Recorder is already recording input. Stop it before starting macro playback."
        );
        drop(guard);
        let guard = lease.acquire(Owner::MacroPlayback).unwrap();
        let err = lease.acquire(Owner::AutoClicker).unwrap_err().to_string();
        assert_eq!(
            err,
            "macro playback is already playing back a macro. Stop it before starting the Auto Clicker."
        );
        drop(guard);
    }

    #[test]
    fn a_running_workflow_blocks_every_other_tool() {
        let lease = InputLease::new();
        let _guard = lease.acquire(Owner::Workflow).unwrap();
        for requested in [
            Owner::AutoClicker,
            Owner::KeyPresser,
            Owner::MacroRecorder,
            Owner::MacroPlayback,
        ] {
            let err = lease.acquire(requested).unwrap_err().to_string();
            assert!(
                err.contains("the Workflow Runner is already running a workflow"),
                "{err}"
            );
        }
    }

    #[test]
    fn a_workflow_cannot_start_over_another_tool() {
        let lease = InputLease::new();
        let _guard = lease.acquire(Owner::MacroPlayback).unwrap();
        let err = lease.acquire(Owner::Workflow).unwrap_err().to_string();
        assert_eq!(
            err,
            "macro playback is already playing back a macro. Stop it before starting the Workflow Runner."
        );
    }

    #[test]
    fn owner_names_are_stable_for_diagnostics() {
        assert_eq!(
            serde_json::to_string(&Owner::AutoClicker).unwrap(),
            "\"autoclicker\""
        );
        assert_eq!(
            serde_json::to_string(&Owner::KeyPresser).unwrap(),
            "\"keypresser\""
        );
        assert_eq!(
            serde_json::to_string(&Owner::MacroRecorder).unwrap(),
            "\"macrorecorder\""
        );
        assert_eq!(
            serde_json::to_string(&Owner::MacroPlayback).unwrap(),
            "\"macroplayback\""
        );
        assert_eq!(
            serde_json::to_string(&Owner::Workflow).unwrap(),
            "\"workflow\""
        );
    }

    #[test]
    fn lease_is_released_when_worker_panics() {
        let lease = InputLease::new();
        let moved = lease.clone();
        let handle = std::thread::spawn(move || {
            let _guard = moved.acquire(Owner::KeyPresser).unwrap();
            panic!("simulated failure");
        });
        assert!(handle.join().is_err());
        assert_eq!(lease.current(), None);
    }
}
