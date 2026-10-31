//! Start/Stop/Toggle semantics shared by every global shortcut.
//!
//! Shortcut callbacks must never simulate a click on the app's own buttons, so they
//! call the same controllers the UI does. This module holds the decision logic in one
//! place: Start only starts an idle tool, Stop only stops an active one, and Toggle is
//! exactly "stop if active, otherwise start". A repeated Start therefore cannot create
//! a second session, and a Stop on an idle tool cannot start anything.
//!
//! Selection helpers resolve the saved macro/workflow ids from settings. They never
//! fall back to "whatever was opened last": a missing selection is an error the UI can
//! show.

use crate::macros::model::MacroDocument;
use crate::macros::store::MacroStore;
use crate::workflows::model::WorkflowDocument;
use crate::workflows::store::WorkflowStore;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShortcutAction {
    Start,
    Stop,
    Toggle,
}

/// What a shortcut needs from an automation controller.
pub trait ShortcutTarget {
    fn is_active(&self) -> bool;
    fn start(&self) -> Result<(), String>;
    fn stop(&self);
}

/// Applies one shortcut. Returns `Some(result)` when it tried to start, `None` when it
/// did nothing (Start on an active tool, Stop on an idle one) or stopped.
pub fn apply<T: ShortcutTarget + ?Sized>(
    target: &T,
    action: ShortcutAction,
) -> Option<Result<(), String>> {
    match action {
        ShortcutAction::Start if !target.is_active() => Some(target.start()),
        ShortcutAction::Stop if target.is_active() => {
            target.stop();
            None
        }
        ShortcutAction::Toggle if target.is_active() => {
            target.stop();
            None
        }
        ShortcutAction::Toggle => Some(target.start()),
        _ => None,
    }
}

/// Loads exactly the macro chosen in settings. No fallback to the last opened macro.
pub fn load_selected_macro(
    store: &MacroStore,
    selection: Option<&str>,
) -> Result<MacroDocument, String> {
    let id = selection
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| {
            "No macro is selected. Choose a saved macro under Settings → Global hotkeys."
                .to_string()
        })?;
    store.load(id).map_err(|e| {
        format!(
            "The selected macro is no longer available ({e}). Choose another macro under Settings → Global hotkeys."
        )
    })
}

/// Loads exactly the workflow chosen in settings. No fallback to the last opened one.
pub fn load_selected_workflow(
    store: &WorkflowStore,
    selection: Option<&str>,
) -> Result<WorkflowDocument, String> {
    let id = selection
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .ok_or_else(|| {
            "No workflow is selected. Choose a saved workflow under Settings → Global hotkeys."
                .to_string()
        })?;
    store.load(id).map_err(|e| {
        format!(
            "The selected workflow is no longer available ({e}). Choose another workflow under Settings → Global hotkeys."
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::macros::model::{EventKind, MacroDocument, MacroEvent};
    use crate::workflows::model::WorkflowDocument;
    use std::cell::Cell;
    use std::path::PathBuf;

    #[derive(Default)]
    struct FakeTarget {
        active: Cell<bool>,
        started: Cell<u32>,
        stopped: Cell<u32>,
    }

    impl ShortcutTarget for FakeTarget {
        fn is_active(&self) -> bool {
            self.active.get()
        }
        fn start(&self) -> Result<(), String> {
            self.started.set(self.started.get() + 1);
            self.active.set(true);
            Ok(())
        }
        fn stop(&self) {
            self.stopped.set(self.stopped.get() + 1);
            self.active.set(false);
        }
    }

    #[test]
    fn start_on_idle_starts_once() {
        let target = FakeTarget::default();
        assert!(apply(&target, ShortcutAction::Start).unwrap().is_ok());
        assert_eq!(target.started.get(), 1);
        assert!(target.is_active());
    }

    #[test]
    fn start_on_active_does_nothing() {
        let target = FakeTarget::default();
        target.active.set(true);
        assert!(apply(&target, ShortcutAction::Start).is_none());
        assert_eq!(target.started.get(), 0);
        assert_eq!(target.stopped.get(), 0);
    }

    #[test]
    fn stop_on_active_stops_without_starting() {
        let target = FakeTarget::default();
        target.active.set(true);
        assert!(apply(&target, ShortcutAction::Stop).is_none());
        assert_eq!(target.stopped.get(), 1);
        assert_eq!(target.started.get(), 0);
    }

    #[test]
    fn stop_on_idle_does_nothing() {
        let target = FakeTarget::default();
        assert!(apply(&target, ShortcutAction::Stop).is_none());
        assert_eq!(target.stopped.get(), 0);
        assert_eq!(target.started.get(), 0);
    }

    #[test]
    fn toggle_starts_then_stops() {
        let target = FakeTarget::default();
        assert!(apply(&target, ShortcutAction::Toggle).is_some());
        assert!(target.is_active());
        assert!(apply(&target, ShortcutAction::Toggle).is_none());
        assert!(!target.is_active());
        assert_eq!(target.started.get(), 1);
        assert_eq!(target.stopped.get(), 1);
    }

    #[test]
    fn rapid_repeated_start_never_creates_a_second_run() {
        let target = FakeTarget::default();
        for _ in 0..20 {
            let _ = apply(&target, ShortcutAction::Start);
        }
        assert_eq!(target.started.get(), 1);
        assert_eq!(target.stopped.get(), 0);
    }

    #[test]
    fn rapid_toggle_pairs_leave_the_target_idle() {
        let target = FakeTarget::default();
        for _ in 0..20 {
            let _ = apply(&target, ShortcutAction::Toggle);
        }
        assert_eq!(target.started.get(), 10);
        assert_eq!(target.stopped.get(), 10);
        assert!(!target.is_active());
    }

    #[test]
    fn failed_start_is_reported_and_leaves_the_target_idle() {
        struct Failing;
        impl ShortcutTarget for Failing {
            fn is_active(&self) -> bool {
                false
            }
            fn start(&self) -> Result<(), String> {
                Err("lease is owned".into())
            }
            fn stop(&self) {}
        }
        let result = apply(&Failing, ShortcutAction::Start).unwrap();
        assert_eq!(result, Err("lease is owned".to_string()));
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("uda-shortcut-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn macro_selection_is_required_explicitly() {
        let store = MacroStore::new(temp_dir("macros-empty"));
        let err = load_selected_macro(&store, None).unwrap_err();
        assert!(err.contains("No macro is selected"), "{err}");
        let err = load_selected_macro(&store, Some("   ")).unwrap_err();
        assert!(err.contains("No macro is selected"), "{err}");
    }

    #[test]
    fn missing_macro_selection_is_reported_without_fallback() {
        let store = MacroStore::new(temp_dir("macros-missing"));
        let err = load_selected_macro(&store, Some("m-does-not-exist")).unwrap_err();
        assert!(err.contains("no longer available"), "{err}");
    }

    #[test]
    fn selected_macro_loads_by_id() {
        let store = MacroStore::new(temp_dir("macros-valid"));
        let mut doc = MacroDocument::new("Selected", "m-selected-0");
        doc.events = vec![MacroEvent::new(
            0,
            EventKind::MouseMove {
                mode: crate::input::coordinates::CoordinateMode::Screen,
                x: 1,
                y: 2,
            },
        )];
        store.save(&doc).unwrap();
        let loaded = load_selected_macro(&store, Some("m-selected-0")).unwrap();
        assert_eq!(loaded.id, "m-selected-0");
    }

    #[test]
    fn workflow_selection_is_required_explicitly() {
        let store = WorkflowStore::new(temp_dir("workflows-empty"));
        let err = load_selected_workflow(&store, None).unwrap_err();
        assert!(err.contains("No workflow is selected"), "{err}");
    }

    #[test]
    fn missing_workflow_selection_is_reported_without_fallback() {
        let store = WorkflowStore::new(temp_dir("workflows-missing"));
        let err = load_selected_workflow(&store, Some("w-does-not-exist")).unwrap_err();
        assert!(err.contains("no longer available"), "{err}");
    }

    #[test]
    fn selected_workflow_loads_by_id() {
        let store = WorkflowStore::new(temp_dir("workflows-valid"));
        let doc = WorkflowDocument::new("Selected", "w-selected-0");
        store.save(&doc).unwrap();
        let loaded = load_selected_workflow(&store, Some("w-selected-0")).unwrap();
        assert_eq!(loaded.id, "w-selected-0");
    }
}
