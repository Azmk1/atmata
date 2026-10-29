//! The workflow data model: a versioned document holding typed nodes and directed
//! edges. Execution is linear in this phase, so the graph is validated into a single
//! Start → … → End path before anything runs.
//!
//! Presentation (node position, viewport) is stored beside the executable data but is
//! never read by the executor, so moving a node on the canvas cannot change behaviour.

use crate::clicker::config::MouseButton;
use serde::{Deserialize, Serialize};

/// On-disk schema version for a single workflow file.
pub const WORKFLOW_SCHEMA_VERSION: u32 = 1;
/// Hard cap on nodes in one workflow.
pub const MAX_NODES: usize = 200;
/// Hard cap on edges in one workflow. A linear graph needs at most `nodes - 1`.
pub const MAX_EDGES: usize = 400;
/// Longest accepted workflow name, in characters.
pub const MAX_WORKFLOW_NAME_CHARS: usize = 80;
/// Largest workflow JSON accepted from disk or an import (512 KiB).
pub const MAX_WORKFLOW_BYTES: usize = 512 * 1024;
/// Longest single Delay node (ten minutes).
pub const MAX_NODE_DELAY_MS: u64 = 10 * 60 * 1000;
/// Longest sum of every Delay node in one run (one hour).
pub const MAX_TOTAL_DELAY_MS: u64 = 60 * 60 * 1000;
/// Largest click count in one Mouse Click node.
pub const MAX_CLICK_COUNT: u32 = 1000;
/// Longest gap between the clicks of one Mouse Click node.
pub const MAX_CLICK_INTERVAL_MS: u64 = 60_000;
/// Largest key press count in one Key Press node.
pub const MAX_KEY_COUNT: u32 = 1000;
/// Longest hold for a Key Press node, matching the Key Presser's limit.
pub const MAX_KEY_HOLD_MS: u64 = 3_000;
/// Longest gap between the repetitions of one Key Press node.
pub const MAX_KEY_INTERVAL_MS: u64 = 60_000;
/// Largest absolute screen coordinate accepted for a click.
pub const MAX_COORDINATE: i32 = 1_000_000;
/// Longest accepted node id, in characters.
pub const MAX_NODE_ID_CHARS: usize = 64;

/// One node. `kind` carries the executable configuration; `position` is view state.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowNode {
    pub id: String,
    #[serde(flatten)]
    pub kind: NodeKind,
    /// Optional user-written label shown on the canvas and in the inspector.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Canvas position. Stored only so the editor can restore the layout.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<NodePosition>,
}

impl WorkflowNode {
    pub fn new(id: impl Into<String>, kind: NodeKind) -> Self {
        Self {
            id: id.into(),
            kind,
            label: None,
            position: None,
        }
    }

    pub fn at(mut self, x: f64, y: f64) -> Self {
        self.position = Some(NodePosition { x, y });
        self
    }

    /// Label to show, preferring a user-written one.
    pub fn title(&self) -> String {
        match &self.label {
            Some(text) if !text.trim().is_empty() => text.clone(),
            _ => self.kind.describe(),
        }
    }
}

/// Supported node types. Every field is validated before the workflow can run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum NodeKind {
    /// The single entry point of the workflow.
    Start,
    /// Move to a physical screen coordinate, then click.
    MouseClick {
        button: MouseButton,
        x: i32,
        y: i32,
        #[serde(default = "one")]
        count: u32,
        #[serde(default)]
        interval_ms: u64,
    },
    /// Press a key or modifier combination.
    KeyPress {
        /// A combination such as "Ctrl+Shift+H" or "E", parsed by the Key Presser parser.
        combo: String,
        #[serde(default)]
        hold_ms: u64,
        #[serde(default = "one")]
        count: u32,
        #[serde(default)]
        interval_ms: u64,
    },
    /// Wait before continuing.
    Delay { duration_ms: u64 },
    /// Run a saved macro by stable id, using the macro playback engine.
    RunMacro {
        macro_id: String,
        #[serde(default = "one")]
        repeat_count: u32,
        #[serde(default = "one_speed")]
        speed: f64,
    },
    /// The single exit point of the workflow.
    End,
}

const fn one() -> u32 {
    1
}

const fn one_speed() -> f64 {
    1.0
}

impl NodeKind {
    /// Short machine name used by the UI.
    pub fn type_name(&self) -> &'static str {
        match self {
            NodeKind::Start => "start",
            NodeKind::MouseClick { .. } => "mouseClick",
            NodeKind::KeyPress { .. } => "keyPress",
            NodeKind::Delay { .. } => "delay",
            NodeKind::RunMacro { .. } => "runMacro",
            NodeKind::End => "end",
        }
    }

    /// Human-readable description used when the node has no label.
    pub fn describe(&self) -> String {
        match self {
            NodeKind::Start => "Start".into(),
            NodeKind::End => "End".into(),
            NodeKind::MouseClick {
                button,
                x,
                y,
                count,
                ..
            } => {
                let name = match button {
                    MouseButton::Left => "Left",
                    MouseButton::Right => "Right",
                    MouseButton::Middle => "Middle",
                };
                if *count > 1 {
                    format!("{name} click ×{count} at {x}, {y}")
                } else {
                    format!("{name} click at {x}, {y}")
                }
            }
            NodeKind::KeyPress { combo, count, .. } => {
                if *count > 1 {
                    format!("Press {combo} ×{count}")
                } else {
                    format!("Press {combo}")
                }
            }
            NodeKind::Delay { duration_ms } => format!("Wait {duration_ms} ms"),
            NodeKind::RunMacro {
                repeat_count,
                speed,
                ..
            } => {
                if *repeat_count > 1 || (*speed - 1.0).abs() > f64::EPSILON {
                    format!("Run macro ×{repeat_count} at {speed}×")
                } else {
                    "Run macro".into()
                }
            }
        }
    }
}

/// A directed connection between two nodes. `id` is generated by the editor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowEdge {
    pub id: String,
    pub source: String,
    pub target: String,
}

impl WorkflowEdge {
    pub fn new(
        id: impl Into<String>,
        source: impl Into<String>,
        target: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            source: source.into(),
            target: target.into(),
        }
    }
}

/// Canvas coordinates. Presentation only.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodePosition {
    pub x: f64,
    pub y: f64,
}

/// Saved canvas pan and zoom. Presentation only.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Viewport {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

/// A saved workflow. `id` is also the file name stem and is validated before any I/O.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowDocument {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    /// ISO-8601 UTC, for display only.
    pub created_at: String,
    pub modified_at: String,
    #[serde(default)]
    pub nodes: Vec<WorkflowNode>,
    #[serde(default)]
    pub edges: Vec<WorkflowEdge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewport: Option<Viewport>,
}

/// What the library list shows without loading every node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowSummary {
    pub id: String,
    pub name: String,
    pub node_count: usize,
    pub modified_at: String,
}

impl WorkflowDocument {
    /// A new workflow with its two required nodes, not yet connected.
    /// The user draws the path; a workflow without one is a valid draft but cannot run.
    pub fn new(name: impl Into<String>, id: impl Into<String>) -> Self {
        let now = crate::macros::model::iso_now();
        let start = WorkflowNode::new("start-1", NodeKind::Start).at(80.0, 160.0);
        let end = WorkflowNode::new("end-1", NodeKind::End).at(560.0, 160.0);
        Self {
            schema_version: WORKFLOW_SCHEMA_VERSION,
            id: id.into(),
            name: name.into(),
            created_at: now.clone(),
            modified_at: now,
            nodes: vec![start, end],
            edges: Vec::new(),
            viewport: None,
        }
    }

    pub fn node(&self, id: &str) -> Option<&WorkflowNode> {
        self.nodes.iter().find(|n| n.id == id)
    }

    pub fn summary(&self) -> WorkflowSummary {
        WorkflowSummary {
            id: self.id.clone(),
            name: self.name.clone(),
            node_count: self.nodes.len(),
            modified_at: self.modified_at.clone(),
        }
    }

    /// Marks the document as modified, refreshing `modifiedAt`.
    pub fn touch(&mut self) {
        self.modified_at = crate::macros::model::iso_now();
    }
}

/// True when `id` is safe to use as a node id: a short token of letters, digits,
/// `-` and `_`, starting with a letter or digit.
pub fn is_valid_node_id(id: &str) -> bool {
    let len = id.chars().count();
    if len == 0 || len > MAX_NODE_ID_CHARS {
        return false;
    }
    let mut chars = id.chars();
    if !chars.next().is_some_and(|c| c.is_ascii_alphanumeric()) {
        return false;
    }
    id.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> WorkflowDocument {
        let mut doc = WorkflowDocument::new("Daily report", "w-1");
        doc.nodes.push(
            WorkflowNode::new(
                "n-click",
                NodeKind::MouseClick {
                    button: MouseButton::Left,
                    x: 400,
                    y: 300,
                    count: 2,
                    interval_ms: 80,
                },
            )
            .at(240.0, 160.0),
        );
        doc.nodes.push(WorkflowNode::new(
            "n-delay",
            NodeKind::Delay { duration_ms: 500 },
        ));
        doc.nodes.push(WorkflowNode::new(
            "n-key",
            NodeKind::KeyPress {
                combo: "Ctrl+Shift+H".into(),
                hold_ms: 40,
                count: 1,
                interval_ms: 100,
            },
        ));
        doc.nodes.push(WorkflowNode::new(
            "n-macro",
            NodeKind::RunMacro {
                macro_id: "m-1-abc".into(),
                repeat_count: 1,
                speed: 1.0,
            },
        ));
        doc
    }

    #[test]
    fn document_round_trips_through_json() {
        let doc = sample();
        let text = serde_json::to_string_pretty(&doc).unwrap();
        let back: WorkflowDocument = serde_json::from_str(&text).unwrap();
        assert_eq!(back, doc);
    }

    #[test]
    fn nodes_serialise_with_a_camel_case_type_tag() {
        let json = serde_json::to_value(&sample().nodes[0]).unwrap();
        assert_eq!(json["type"], "start");
        let click = serde_json::to_value(&sample().nodes[2]).unwrap();
        assert_eq!(click["type"], "mouseClick");
        assert_eq!(click["button"], "left");
        assert_eq!(click["count"], 2);
        assert_eq!(click["intervalMs"], 80);
    }

    #[test]
    fn optional_defaults_are_filled_on_load() {
        // A hand-written or older file may omit counts and positions.
        let json = r#"{
            "schemaVersion": 1,
            "id": "w-1",
            "name": "Minimal",
            "createdAt": "2026-10-27T09:41:07Z",
            "modifiedAt": "2026-10-27T09:41:07Z",
            "nodes": [
                { "id": "n-1", "type": "keyPress", "combo": "E" },
                { "id": "n-2", "type": "mouseClick", "button": "right", "x": 10, "y": 20 }
            ]
        }"#;
        let doc: WorkflowDocument = serde_json::from_str(json).unwrap();
        assert_eq!(doc.edges.len(), 0);
        match &doc.nodes[0].kind {
            NodeKind::KeyPress { count, hold_ms, .. } => {
                assert_eq!(*count, 1);
                assert_eq!(*hold_ms, 0);
            }
            other => panic!("unexpected kind: {other:?}"),
        }
        match &doc.nodes[1].kind {
            NodeKind::MouseClick { count, .. } => assert_eq!(*count, 1),
            other => panic!("unexpected kind: {other:?}"),
        }
    }

    #[test]
    fn unknown_node_types_are_rejected() {
        let json = r#"{"id":"n-1","type":"httpRequest","url":"https://example.com"}"#;
        let error = serde_json::from_str::<WorkflowNode>(json).unwrap_err();
        assert!(
            error.to_string().contains("unknown variant"),
            "unexpected error: {error}"
        );
    }

    #[test]
    fn a_new_workflow_has_a_start_and_an_end() {
        let doc = WorkflowDocument::new("New", "w-2");
        assert_eq!(doc.nodes.len(), 2);
        assert_eq!(doc.nodes[0].kind, NodeKind::Start);
        assert_eq!(doc.nodes[1].kind, NodeKind::End);
        assert!(doc.edges.is_empty(), "the user draws the path");
        assert_eq!(doc.schema_version, WORKFLOW_SCHEMA_VERSION);
    }

    #[test]
    fn node_ids_are_restricted_to_safe_tokens() {
        assert!(is_valid_node_id("start-1"));
        assert!(is_valid_node_id("n_42"));
        assert!(!is_valid_node_id(""));
        assert!(!is_valid_node_id("../escape"));
        assert!(!is_valid_node_id("has space"));
        assert!(!is_valid_node_id("trailing\nnewline"));
        assert!(!is_valid_node_id(&"x".repeat(MAX_NODE_ID_CHARS + 1)));
    }

    #[test]
    fn titles_prefer_the_user_label() {
        let mut node = WorkflowNode::new("n-1", NodeKind::Delay { duration_ms: 30 });
        assert_eq!(node.title(), "Wait 30 ms");
        node.label = Some("Let the dialog open".into());
        assert_eq!(node.title(), "Let the dialog open");
        node.label = Some("   ".into());
        assert_eq!(node.title(), "Wait 30 ms");
    }
}
