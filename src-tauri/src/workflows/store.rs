//! Local workflow library: one versioned JSON file per workflow, written atomically.
//!
//! Same rules as the macro library: ids are validated before they reach a path, saves
//! validate the document first, an import always gets a new id, reads are size-capped
//! and an unsupported schema version is reported instead of guessed at.
//!
//! A workflow that references a missing macro can still be saved — the user may be
//! building on a macro they will re-record — but it can never be run, and the run
//! reports the missing macro on its node.

use super::model::{
    WorkflowDocument, WorkflowSummary, MAX_WORKFLOW_BYTES, MAX_WORKFLOW_NAME_CHARS,
    WORKFLOW_SCHEMA_VERSION,
};
use super::validate;
use crate::macros::store::{is_valid_id, new_id_for};
use std::fs;
use std::path::{Path, PathBuf};

/// Ensures a name is usable. Returns the trimmed name.
pub fn normalise_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Give the workflow a name.".into());
    }
    if trimmed.chars().count() > MAX_WORKFLOW_NAME_CHARS {
        return Err(format!(
            "Workflow name must be at most {MAX_WORKFLOW_NAME_CHARS} characters."
        ));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Workflow name must not contain control characters.".into());
    }
    Ok(trimmed.to_string())
}

/// A fresh workflow id. Uses the same id format rules as macros so both libraries can
/// validate ids with one function.
pub fn new_id() -> String {
    new_id_for("w")
}

pub struct WorkflowStore {
    root: PathBuf,
}

impl WorkflowStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn path_for(&self, id: &str) -> Result<PathBuf, String> {
        if !is_valid_id(id) {
            return Err(format!("Invalid workflow id \"{id}\"."));
        }
        Ok(self.root.join(format!("{id}.json")))
    }

    fn ensure_root(&self) -> Result<(), String> {
        fs::create_dir_all(&self.root)
            .map_err(|e| format!("Could not create the workflows folder: {e}"))
    }

    /// All readable workflows, newest first. A file that fails to parse is skipped
    /// rather than breaking the library view; it stays on disk untouched.
    pub fn list(&self) -> Result<Vec<WorkflowSummary>, String> {
        if !self.root.exists() {
            return Ok(Vec::new());
        }
        let entries = fs::read_dir(&self.root)
            .map_err(|e| format!("Could not read the workflows folder: {e}"))?;
        let mut out: Vec<WorkflowSummary> = Vec::new();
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

    pub fn load(&self, id: &str) -> Result<WorkflowDocument, String> {
        let path = self.path_for(id)?;
        let text = read_capped(&path)?;
        let doc = parse_document(&text)?;
        if doc.id != id {
            return Err(format!(
                "Workflow file \"{id}.json\" contains the id \"{}\". The file may have been renamed by hand.",
                doc.id
            ));
        }
        Ok(doc)
    }

    /// Validates and writes a document atomically: a temp file is renamed over the
    /// target, so a crash or a failed write cannot leave a half-written workflow.
    pub fn save(&self, doc: &WorkflowDocument) -> Result<(), String> {
        let mut doc = doc.clone();
        doc.name = normalise_name(&doc.name)?;
        // A draft can be saved before it is connected; running still requires a
        // complete, valid path.
        validate::validate_draft(&doc).map_err(|e| e.message)?;
        let path = self.path_for(&doc.id)?;
        self.ensure_root()?;
        doc.touch();
        let text = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
        if text.len() > MAX_WORKFLOW_BYTES {
            return Err(format!(
                "Workflow is too large to save ({} bytes, maximum {MAX_WORKFLOW_BYTES}).",
                text.len()
            ));
        }
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, text).map_err(|e| format!("Could not write the workflow: {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("Could not finish saving the workflow: {e}")
        })?;
        Ok(())
    }

    pub fn delete(&self, id: &str) -> Result<(), String> {
        let path = self.path_for(id)?;
        fs::remove_file(&path).map_err(|e| format!("Could not delete the workflow: {e}"))
    }

    /// Copies an existing workflow under a new id and name.
    pub fn duplicate(&self, id: &str, name: &str) -> Result<WorkflowDocument, String> {
        let mut doc = self.load(id)?;
        doc.id = new_id();
        doc.name = normalise_name(name)?;
        doc.created_at = crate::macros::model::iso_now();
        self.save(&doc)?;
        Ok(doc)
    }

    /// Renames in place, keeping the id, nodes and edges.
    pub fn rename(&self, id: &str, name: &str) -> Result<WorkflowDocument, String> {
        let mut doc = self.load(id)?;
        doc.name = normalise_name(name)?;
        self.save(&doc)?;
        Ok(doc)
    }

    /// Canonical JSON for sharing. The file was validated on the way in.
    pub fn export(&self, id: &str) -> Result<String, String> {
        let path = self.path_for(id)?;
        read_capped(&path)
    }

    /// Imports a workflow from JSON text. Always assigns a new id, so an import can
    /// never overwrite an existing workflow, and requires the same structure check.
    pub fn import(&self, json: &str) -> Result<WorkflowDocument, String> {
        if json.len() > MAX_WORKFLOW_BYTES {
            return Err(format!(
                "That file is {} bytes, larger than the {MAX_WORKFLOW_BYTES} byte limit.",
                json.len()
            ));
        }
        let mut doc = parse_document(json)?;
        doc.name = normalise_name(&doc.name)?;
        doc.id = new_id();
        doc.created_at = crate::macros::model::iso_now();
        doc.modified_at = doc.created_at.clone();
        validate::validate_draft(&doc).map_err(|e| e.message)?;
        // Give every imported node a fresh id only when the file is otherwise valid;
        // node ids only need to be unique within the workflow, so they are kept.
        self.save(&doc)?;
        Ok(doc)
    }
}

/// Parses JSON into a workflow, reporting an unsupported version before anything else.
fn parse_document(text: &str) -> Result<WorkflowDocument, String> {
    let doc: WorkflowDocument = serde_json::from_str(text)
        .map_err(|e| format!("This is not a valid workflow file: {e}"))?;
    if doc.schema_version == 0 || doc.schema_version > WORKFLOW_SCHEMA_VERSION {
        return Err(format!(
            "This workflow uses schema version {} (this build supports {WORKFLOW_SCHEMA_VERSION}). Update the app to open it.",
            doc.schema_version
        ));
    }
    Ok(doc)
}

/// Reads a file after checking its size, so a huge file is rejected before parsing.
fn read_capped(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Could not open the workflow file: {e}"))?;
    if meta.len() as usize > MAX_WORKFLOW_BYTES {
        return Err(format!(
            "Workflow file is {} bytes, larger than the {MAX_WORKFLOW_BYTES} byte limit.",
            meta.len()
        ));
    }
    fs::read_to_string(path).map_err(|e| format!("Could not read the workflow file: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workflows::model::{NodeKind, WorkflowEdge, WorkflowNode};

    fn temp_root(tag: &str) -> PathBuf {
        let unique = format!(
            "uda-workflows-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        );
        std::env::temp_dir().join(unique)
    }

    fn sample(id: &str) -> WorkflowDocument {
        let mut doc = WorkflowDocument::new("Sample", id);
        doc.nodes.push(WorkflowNode::new(
            "n-delay",
            NodeKind::Delay { duration_ms: 25 },
        ));
        doc.edges.clear();
        doc.edges
            .push(WorkflowEdge::new("e-1", "start-1", "n-delay"));
        doc.edges.push(WorkflowEdge::new("e-2", "n-delay", "end-1"));
        doc
    }

    #[test]
    fn saves_and_loads_a_workflow() {
        let root = temp_root("save");
        let store = WorkflowStore::new(root.clone());
        let doc = sample("w-1-abc");
        store.save(&doc).unwrap();
        let loaded = store.load("w-1-abc").unwrap();
        assert_eq!(loaded.name, "Sample");
        assert_eq!(loaded.nodes.len(), 3);
        assert_eq!(loaded.edges.len(), 2);
        let list = store.list().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].node_count, 3);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_invalid_workflow_is_never_written() {
        let root = temp_root("invalid");
        let store = WorkflowStore::new(root.clone());
        let mut doc = sample("w-1-bad");
        // A duplicate node id is a file-level defect, not merely an unfinished graph.
        doc.nodes.push(WorkflowNode::new(
            "start-1",
            NodeKind::Delay { duration_ms: 5 },
        ));
        let err = store.save(&doc).unwrap_err();
        assert!(err.contains("Two nodes share the id"), "{err}");
        assert!(!store.root().join("w-1-bad.json").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_unconnected_draft_can_be_saved() {
        let root = temp_root("draft");
        let store = WorkflowStore::new(root.clone());
        let mut doc = sample("w-1-draft");
        doc.nodes.push(WorkflowNode::new(
            "n-loose",
            NodeKind::Delay { duration_ms: 5 },
        ));
        store.save(&doc).unwrap();
        assert_eq!(store.list().unwrap().len(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_import_gets_a_new_id_and_cannot_overwrite() {
        let root = temp_root("import");
        let store = WorkflowStore::new(root.clone());
        let original = sample("w-1-abc");
        let text = serde_json::to_string(&original).unwrap();
        let imported = store.import(&text).unwrap();
        assert_ne!(imported.id, original.id);
        assert_eq!(store.list().unwrap().len(), 1);
        store.save(&original).unwrap();
        assert_eq!(store.list().unwrap().len(), 2);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn malformed_and_unsupported_imports_are_rejected() {
        let root = temp_root("malformed");
        let store = WorkflowStore::new(root.clone());
        assert!(store
            .import("{ not json")
            .unwrap_err()
            .contains("not a valid"));
        let mut doc = sample("w-1-abc");
        doc.schema_version = 7;
        let err = store
            .import(&serde_json::to_string(&doc).unwrap())
            .unwrap_err();
        assert!(err.contains("schema version 7"), "{err}");
        let mut doc = sample("w-1-abc");
        doc.name = "   ".into();
        let err = store
            .import(&serde_json::to_string(&doc).unwrap())
            .unwrap_err();
        assert!(err.contains("Give the workflow a name"), "{err}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_hand_renamed_file_is_reported_not_loaded() {
        let root = temp_root("renamed");
        let store = WorkflowStore::new(root.clone());
        store.save(&sample("w-1-abc")).unwrap();
        fs::rename(root.join("w-1-abc.json"), root.join("w-2-def.json")).unwrap();
        let err = store.load("w-2-def").unwrap_err();
        assert!(err.contains("contains the id"), "{err}");
        assert_eq!(store.list().unwrap().len(), 0);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn ids_cannot_escape_the_folder() {
        let store = WorkflowStore::new(temp_root("escape"));
        assert!(store.load("../settings").is_err());
        assert!(store.delete("..").is_err());
        assert!(store.load("has space").is_err());
    }

    #[test]
    fn renames_duplicates_and_deletes() {
        let root = temp_root("ops");
        let store = WorkflowStore::new(root.clone());
        store.save(&sample("w-1-abc")).unwrap();
        let renamed = store.rename("w-1-abc", "Renamed").unwrap();
        assert_eq!(renamed.name, "Renamed");
        assert_eq!(store.load("w-1-abc").unwrap().name, "Renamed");
        let dup = store.duplicate("w-1-abc", "Copy").unwrap();
        assert_ne!(dup.id, "w-1-abc");
        assert_eq!(dup.name, "Copy");
        assert_eq!(store.list().unwrap().len(), 2);
        store.delete(&dup.id).unwrap();
        assert_eq!(store.list().unwrap().len(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_forty_two_workflow_library_only_changes_the_intended_document() {
        let root = temp_root("library");
        let store = WorkflowStore::new(root.clone());
        let ids: Vec<String> = (0..42).map(|i| format!("w-library-{i:02}")).collect();
        for (i, id) in ids.iter().enumerate() {
            let mut doc = sample(id);
            doc.name = format!("Library workflow {i:02}");
            store.save(&doc).unwrap();
        }
        assert_eq!(store.list().unwrap().len(), 42);

        // A malformed file is skipped by the library view and is never removed.
        let broken = root.join("broken.json");
        fs::write(&broken, "{ not json").unwrap();
        assert_eq!(store.list().unwrap().len(), 42);
        assert_eq!(fs::read_to_string(&broken).unwrap(), "{ not json");

        // A failed import leaves every saved document and the broken file alone.
        assert!(store.import("{ not json").is_err());
        assert_eq!(store.list().unwrap().len(), 42);
        assert_eq!(fs::read_to_string(&broken).unwrap(), "{ not json");

        // A failed overwrite must leave the previous file byte-for-byte intact.
        let id = "w-library-00";
        let path = root.join(format!("{id}.json"));
        let original = fs::read(&path).unwrap();
        let mut invalid = store.load(id).unwrap();
        invalid.nodes.push(WorkflowNode::new(
            "start-1",
            NodeKind::Delay { duration_ms: 1 },
        ));
        assert!(store.save(&invalid).is_err());
        assert_eq!(fs::read(&path).unwrap(), original);

        // One explicit delete removes exactly one file.
        store.delete(id).unwrap();
        assert_eq!(store.list().unwrap().len(), 41);
        assert!(!path.exists());
        assert_eq!(fs::read_to_string(&broken).unwrap(), "{ not json");
        for other in ids.iter().skip(1) {
            assert!(
                root.join(format!("{other}.json")).exists(),
                "{other} disappeared"
            );
        }

        // Rename and duplicate keep every other document in place.
        let renamed = store.rename("w-library-01", "Renamed one").unwrap();
        assert_eq!(renamed.id, "w-library-01");
        assert_eq!(store.list().unwrap().len(), 41);
        let copy = store.duplicate("w-library-01", "Copy one").unwrap();
        assert_eq!(store.list().unwrap().len(), 42);
        let disk_files = fs::read_dir(&root).unwrap().flatten().count();
        assert_eq!(disk_files, 43, "41 workflows + copy + broken.json");
        store.delete(&copy.id).unwrap();
        assert_eq!(store.list().unwrap().len(), 41);
        assert_eq!(fs::read_to_string(&broken).unwrap(), "{ not json");
        let _ = fs::remove_dir_all(root);
    }
}
