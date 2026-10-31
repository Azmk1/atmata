//! The workflow data model: a versioned document holding typed nodes, named ports
//! and directed edges. Schema 1 documents are the linear Phase 3A format; schema 2
//! adds variables and branch/loop nodes. Both are accepted by the validator so old
//! workflows continue to load and run unchanged.
//!
//! Presentation (node position, viewport) is stored beside the executable data but is
//! never read by the executor, so moving a node on the canvas cannot change behaviour.

use crate::clicker::config::MouseButton;
use crate::input::coordinates::CoordinateMode;
use serde::{Deserialize, Serialize};

/// On-disk schema version written by this build.
pub const WORKFLOW_SCHEMA_VERSION: u32 = 2;
/// Oldest schema version still accepted. Schema 1 is the linear Phase 3A format.
pub const MIN_WORKFLOW_SCHEMA_VERSION: u32 = 1;
/// Hard cap on nodes in one workflow.
pub const MAX_NODES: usize = 200;
/// Hard cap on edges in one workflow.
pub const MAX_EDGES: usize = 400;
/// Hard cap on workflow-local variables.
pub const MAX_VARIABLES: usize = 16;
/// Longest accepted workflow name, in characters.
pub const MAX_WORKFLOW_NAME_CHARS: usize = 80;
/// Longest accepted variable name, in characters.
pub const MAX_VARIABLE_NAME_CHARS: usize = 32;
/// Longest accepted String variable value, in characters.
pub const MAX_STRING_VALUE_CHARS: usize = 200;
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
/// Largest accepted node id, in characters.
pub const MAX_NODE_ID_CHARS: usize = 64;
/// Largest fixed loop repetition count.
pub const MAX_LOOP_COUNT: u32 = 1000;
/// Most times one Loop node may run, including a `while` loop.
pub const MAX_LOOP_ITERATIONS: u32 = 1000;
/// Hard cap on node executions in one run, including loop repetitions.
pub const MAX_EXECUTION_STEPS: u64 = 100_000;
/// Hard cap on wall-clock execution time in one run (one hour).
pub const MAX_EXECUTION_MS: u64 = 60 * 60 * 1000;
/// Most nested Loop nodes one workflow may contain.
pub const MAX_LOOP_DEPTH: usize = 8;
/// Most entries retained in the live execution trace.
pub const MAX_TRACE_ENTRIES: usize = 50;

/// One workflow-local variable type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VariableType {
    Number,
    Boolean,
    String,
}

impl VariableType {
    pub fn label(self) -> &'static str {
        match self {
            VariableType::Number => "number",
            VariableType::Boolean => "boolean",
            VariableType::String => "string",
        }
    }
}

/// A typed workflow-local value. No value is executable.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum VariableValue {
    Number(f64),
    Boolean(bool),
    String(String),
}

impl VariableValue {
    pub fn kind(&self) -> VariableType {
        match self {
            VariableValue::Number(_) => VariableType::Number,
            VariableValue::Boolean(_) => VariableType::Boolean,
            VariableValue::String(_) => VariableType::String,
        }
    }

    pub fn zero(kind: VariableType) -> Self {
        match kind {
            VariableType::Number => VariableValue::Number(0.0),
            VariableType::Boolean => VariableValue::Boolean(false),
            VariableType::String => VariableValue::String(String::new()),
        }
    }
}

impl std::fmt::Display for VariableValue {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            VariableValue::Number(n) => {
                if n.fract() == 0.0 && n.abs() < 1e15 {
                    write!(f, "{n:.0}")
                } else {
                    write!(f, "{n}")
                }
            }
            VariableValue::Boolean(v) => write!(f, "{v}"),
            VariableValue::String(s) => write!(f, "\"{s}\""),
        }
    }
}

/// A declared variable with its starting value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VariableDef {
    pub name: String,
    pub kind: VariableType,
    pub initial: VariableValue,
}

/// One side of a comparison. A literal is data; a variable is looked up at run time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "source", rename_all = "camelCase")]
pub enum Operand {
    Variable { name: String },
    Literal { value: VariableValue },
}

impl std::fmt::Display for Operand {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Operand::Variable { name } => write!(f, "{name}"),
            Operand::Literal { value } => write!(f, "{value}"),
        }
    }
}

/// Supported comparisons. Equality, inequality, ordering and Boolean checks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Comparison {
    Eq,
    Ne,
    Lt,
    Lte,
    Gt,
    Gte,
    IsTrue,
    IsFalse,
}

impl Comparison {
    pub fn symbol(self) -> &'static str {
        match self {
            Comparison::Eq => "==",
            Comparison::Ne => "!=",
            Comparison::Lt => "<",
            Comparison::Lte => "<=",
            Comparison::Gt => ">",
            Comparison::Gte => ">=",
            Comparison::IsTrue => "is true",
            Comparison::IsFalse => "is false",
        }
    }

    pub fn is_boolean_check(self) -> bool {
        matches!(self, Comparison::IsTrue | Comparison::IsFalse)
    }
}

/// A comparison with an optional right side (absent for `is true` / `is false`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConditionSpec {
    pub left: Operand,
    pub op: Comparison,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub right: Option<Operand>,
}

impl std::fmt::Display for ConditionSpec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match &self.right {
            Some(right) => write!(f, "{} {} {}", self.left, self.op.symbol(), right),
            None => write!(f, "{} {}", self.left, self.op.symbol()),
        }
    }
}

/// How a Loop node decides whether to run its body again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LoopMode {
    /// Run the body exactly `count` times. Zero is valid and skips the body.
    Count { count: u32 },
    /// Run the body while the condition is true, bounded by the global iteration cap.
    While { condition: ConditionSpec },
}

/// Explicit named graph ports. Simple nodes use `Next`; a Condition has `True` and
/// `False`; a Loop has `Body` and `Exit`, and its body returns through a `Body`
/// target port.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Port {
    Next,
    True,
    False,
    Body,
    Exit,
}

impl Port {
    pub fn as_str(self) -> &'static str {
        match self {
            Port::Next => "next",
            Port::True => "true",
            Port::False => "false",
            Port::Body => "body",
            Port::Exit => "exit",
        }
    }
}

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
        /// `screen` keeps legacy physical-desktop coordinates; `window` treats X/Y as
        /// offsets inside the locked target's client area and resolves them at run time.
        #[serde(default)]
        coordinate_mode: CoordinateMode,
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
    /// Assign a typed value to a declared variable.
    SetVariable { name: String, value: VariableValue },
    /// Add a numeric amount to a declared Number variable.
    IncrementVariable {
        name: String,
        #[serde(default = "one_number")]
        by: f64,
    },
    /// Choose the True or False port after evaluating a comparison.
    Condition { condition: ConditionSpec },
    /// Repeat a structured body, then continue through Exit.
    Loop { mode: LoopMode },
    /// The single exit point of the workflow.
    End,
}

const fn one() -> u32 {
    1
}

const fn one_speed() -> f64 {
    1.0
}

const fn one_number() -> f64 {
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
            NodeKind::SetVariable { .. } => "setVariable",
            NodeKind::IncrementVariable { .. } => "incrementVariable",
            NodeKind::Condition { .. } => "condition",
            NodeKind::Loop { .. } => "loop",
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
                coordinate_mode,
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
                let space = if *coordinate_mode == CoordinateMode::Window {
                    "client"
                } else {
                    "screen"
                };
                if *count > 1 {
                    format!("{name} click ×{count} at {space} {x}, {y}")
                } else {
                    format!("{name} click at {space} {x}, {y}")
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
            NodeKind::SetVariable { name, value } => format!("Set {name} = {value}"),
            NodeKind::IncrementVariable { name, by } => {
                format!("Increment {name} by {by}")
            }
            NodeKind::Condition { condition } => format!("If {condition}"),
            NodeKind::Loop { mode } => match mode {
                LoopMode::Count { count } => format!("Loop {count}×"),
                LoopMode::While { condition } => format!("While {condition}"),
            },
        }
    }
}

/// A directed connection between two nodes. `id` is generated by the editor.
///
/// Schema 1 files have no ports; both fields are then `None` and mean `Next`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_port: Option<Port>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_port: Option<Port>,
}

impl WorkflowEdge {
    /// Legacy constructor: a plain Next → Next connection.
    pub fn new(
        id: impl Into<String>,
        source: impl Into<String>,
        target: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            source: source.into(),
            target: target.into(),
            source_port: None,
            target_port: None,
        }
    }

    pub fn with_ports(
        id: impl Into<String>,
        source: impl Into<String>,
        source_port: Port,
        target: impl Into<String>,
        target_port: Port,
    ) -> Self {
        Self {
            id: id.into(),
            source: source.into(),
            target: target.into(),
            source_port: Some(source_port),
            target_port: Some(target_port),
        }
    }

    pub fn source_port(&self) -> Port {
        self.source_port.unwrap_or(Port::Next)
    }

    pub fn target_port(&self) -> Port {
        self.target_port.unwrap_or(Port::Next)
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
    pub variables: Vec<VariableDef>,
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
            variables: Vec::new(),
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

    /// True when this is a schema 1 (linear) document.
    pub fn is_legacy(&self) -> bool {
        self.schema_version == 1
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

/// Variable names are separate from node ids but use the same conservative token
/// shape. A leading underscore is accepted for conventional internal names.
pub fn is_valid_variable_name(name: &str) -> bool {
    let len = name.chars().count();
    if len == 0 || len > MAX_VARIABLE_NAME_CHARS {
        return false;
    }
    let mut chars = name.chars();
    if !chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
    {
        return false;
    }
    name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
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
                    coordinate_mode: CoordinateMode::Screen,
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
        assert!(doc.variables.is_empty());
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
        match &doc.nodes[1].kind {
            NodeKind::MouseClick {
                coordinate_mode, ..
            } => {
                assert_eq!(*coordinate_mode, CoordinateMode::Screen)
            }
            other => panic!("unexpected kind: {other:?}"),
        }
    }

    #[test]
    fn window_clicks_serialize_their_coordinate_space() {
        let node = WorkflowNode::new(
            "n-click",
            NodeKind::MouseClick {
                button: MouseButton::Left,
                coordinate_mode: CoordinateMode::Window,
                x: 100,
                y: 200,
                count: 1,
                interval_ms: 0,
            },
        );
        let json = serde_json::to_value(&node).unwrap();
        assert_eq!(json["coordinateMode"], "window");
        let back: WorkflowNode = serde_json::from_value(json).unwrap();
        assert_eq!(back, node);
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
        assert!(doc.variables.is_empty());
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
    fn variable_names_are_restricted_to_identifiers() {
        assert!(is_valid_variable_name("counter"));
        assert!(is_valid_variable_name("_flag"));
        assert!(!is_valid_variable_name(""));
        assert!(!is_valid_variable_name("1counter"));
        assert!(!is_valid_variable_name("has space"));
        assert!(!is_valid_variable_name(
            &"x".repeat(MAX_VARIABLE_NAME_CHARS + 1)
        ));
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

    #[test]
    fn phase_3b_nodes_round_trip_with_named_ports() {
        let mut doc = WorkflowDocument::new("Program", "w-3");
        doc.variables.push(VariableDef {
            name: "counter".into(),
            kind: VariableType::Number,
            initial: VariableValue::Number(0.0),
        });
        doc.nodes.push(WorkflowNode::new(
            "n-set",
            NodeKind::SetVariable {
                name: "counter".into(),
                value: VariableValue::Number(1.0),
            },
        ));
        doc.nodes.push(WorkflowNode::new(
            "n-inc",
            NodeKind::IncrementVariable {
                name: "counter".into(),
                by: 1.0,
            },
        ));
        doc.nodes.push(WorkflowNode::new(
            "n-if",
            NodeKind::Condition {
                condition: ConditionSpec {
                    left: Operand::Variable {
                        name: "counter".into(),
                    },
                    op: Comparison::Gte,
                    right: Some(Operand::Literal {
                        value: VariableValue::Number(3.0),
                    }),
                },
            },
        ));
        doc.nodes.push(WorkflowNode::new(
            "n-loop",
            NodeKind::Loop {
                mode: LoopMode::While {
                    condition: ConditionSpec {
                        left: Operand::Variable {
                            name: "counter".into(),
                        },
                        op: Comparison::Lt,
                        right: Some(Operand::Literal {
                            value: VariableValue::Number(3.0),
                        }),
                    },
                },
            },
        ));
        doc.edges.push(WorkflowEdge::with_ports(
            "e-1",
            "start-1",
            Port::Next,
            "n-set",
            Port::Next,
        ));
        doc.edges.push(WorkflowEdge::with_ports(
            "e-2",
            "n-if",
            Port::True,
            "end-1",
            Port::Next,
        ));
        doc.edges.push(WorkflowEdge::with_ports(
            "e-3",
            "n-loop",
            Port::Body,
            "n-inc",
            Port::Next,
        ));
        doc.edges.push(WorkflowEdge::with_ports(
            "e-4",
            "n-inc",
            Port::Next,
            "n-loop",
            Port::Body,
        ));
        doc.edges.push(WorkflowEdge::with_ports(
            "e-5",
            "n-loop",
            Port::Exit,
            "end-1",
            Port::Next,
        ));
        let text = serde_json::to_string_pretty(&doc).unwrap();
        let back: WorkflowDocument = serde_json::from_str(&text).unwrap();
        assert_eq!(back, doc);
        assert_eq!(back.edges[1].source_port, Some(Port::True));
        assert_eq!(back.edges[3].target_port, Some(Port::Body));
        let loop_node = back.node("n-loop").unwrap();
        let json = serde_json::to_value(loop_node).unwrap();
        assert_eq!(json["type"], "loop");
        assert_eq!(json["mode"]["type"], "while");
        let set_node = back.node("n-set").unwrap();
        let json = serde_json::to_value(set_node).unwrap();
        assert_eq!(json["type"], "setVariable");
        assert_eq!(json["value"]["type"], "number");
        assert_eq!(json["value"]["value"], 1.0);
    }

    #[test]
    fn schema_one_edges_default_to_next_ports() {
        let json = r#"{
            "schemaVersion": 1,
            "id": "w-old",
            "name": "Old",
            "createdAt": "2026-10-27T09:41:07Z",
            "modifiedAt": "2026-10-27T09:41:07Z",
            "nodes": [
                { "id": "start-1", "type": "start" },
                { "id": "n-1", "type": "delay", "durationMs": 10 },
                { "id": "end-1", "type": "end" }
            ],
            "edges": [
                { "id": "e-1", "source": "start-1", "target": "n-1" },
                { "id": "e-2", "source": "n-1", "target": "end-1" }
            ]
        }"#;
        let doc: WorkflowDocument = serde_json::from_str(json).unwrap();
        assert!(doc.is_legacy());
        assert_eq!(doc.edges[0].source_port(), Port::Next);
        assert_eq!(doc.edges[0].target_port(), Port::Next);
    }
}
