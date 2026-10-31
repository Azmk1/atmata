//! Local macro library: one versioned JSON file per macro, written atomically.
//!
//! Safety rules:
//! - An id is validated against a small character set before it ever reaches a path,
//!   so a crafted import cannot escape the macros folder.
//! - Saves and imports validate the document first; an invalid or malformed macro is
//!   never written, and an existing file is never truncated by a failed write.
//! - Import always creates a new id, so it cannot overwrite an existing macro.
//! - Reads are size-capped before parsing.

use super::model::{
    iso_now, MacroDocument, MacroSummary, MACRO_SCHEMA_VERSION, MAX_EVENTS, MAX_IMPORT_BYTES,
    MAX_MACRO_NAME_CHARS,
};
use super::validate;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Longest accepted macro id.
const MAX_ID_LEN: usize = 64;
/// Shortest accepted macro id.
const MIN_ID_LEN: usize = 6;

static ID_COUNTER: AtomicU64 = AtomicU64::new(0);

/// True when `id` is safe to use as a file name stem.
pub fn is_valid_id(id: &str) -> bool {
    let len = id.chars().count();
    if !(MIN_ID_LEN..=MAX_ID_LEN).contains(&len) {
        return false;
    }
    let mut chars = id.chars();
    let first = chars.next().unwrap_or(' ');
    if !first.is_ascii_alphanumeric() {
        return false;
    }
    id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Generates a fresh macro id.
pub fn new_id() -> String {
    new_id_for("m")
}

/// Generates a fresh id with the given prefix. Deterministic inputs (time plus a
/// counter) keep ids unique within a run without pulling in a UUID dependency.
pub fn new_id_for(prefix: &str) -> String {
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let n = ID_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{ms}-{n:x}")
}

/// Ensures a name is usable. Returns the trimmed name.
pub fn normalise_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Give the macro a name.".into());
    }
    if trimmed.chars().count() > MAX_MACRO_NAME_CHARS {
        return Err(format!(
            "Macro name must be at most {MAX_MACRO_NAME_CHARS} characters."
        ));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Macro name must not contain control characters.".into());
    }
    Ok(trimmed.to_string())
}

pub struct MacroStore {
    root: PathBuf,
}

impl MacroStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    /// Directory holding the macro files.
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn path_for(&self, id: &str) -> Result<PathBuf, String> {
        if !is_valid_id(id) {
            return Err(format!("Invalid macro id \"{id}\"."));
        }
        Ok(self.root.join(format!("{id}.json")))
    }

    fn ensure_root(&self) -> Result<(), String> {
        fs::create_dir_all(&self.root)
            .map_err(|e| format!("Could not create the macros folder: {e}"))
    }

    /// All readable macros, newest first. A file that fails to parse is skipped
    /// rather than breaking the library view; it stays on disk untouched.
    pub fn list(&self) -> Result<Vec<MacroSummary>, String> {
        if !self.root.exists() {
            return Ok(Vec::new());
        }
        let entries = fs::read_dir(&self.root)
            .map_err(|e| format!("Could not read the macros folder: {e}"))?;
        let mut out: Vec<MacroSummary> = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if !is_valid_id(id) {
                continue;
            }
            if let Ok(doc) = self.load(id) {
                out.push(doc.summary());
            }
        }
        out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at).then(a.name.cmp(&b.name)));
        Ok(out)
    }

    pub fn load(&self, id: &str) -> Result<MacroDocument, String> {
        let path = self.path_for(id)?;
        let text = read_capped(&path)?;
        let doc = parse_document(&text)?;
        if doc.id != id {
            return Err(format!(
                "Macro file \"{id}.json\" contains the id \"{}\". The file may have been renamed by hand.",
                doc.id
            ));
        }
        Ok(doc)
    }

    /// Validates and writes a document. Atomic: a temp file is renamed over the target,
    /// so a crash or a failed write cannot leave a half-written macro in its place.
    pub fn save(&self, doc: &MacroDocument) -> Result<(), String> {
        let mut doc = doc.clone();
        doc.name = normalise_name(&doc.name)?;
        validate::validate(&doc)?;
        let path = self.path_for(&doc.id)?;
        self.ensure_root()?;
        doc.touch();
        let text = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
        if text.len() > MAX_IMPORT_BYTES {
            return Err(format!(
                "Macro is too large to save ({} bytes, maximum {MAX_IMPORT_BYTES}).",
                text.len()
            ));
        }
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, text).map_err(|e| format!("Could not write the macro: {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("Could not finish saving the macro: {e}")
        })?;
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let path = self.path_for(id)?;
        fs::remove_file(&path).map_err(|e| format!("Could not delete the macro: {e}"))
    }

    /// Copies an existing macro under a new id and name.
    pub fn duplicate(&self, id: &str, name: &str) -> Result<MacroDocument, String> {
        let mut doc = self.load(id)?;
        doc.id = new_id();
        doc.name = normalise_name(name)?;
        doc.created_at = iso_now();
        self.save(&doc)?;
        Ok(doc)
    }

    /// Renames in place, keeping the id and events.
    pub fn rename(&self, id: &str, name: &str) -> Result<MacroDocument, String> {
        let mut doc = self.load(id)?;
        doc.name = normalise_name(name)?;
        self.save(&doc)?;
        Ok(doc)
    }

    /// Canonical JSON for sharing. The file is already validated on the way in.
    pub fn export(&self, id: &str) -> Result<String, String> {
        let path = self.path_for(id)?;
        read_capped(&path)
    }

    /// Imports a macro from JSON text. Always assigns a new id, so an import can never
    /// overwrite an existing macro, and requires the same validation as a save.
    pub fn import(&self, json: &str) -> Result<MacroDocument, String> {
        if json.len() > MAX_IMPORT_BYTES {
            return Err(format!(
                "That file is {} bytes, larger than the {MAX_IMPORT_BYTES} byte limit.",
                json.len()
            ));
        }
        let mut doc = parse_document(json)?;
        doc.name = normalise_name(&doc.name)?;
        doc.id = new_id();
        doc.created_at = iso_now();
        doc.modified_at = doc.created_at.clone();
        validate::validate(&doc)?;
        self.save(&doc)?;
        Ok(doc)
    }
}

/// Reads a file after checking its size, so a huge file is rejected before parsing.
fn read_capped(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Could not open the macro file: {e}"))?;
    if meta.len() as usize > MAX_IMPORT_BYTES {
        return Err(format!(
            "Macro file is {} bytes, larger than the {MAX_IMPORT_BYTES} byte limit.",
            meta.len()
        ));
    }
    fs::read_to_string(path).map_err(|e| format!("Could not read the macro file: {e}"))
}

/// Parses JSON into a document, rejecting unsupported versions and absurd event counts
/// before any deeper validation.
fn parse_document(text: &str) -> Result<MacroDocument, String> {
    let doc: MacroDocument =
        serde_json::from_str(text).map_err(|e| format!("This is not a valid macro file: {e}"))?;
    if doc.schema_version == 0 || doc.schema_version > MACRO_SCHEMA_VERSION {
        return Err(format!(
            "Unsupported macro schema version {}. This build supports up to {MACRO_SCHEMA_VERSION}.",
            doc.schema_version
        ));
    }
    if doc.events.len() > MAX_EVENTS {
        return Err(format!(
            "Macro has {} events, more than the {MAX_EVENTS} supported.",
            doc.events.len()
        ));
    }
    Ok(doc)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::macros::model::{EventKind, MacroEvent};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "uda-macro-store-{}-{}-{tag}",
                std::process::id(),
                ID_COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn usable(tag: &str) -> (TempDir, MacroStore, MacroDocument) {
        let dir = TempDir::new(tag);
        let store = MacroStore::new(dir.0.clone());
        let mut doc = MacroDocument::new("Clicks", new_id());
        doc.events = vec![
            MacroEvent::new(
                0,
                EventKind::MouseMove {
                    mode: crate::input::coordinates::CoordinateMode::Screen,
                    x: 10,
                    y: 20,
                },
            ),
            MacroEvent::new(
                50,
                EventKind::MouseDown {
                    button: crate::clicker::config::MouseButton::Left,
                },
            ),
            MacroEvent::new(
                30,
                EventKind::MouseUp {
                    button: crate::clicker::config::MouseButton::Left,
                },
            ),
        ];
        (dir, store, doc)
    }

    #[test]
    fn save_then_load_round_trips() {
        let (_dir, store, doc) = usable("roundtrip");
        store.save(&doc).unwrap();
        let loaded = store.load(&doc.id).unwrap();
        assert_eq!(loaded.events, doc.events);
        assert_eq!(loaded.name, "Clicks");
        assert_eq!(loaded.schema_version, MACRO_SCHEMA_VERSION);
    }

    #[test]
    fn save_leaves_no_temp_file() {
        let (dir, store, doc) = usable("tmp");
        store.save(&doc).unwrap();
        let leftovers: Vec<_> = fs::read_dir(&dir.0)
            .unwrap()
            .flatten()
            .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("tmp"))
            .collect();
        assert!(leftovers.is_empty(), "temp file left behind");
    }

    #[test]
    fn list_reports_saved_macros_and_skips_junk() {
        let (dir, store, doc) = usable("list");
        store.save(&doc).unwrap();
        fs::write(dir.0.join("broken.json"), "{ not json").unwrap();
        fs::write(dir.0.join("notes.txt"), "ignore me").unwrap();
        let list = store.list().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, doc.id);
        assert_eq!(list[0].event_count, 3);
    }

    #[test]
    fn delete_removes_the_file() {
        let (_dir, store, doc) = usable("delete");
        store.save(&doc).unwrap();
        store.delete(&doc.id).unwrap();
        assert!(store.load(&doc.id).is_err());
        assert!(store.delete(&doc.id).is_err());
    }

    #[test]
    fn duplicate_creates_a_new_id_and_keeps_events() {
        let (_dir, store, doc) = usable("dup");
        store.save(&doc).unwrap();
        let copy = store.duplicate(&doc.id, "Clicks copy").unwrap();
        assert_ne!(copy.id, doc.id);
        assert_eq!(copy.events, doc.events);
        assert_eq!(store.list().unwrap().len(), 2);
    }

    #[test]
    fn rename_keeps_the_id() {
        let (_dir, store, doc) = usable("rename");
        store.save(&doc).unwrap();
        let renamed = store.rename(&doc.id, "Renamed").unwrap();
        assert_eq!(renamed.id, doc.id);
        assert_eq!(store.load(&doc.id).unwrap().name, "Renamed");
    }

    #[test]
    fn import_assigns_a_new_id_and_never_overwrites() {
        let (_dir, store, doc) = usable("import");
        store.save(&doc).unwrap();
        let json = store.export(&doc.id).unwrap();
        let imported = store.import(&json).unwrap();
        assert_ne!(imported.id, doc.id);
        assert_eq!(store.list().unwrap().len(), 2);
        // The original is untouched.
        assert_eq!(store.load(&doc.id).unwrap().events, doc.events);
    }

    #[test]
    fn import_rejects_malformed_and_unsupported_files() {
        let (_dir, store, _doc) = usable("bad-import");
        assert!(store
            .import("{ not json")
            .unwrap_err()
            .contains("not a valid macro"));
        let future = r#"{"schemaVersion":99,"id":"m-1-abc","name":"X","createdAt":"","modifiedAt":"","events":[]}"#;
        assert!(store.import(future).unwrap_err().contains("Unsupported"));
    }

    #[test]
    fn import_rejects_oversized_text() {
        let (_dir, store, _doc) = usable("big");
        let huge = " ".repeat(MAX_IMPORT_BYTES + 1);
        assert!(store.import(&huge).unwrap_err().contains("larger than"));
    }

    #[test]
    fn save_rejects_an_invalid_or_unbalanced_macro() {
        let (_dir, store, mut doc) = usable("invalid");
        doc.events.pop(); // now the left button is never released
        assert!(store.save(&doc).unwrap_err().contains("still pressed"));
        let mut empty_name = doc.clone();
        empty_name.name = "  ".into();
        assert!(store.save(&empty_name).unwrap_err().contains("name"));
        assert!(
            store.load(&doc.id).is_err(),
            "nothing should have been written"
        );
    }

    #[test]
    fn invalid_ids_cannot_escape_the_folder() {
        assert!(!is_valid_id("../escape"));
        assert!(!is_valid_id("a/b"));
        assert!(!is_valid_id("short"));
        assert!(!is_valid_id("-leading-dash"));
        assert!(is_valid_id("m-1234-abcd"));
        let (_dir, store, _doc) = usable("traversal");
        assert!(store.load("../../secrets").is_err());
        assert!(store.delete("..\\..\\secrets").is_err());
        assert!(store.export("x/../../y").is_err());
    }

    #[test]
    fn renamed_file_with_mismatched_id_is_rejected() {
        let (dir, store, doc) = usable("mismatch");
        store.save(&doc).unwrap();
        fs::rename(
            dir.0.join(format!("{}.json", doc.id)),
            dir.0.join("m-999-other.json"),
        )
        .unwrap();
        assert!(store
            .load("m-999-other")
            .unwrap_err()
            .contains("contains the id"));
    }

    #[test]
    fn new_ids_are_unique() {
        let a = new_id();
        let b = new_id();
        assert_ne!(a, b);
        assert!(is_valid_id(&a));
        assert!(is_valid_id(&b));
    }
}
