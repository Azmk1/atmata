//! Workflow validation and plan building.
//!
//! All checks run before a single input event is sent. Phase 3A executes a single
//! linear path, so the validator rejects branches, merges, cycles and disconnected
//! nodes instead of guessing what the user meant.
//!
//! The plan holds resolved data only: parsed combos, parsed macro events and native
//! durations. Nothing downstream parses text or reads files again.

use super::model::{
    is_valid_node_id, NodeKind, WorkflowDocument, WorkflowNode, MAX_CLICK_COUNT,
    MAX_CLICK_INTERVAL_MS, MAX_COORDINATE, MAX_EDGES, MAX_KEY_COUNT, MAX_KEY_HOLD_MS,
    MAX_KEY_INTERVAL_MS, MAX_NODES, MAX_NODE_DELAY_MS, MAX_TOTAL_DELAY_MS, MAX_WORKFLOW_NAME_CHARS,
    WORKFLOW_SCHEMA_VERSION,
};
use crate::keyboard::combo::KeyCombo;
use crate::keyboard::engine::PressPlan;
use crate::macros::model::{MacroDocument, MAX_REPEAT, MAX_SPEED, MIN_SPEED};
use crate::macros::playback::PlaybackPlan;
use crate::macros::store::{is_valid_id as is_valid_macro_id, MacroStore};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

/// Longest accepted node label, in characters.
pub const MAX_NODE_LABEL_CHARS: usize = 120;

/// Where a workflow cannot run, with the node to highlight when there is one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowProblem {
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node_id: Option<String>,
}

impl WorkflowProblem {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            node_id: None,
        }
    }

    pub fn at(node: &WorkflowNode, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            node_id: Some(node.id.clone()),
        }
    }
}

impl std::fmt::Display for WorkflowProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

/// Looks up a saved macro for a Run Macro node. A closure over the macro store in
/// production, a fixed map in tests, so plan building stays filesystem-free in unit tests.
pub trait MacroLookup {
    fn load(&self, id: &str) -> Result<MacroDocument, String>;
}

impl MacroLookup for MacroStore {
    fn load(&self, id: &str) -> Result<MacroDocument, String> {
        MacroStore::load(self, id)
    }
}

/// Resolved work for one node.
#[derive(Debug, Clone, PartialEq)]
pub enum PlannedAction {
    MouseClick {
        button: crate::clicker::config::MouseButton,
        x: i32,
        y: i32,
        count: u32,
        interval: Duration,
    },
    /// Reuses the Key Presser plan type so key ordering and holds behave identically.
    KeyPress {
        plan: PressPlan,
    },
    Delay {
        duration: Duration,
    },
    /// A pre-built macro plan, run inline on the workflow thread.
    RunMacro {
        name: String,
        plan: PlaybackPlan,
    },
}

/// One executable node in Start → End order.
#[derive(Debug, Clone, PartialEq)]
pub struct PlannedStep {
    pub node_id: String,
    pub title: String,
    pub action: PlannedAction,
}

/// The validated linear program.
#[derive(Debug, Clone, PartialEq)]
pub struct WorkflowPlan {
    pub steps: Vec<PlannedStep>,
}

impl WorkflowPlan {
    /// Number of nodes that do actual work (Start and End are not counted).
    pub fn len(&self) -> usize {
        self.steps.len()
    }

    pub fn is_empty(&self) -> bool {
        self.steps.is_empty()
    }
}

/// Draft checks: everything that must be true of the file itself, without requiring
/// a runnable graph. Saving and importing use this, so a half-built workflow can be
/// kept; running always uses [`build_plan`], which enforces the full rules.
pub fn validate_draft(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    check_header_and_nodes(doc)
}

/// Structural checks that need no macro lookup: the draft checks plus a single
/// connected Start → End path.
pub fn validate_structure(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    check_header_and_nodes(doc)?;
    check_graph(doc)
}

/// Header, limits, ids, labels, positions and the canvas view. Shared by every check.
fn check_header_and_nodes(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    if doc.schema_version == 0 || doc.schema_version > WORKFLOW_SCHEMA_VERSION {
        return Err(WorkflowProblem::new(format!(
            "Unsupported workflow schema version {} (this build supports {}).",
            doc.schema_version, WORKFLOW_SCHEMA_VERSION
        )));
    }
    let name = doc.name.trim();
    if name.is_empty() {
        return Err(WorkflowProblem::new("Give the workflow a name."));
    }
    if name.chars().count() > MAX_WORKFLOW_NAME_CHARS {
        return Err(WorkflowProblem::new(format!(
            "Workflow name must be at most {MAX_WORKFLOW_NAME_CHARS} characters."
        )));
    }
    if name.chars().any(|c| c.is_control()) {
        return Err(WorkflowProblem::new(
            "Workflow name must not contain control characters.",
        ));
    }
    if doc.nodes.len() > MAX_NODES {
        return Err(WorkflowProblem::new(format!(
            "This workflow has {} nodes, more than the {MAX_NODES} supported.",
            doc.nodes.len()
        )));
    }
    if doc.edges.len() > MAX_EDGES {
        return Err(WorkflowProblem::new(format!(
            "This workflow has {} connections, more than the {MAX_EDGES} supported.",
            doc.edges.len()
        )));
    }

    let mut by_id: HashMap<&str, &WorkflowNode> = HashMap::new();
    for node in &doc.nodes {
        if !is_valid_node_id(&node.id) {
            return Err(WorkflowProblem::new(format!(
                "Node id \"{}\" is not a valid id.",
                node.id
            )));
        }
        if by_id.insert(node.id.as_str(), node).is_some() {
            return Err(WorkflowProblem::at(
                node,
                format!("Two nodes share the id \"{}\".", node.id),
            ));
        }
        if let Some(label) = &node.label {
            if label.chars().count() > MAX_NODE_LABEL_CHARS {
                return Err(WorkflowProblem::at(
                    node,
                    format!(
                        "The label for \"{}\" is longer than {MAX_NODE_LABEL_CHARS} characters.",
                        node.title()
                    ),
                ));
            }
        }
        if let Some(position) = node.position {
            if !position.x.is_finite() || !position.y.is_finite() {
                return Err(WorkflowProblem::at(
                    node,
                    format!("\"{}\" has an invalid canvas position.", node.title()),
                ));
            }
        }
    }
    if let Some(viewport) = doc.viewport {
        if !viewport.x.is_finite() || !viewport.y.is_finite() || !viewport.zoom.is_finite() {
            return Err(WorkflowProblem::new(
                "The saved canvas view is invalid. Fit the view and save again.",
            ));
        }
    }
    Ok(())
}

/// Exactly one Start and one End, one linear path, no branches, loops or orphans.
fn check_graph(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    let mut by_id: HashMap<&str, &WorkflowNode> = HashMap::new();
    for node in &doc.nodes {
        by_id.insert(node.id.as_str(), node);
    }

    // Exactly one Start and one End, checked before the path walk so the message names
    // the real problem instead of "the path does not reach End".
    let starts: Vec<&WorkflowNode> = doc
        .nodes
        .iter()
        .filter(|n| matches!(n.kind, NodeKind::Start))
        .collect();
    let ends: Vec<&WorkflowNode> = doc
        .nodes
        .iter()
        .filter(|n| matches!(n.kind, NodeKind::End))
        .collect();
    match starts.len() {
        0 => {
            return Err(WorkflowProblem::new(
                "Add a Start node: the workflow needs one.",
            ))
        }
        1 => {}
        n => {
            return Err(WorkflowProblem::new(format!(
                "A workflow can have only one Start node (found {n})."
            )))
        }
    }
    match ends.len() {
        0 => {
            return Err(WorkflowProblem::new(
                "Add an End node: the workflow needs one.",
            ))
        }
        1 => {}
        n => {
            return Err(WorkflowProblem::new(format!(
                "A workflow can have only one End node (found {n})."
            )))
        }
    }

    // Connections must reference real nodes, and each pair may exist only once.
    let mut seen_pairs: HashSet<(&str, &str)> = HashSet::new();
    for edge in &doc.edges {
        if edge.id.is_empty() || edge.id.chars().count() > 64 {
            return Err(WorkflowProblem::new("A connection has an invalid id."));
        }
        if !by_id.contains_key(edge.source.as_str()) {
            return Err(WorkflowProblem::new(format!(
                "A connection starts at \"{}\", which is not in this workflow.",
                edge.source
            )));
        }
        if !by_id.contains_key(edge.target.as_str()) {
            return Err(WorkflowProblem::new(format!(
                "A connection ends at \"{}\", which is not in this workflow.",
                edge.target
            )));
        }
        if edge.source == edge.target {
            let node = by_id[edge.source.as_str()];
            return Err(WorkflowProblem::at(
                node,
                format!("\"{}\" is connected to itself.", node.title()),
            ));
        }
        if !seen_pairs.insert((edge.source.as_str(), edge.target.as_str())) {
            return Err(WorkflowProblem::new(
                "Two connections join the same pair of nodes.",
            ));
        }
    }

    // Linear only: at most one connection in and out of every node.
    let mut incoming: HashMap<&str, usize> = HashMap::new();
    let mut outgoing: HashMap<&str, usize> = HashMap::new();
    for edge in &doc.edges {
        *outgoing.entry(edge.source.as_str()).or_default() += 1;
        *incoming.entry(edge.target.as_str()).or_default() += 1;
    }
    for node in &doc.nodes {
        let out = outgoing.get(node.id.as_str()).copied().unwrap_or(0);
        let inc = incoming.get(node.id.as_str()).copied().unwrap_or(0);
        let is_start = matches!(node.kind, NodeKind::Start);
        let is_end = matches!(node.kind, NodeKind::End);
        if is_start {
            if inc > 0 {
                return Err(WorkflowProblem::at(
                    node,
                    "The Start node cannot have an incoming connection.",
                ));
            }
            if out != 1 {
                return Err(WorkflowProblem::at(
                    node,
                    format!("The Start node needs exactly one outgoing connection (has {out})."),
                ));
            }
        } else if is_end {
            if out > 0 {
                return Err(WorkflowProblem::at(
                    node,
                    "The End node cannot have an outgoing connection.",
                ));
            }
            if inc != 1 {
                return Err(WorkflowProblem::at(
                    node,
                    format!("The End node needs exactly one incoming connection (has {inc})."),
                ));
            }
        } else {
            if inc > 1 || out > 1 {
                return Err(WorkflowProblem::at(
                    node,
                    format!(
                        "\"{}\" has {inc} incoming and {out} outgoing connections. Only a single linear path is supported.",
                        node.title()
                    ),
                ));
            }
            if inc == 0 || out == 0 {
                return Err(WorkflowProblem::at(
                    node,
                    format!(
                        "\"{}\" is not connected to the Start → End path.",
                        node.title()
                    ),
                ));
            }
        }
    }

    // Walk the single path from Start. Revisiting a node can only be a cycle.
    let mut next: HashMap<&str, &str> = HashMap::new();
    for edge in &doc.edges {
        next.insert(edge.source.as_str(), edge.target.as_str());
    }
    let mut visited: Vec<&str> = Vec::new();
    let mut seen: HashSet<&str> = HashSet::new();
    let mut cursor = starts[0].id.as_str();
    loop {
        if !seen.insert(cursor) {
            let node = by_id[cursor];
            return Err(WorkflowProblem::at(
                node,
                format!(
                    "\"{}\" is part of a loop. Loops are not supported.",
                    node.title()
                ),
            ));
        }
        visited.push(cursor);
        let Some(target) = next.get(cursor) else {
            let node = by_id[cursor];
            return Err(WorkflowProblem::at(
                node,
                format!(
                    "\"{}\" has no outgoing connection, so the path never reaches End.",
                    node.title()
                ),
            ));
        };
        cursor = target;
        if matches!(by_id[cursor].kind, NodeKind::End) {
            if !seen.insert(cursor) {
                unreachable!("a single End node cannot be reached twice");
            }
            visited.push(cursor);
            break;
        }
    }

    for node in &doc.nodes {
        if !visited.contains(&node.id.as_str()) {
            return Err(WorkflowProblem::at(
                node,
                format!(
                    "\"{}\" is not on the Start → End path. Connect it or delete it.",
                    node.title()
                ),
            ));
        }
    }

    Ok(())
}

/// Full validation plus plan building, resolving every Run Macro node.
pub fn build_plan(
    doc: &WorkflowDocument,
    macros: &dyn MacroLookup,
) -> Result<WorkflowPlan, WorkflowProblem> {
    validate_structure(doc)?;

    let start = doc
        .nodes
        .iter()
        .find(|n| matches!(n.kind, NodeKind::Start))
        .expect("validated workflows have a Start node");

    let mut edges_by_source: HashMap<&str, &str> = HashMap::new();
    for edge in &doc.edges {
        edges_by_source.insert(edge.source.as_str(), edge.target.as_str());
    }

    let mut steps: Vec<PlannedStep> = Vec::new();
    let mut total_delay = 0u64;
    let mut cursor = Some(start.id.as_str());
    while let Some(current) = cursor {
        let node = doc
            .node(current)
            .expect("validated workflows only reference existing nodes");
        match &node.kind {
            NodeKind::Start | NodeKind::End => {}
            NodeKind::MouseClick {
                button,
                x,
                y,
                count,
                interval_ms,
            } => {
                if *count == 0 || *count > MAX_CLICK_COUNT {
                    return Err(bad_config(
                        node,
                        format!("set a click count from 1 to {MAX_CLICK_COUNT}."),
                    ));
                }
                if *interval_ms > MAX_CLICK_INTERVAL_MS {
                    return Err(bad_config(
                        node,
                        format!("set an interval of at most {MAX_CLICK_INTERVAL_MS} ms."),
                    ));
                }
                if x.unsigned_abs() > MAX_COORDINATE as u32
                    || y.unsigned_abs() > MAX_COORDINATE as u32
                {
                    return Err(bad_config(
                        node,
                        format!("keep coordinates within ±{MAX_COORDINATE}."),
                    ));
                }
                steps.push(PlannedStep {
                    node_id: node.id.clone(),
                    title: node.title(),
                    action: PlannedAction::MouseClick {
                        button: *button,
                        x: *x,
                        y: *y,
                        count: *count,
                        interval: Duration::from_millis(*interval_ms),
                    },
                });
            }
            NodeKind::KeyPress {
                combo,
                hold_ms,
                count,
                interval_ms,
            } => {
                let parsed = KeyCombo::parse(combo).map_err(|e| bad_config(node, e.to_string()))?;
                if *hold_ms > MAX_KEY_HOLD_MS {
                    return Err(bad_config(
                        node,
                        format!("set a hold of at most {MAX_KEY_HOLD_MS} ms."),
                    ));
                }
                if *count == 0 || *count > MAX_KEY_COUNT {
                    return Err(bad_config(
                        node,
                        format!("set a repeat count from 1 to {MAX_KEY_COUNT}."),
                    ));
                }
                if *interval_ms > MAX_KEY_INTERVAL_MS {
                    return Err(bad_config(
                        node,
                        format!("set an interval of at most {MAX_KEY_INTERVAL_MS} ms."),
                    ));
                }
                steps.push(PlannedStep {
                    node_id: node.id.clone(),
                    title: node.title(),
                    action: PlannedAction::KeyPress {
                        plan: PressPlan {
                            combo: parsed,
                            hold_ms: *hold_ms,
                            interval_ms: *interval_ms,
                            start_delay_ms: 0,
                            repeat_count: Some(u64::from(*count)),
                        },
                    },
                });
            }
            NodeKind::Delay { duration_ms } => {
                if *duration_ms > MAX_NODE_DELAY_MS {
                    return Err(bad_config(
                        node,
                        format!("set a delay of at most {MAX_NODE_DELAY_MS} ms."),
                    ));
                }
                total_delay = total_delay.saturating_add(*duration_ms);
                if total_delay > MAX_TOTAL_DELAY_MS {
                    return Err(WorkflowProblem::new(format!(
                        "The delays in this workflow add up to more than {MAX_TOTAL_DELAY_MS} ms."
                    )));
                }
                steps.push(PlannedStep {
                    node_id: node.id.clone(),
                    title: node.title(),
                    action: PlannedAction::Delay {
                        duration: Duration::from_millis(*duration_ms),
                    },
                });
            }
            NodeKind::RunMacro {
                macro_id,
                repeat_count,
                speed,
            } => {
                if !is_valid_macro_id(macro_id) {
                    return Err(bad_config(node, "choose a saved macro."));
                }
                if !(1..=MAX_REPEAT).contains(repeat_count) {
                    return Err(bad_config(
                        node,
                        format!("set a repeat count from 1 to {MAX_REPEAT}."),
                    ));
                }
                if !speed.is_finite() || !(MIN_SPEED..=MAX_SPEED).contains(speed) {
                    return Err(bad_config(
                        node,
                        format!("set a speed from {MIN_SPEED}× to {MAX_SPEED}×."),
                    ));
                }
                let macro_doc = macros.load(macro_id).map_err(|e| {
                    bad_config(
                        node,
                        format!("the macro could not be loaded: {e} Delete this node or choose another macro."),
                    )
                })?;
                crate::macros::validate::validate(&macro_doc).map_err(|e| {
                    bad_config(
                        node,
                        format!("the macro \"{}\" is not valid: {e}", macro_doc.name),
                    )
                })?;
                let plan = PlaybackPlan::build(&macro_doc.events, *repeat_count, *speed, 0)
                    .map_err(|e| bad_config(node, e))?;
                steps.push(PlannedStep {
                    node_id: node.id.clone(),
                    title: node.title(),
                    action: PlannedAction::RunMacro {
                        name: macro_doc.name,
                        plan,
                    },
                });
            }
        }
        cursor = edges_by_source.get(current).copied();
    }

    Ok(WorkflowPlan { steps })
}

fn bad_config(node: &WorkflowNode, detail: impl Into<String>) -> WorkflowProblem {
    WorkflowProblem::at(
        node,
        format!("Node \"{}\": {}", node.title(), detail.into()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clicker::config::MouseButton;
    use crate::macros::model::{EventKind, MacroEvent};
    use crate::workflows::model::WorkflowEdge;
    use std::collections::HashMap;

    struct FakeMacros(HashMap<String, MacroDocument>);

    impl FakeMacros {
        fn empty() -> Self {
            Self(HashMap::new())
        }
        fn with(doc: MacroDocument) -> Self {
            let mut map = HashMap::new();
            map.insert(doc.id.clone(), doc);
            Self(map)
        }
    }

    impl MacroLookup for FakeMacros {
        fn load(&self, id: &str) -> Result<MacroDocument, String> {
            self.0
                .get(id)
                .cloned()
                .ok_or_else(|| format!("Macro \"{id}\" was not found."))
        }
    }

    fn macro_doc() -> MacroDocument {
        let mut doc = MacroDocument::new("Type hi", "m-1-abc");
        doc.events = vec![
            MacroEvent::new(0, EventKind::MouseMove { x: 10, y: 20 }),
            MacroEvent::new(
                0,
                EventKind::MouseDown {
                    button: MouseButton::Left,
                },
            ),
            MacroEvent::new(
                10,
                EventKind::MouseUp {
                    button: MouseButton::Left,
                },
            ),
        ];
        doc
    }

    /// Start → the given nodes in order → End.
    fn chain(middle: Vec<WorkflowNode>) -> WorkflowDocument {
        let mut doc = WorkflowDocument::new("Test", "w-1");
        doc.nodes.clear();
        doc.edges.clear();
        doc.nodes
            .push(WorkflowNode::new("start-1", NodeKind::Start));
        doc.nodes.extend(middle);
        doc.nodes.push(WorkflowNode::new("end-1", NodeKind::End));
        let ids: Vec<String> = doc.nodes.iter().map(|n| n.id.clone()).collect();
        for (index, pair) in ids.windows(2).enumerate() {
            doc.edges.push(WorkflowEdge::new(
                format!("e-{index}"),
                pair[0].clone(),
                pair[1].clone(),
            ));
        }
        doc
    }

    /// Start → Delay → End.
    fn linear() -> WorkflowDocument {
        chain(vec![WorkflowNode::new(
            "n-delay",
            NodeKind::Delay { duration_ms: 40 },
        )])
    }

    #[test]
    fn a_new_workflow_is_a_draft_that_needs_a_path() {
        let doc = WorkflowDocument::new("New", "w-1");
        validate_draft(&doc).unwrap();
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("Start node"), "{err:?}");
        assert!(build_plan(&doc, &FakeMacros::empty()).is_err());
    }

    #[test]
    fn a_single_step_path_is_valid() {
        let plan = build_plan(&linear(), &FakeMacros::empty()).unwrap();
        assert_eq!(plan.len(), 1);
    }

    #[test]
    fn missing_start_is_rejected() {
        let mut doc = WorkflowDocument::new("Test", "w-1");
        doc.nodes.retain(|n| !matches!(n.kind, NodeKind::Start));
        doc.edges.clear();
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("Add a Start node"), "{err:?}");
    }

    #[test]
    fn missing_end_is_rejected() {
        let mut doc = WorkflowDocument::new("Test", "w-1");
        doc.nodes.retain(|n| !matches!(n.kind, NodeKind::End));
        doc.edges.clear();
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("Add an End node"), "{err:?}");
    }

    #[test]
    fn multiple_starts_are_rejected() {
        let mut doc = WorkflowDocument::new("Test", "w-1");
        doc.nodes
            .push(WorkflowNode::new("start-2", NodeKind::Start));
        doc.edges.push(WorkflowEdge::new("e-x", "start-2", "end-1"));
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("only one Start"), "{err:?}");
    }

    #[test]
    fn a_branch_is_rejected() {
        let mut doc = linear();
        doc.nodes.push(WorkflowNode::new(
            "n-extra",
            NodeKind::Delay { duration_ms: 5 },
        ));
        // Start now has two outgoing connections; a merge anywhere implies the same.
        doc.edges
            .push(WorkflowEdge::new("e-3", "start-1", "n-extra"));
        doc.edges.push(WorkflowEdge::new("e-4", "n-extra", "end-1"));
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("Start node"), "{err:?}");
        assert!(err.message.contains("exactly one outgoing"), "{err:?}");
    }

    #[test]
    fn a_self_cycle_is_rejected() {
        let mut doc = chain(vec![WorkflowNode::new(
            "n-a",
            NodeKind::Delay { duration_ms: 1 },
        )]);
        doc.edges.push(WorkflowEdge::new("e-self", "n-a", "n-a"));
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("connected to itself"), "{err:?}");
    }

    #[test]
    fn a_disconnected_node_is_rejected() {
        let mut doc = linear();
        doc.nodes.push(WorkflowNode::new(
            "n-orphan",
            NodeKind::Delay { duration_ms: 5 },
        ));
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("not connected"), "{err:?}");
        assert_eq!(err.node_id.as_deref(), Some("n-orphan"));
    }

    #[test]
    fn an_unreachable_end_is_rejected() {
        let mut doc = WorkflowDocument::new("Test", "w-1");
        doc.edges.clear();
        // Start has no outgoing edge at all.
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("outgoing connection"), "{err:?}");
    }

    #[test]
    fn a_connection_to_a_missing_node_is_rejected() {
        let mut doc = linear();
        doc.edges
            .push(WorkflowEdge::new("e-3", "n-delay", "n-missing"));
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("not in this workflow"), "{err:?}");
    }

    #[test]
    fn unsupported_schema_version_is_rejected() {
        let mut doc = WorkflowDocument::new("Test", "w-1");
        doc.schema_version = 99;
        let err = validate_structure(&doc).unwrap_err();
        assert!(err.message.contains("schema version 99"), "{err:?}");
    }

    #[test]
    fn plan_follows_the_linear_path_in_order() {
        let mut doc = linear();
        doc.nodes.push(WorkflowNode::new(
            "n-click",
            NodeKind::MouseClick {
                button: MouseButton::Right,
                x: 400,
                y: 300,
                count: 2,
                interval_ms: 30,
            },
        ));
        doc.nodes.push(WorkflowNode::new(
            "n-key",
            NodeKind::KeyPress {
                combo: "Ctrl+Shift+H".into(),
                hold_ms: 40,
                count: 3,
                interval_ms: 100,
            },
        ));
        doc.edges.clear();
        doc.edges
            .push(WorkflowEdge::new("e-1", "start-1", "n-delay"));
        doc.edges
            .push(WorkflowEdge::new("e-2", "n-delay", "n-click"));
        doc.edges.push(WorkflowEdge::new("e-3", "n-click", "n-key"));
        doc.edges.push(WorkflowEdge::new("e-4", "n-key", "end-1"));

        let plan = build_plan(&doc, &FakeMacros::empty()).unwrap();
        let ids: Vec<&str> = plan.steps.iter().map(|s| s.node_id.as_str()).collect();
        assert_eq!(ids, vec!["n-delay", "n-click", "n-key"]);
        assert_eq!(
            plan.steps[0].action,
            PlannedAction::Delay {
                duration: Duration::from_millis(40)
            }
        );
        match &plan.steps[2].action {
            PlannedAction::KeyPress { plan } => {
                assert_eq!(plan.repeat_count, Some(3));
                assert_eq!(plan.hold_ms, 40);
                assert_eq!(plan.combo.label(), "Ctrl+Shift+H");
            }
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn bad_node_config_is_rejected_with_its_node_id() {
        let doc = chain(vec![WorkflowNode::new(
            "n-key",
            NodeKind::KeyPress {
                combo: "Banana".into(),
                hold_ms: 0,
                count: 1,
                interval_ms: 0,
            },
        )]);
        let err = build_plan(&doc, &FakeMacros::empty()).unwrap_err();
        assert_eq!(err.node_id.as_deref(), Some("n-key"));
        assert!(err.message.contains("Unknown key"), "{err:?}");
        assert!(err.message.starts_with("Node \"Press Banana\""), "{err:?}");
    }

    #[test]
    fn out_of_range_values_are_rejected() {
        let doc = chain(vec![WorkflowNode::new(
            "n-click",
            NodeKind::MouseClick {
                button: MouseButton::Left,
                x: 2_000_000,
                y: 0,
                count: 1,
                interval_ms: 0,
            },
        )]);
        let err = build_plan(&doc, &FakeMacros::empty()).unwrap_err();
        assert!(err.message.contains("coordinates"), "{err:?}");

        let doc = chain(vec![WorkflowNode::new(
            "n-delay",
            NodeKind::Delay {
                duration_ms: MAX_NODE_DELAY_MS + 1,
            },
        )]);
        let err = build_plan(&doc, &FakeMacros::empty()).unwrap_err();
        assert!(err.message.contains("at most"), "{err:?}");
    }

    #[test]
    fn a_missing_macro_is_reported_on_its_node() {
        let doc = chain(vec![WorkflowNode::new(
            "n-macro",
            NodeKind::RunMacro {
                macro_id: "m-404-zzz".into(),
                repeat_count: 1,
                speed: 1.0,
            },
        )]);
        let err = build_plan(&doc, &FakeMacros::empty()).unwrap_err();
        assert_eq!(err.node_id.as_deref(), Some("n-macro"));
        assert!(err.message.contains("could not be loaded"), "{err:?}");
        assert!(err.message.contains("m-404-zzz"), "{err:?}");
    }

    #[test]
    fn a_run_macro_node_resolves_its_plan() {
        let doc = chain(vec![WorkflowNode::new(
            "n-macro",
            NodeKind::RunMacro {
                macro_id: "m-1-abc".into(),
                repeat_count: 2,
                speed: 2.0,
            },
        )]);
        let plan = build_plan(&doc, &FakeMacros::with(macro_doc())).unwrap();
        match &plan.steps[0].action {
            PlannedAction::RunMacro { name, plan } => {
                assert_eq!(name, "Type hi");
                assert_eq!(plan.repeat_count, 2);
                assert_eq!(plan.speed, 2.0);
                assert_eq!(plan.steps.len(), 3);
            }
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn an_invalid_macro_is_rejected_before_running() {
        let doc = chain(vec![WorkflowNode::new(
            "n-macro",
            NodeKind::RunMacro {
                macro_id: "m-1-bad".into(),
                repeat_count: 1,
                speed: 1.0,
            },
        )]);
        // A macro that ends with a key held down cannot be replayed safely.
        let mut bad = MacroDocument::new("Bad", "m-1-bad");
        bad.events = vec![MacroEvent::new(0, EventKind::KeyDown { key: "A".into() })];
        let err = build_plan(&doc, &FakeMacros::with(bad)).unwrap_err();
        assert!(err.message.contains("not valid"), "{err:?}");
    }

    #[test]
    fn the_total_delay_limit_is_enforced() {
        let mut doc = WorkflowDocument::new("Long", "w-1");
        doc.nodes.clear();
        doc.edges.clear();
        doc.nodes
            .push(WorkflowNode::new("start-1", NodeKind::Start));
        doc.nodes.push(WorkflowNode::new("end-1", NodeKind::End));
        let mut previous = "start-1".to_string();
        for i in 0..7 {
            let id = format!("n-{i}");
            doc.nodes.push(WorkflowNode::new(
                id.clone(),
                NodeKind::Delay {
                    duration_ms: MAX_NODE_DELAY_MS,
                },
            ));
            doc.edges
                .push(WorkflowEdge::new(format!("e-{i}"), previous, id.clone()));
            previous = id;
        }
        doc.edges
            .push(WorkflowEdge::new("e-last", previous, "end-1"));
        let err = build_plan(&doc, &FakeMacros::empty()).unwrap_err();
        assert!(err.message.contains("add up to more than"), "{err:?}");
    }
}
