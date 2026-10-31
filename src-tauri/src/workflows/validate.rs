//! Workflow validation and program building.
//!
//! Every check runs before a single input event is sent. Schema 1 files carry no
//! variables or branch/loop nodes; schema 2 documents add them. Both are checked as a
//! structured graph: named ports disambiguate branches, joins are allowed, and only a
//! Loop's body back-edge (target port `body`) may form a cycle. The result is a
//! resolved program with no text parsing or file access left for the executor.

use super::model::{
    is_valid_node_id, is_valid_variable_name, Comparison, ConditionSpec, LoopMode, NodeKind,
    Operand, Port, VariableDef, VariableType, VariableValue, WorkflowDocument, WorkflowEdge,
    WorkflowNode, MAX_CLICK_COUNT, MAX_CLICK_INTERVAL_MS, MAX_COORDINATE, MAX_EDGES, MAX_KEY_COUNT,
    MAX_KEY_HOLD_MS, MAX_KEY_INTERVAL_MS, MAX_LOOP_COUNT, MAX_LOOP_DEPTH, MAX_NODES,
    MAX_NODE_DELAY_MS, MAX_STRING_VALUE_CHARS, MAX_TOTAL_DELAY_MS, MAX_VARIABLES,
    MAX_WORKFLOW_NAME_CHARS, MIN_WORKFLOW_SCHEMA_VERSION,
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
        mode: crate::input::coordinates::CoordinateMode,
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
    SetVariable {
        name: String,
        value: VariableValue,
    },
    IncrementVariable {
        name: String,
        by: f64,
    },
    Condition {
        condition: ConditionSpec,
    },
    Loop {
        mode: LoopMode,
    },
}

/// One executable node, retained in the old flat shape for tests and simple plans.
#[derive(Debug, Clone, PartialEq)]
pub struct PlannedStep {
    pub node_id: String,
    pub title: String,
    pub action: PlannedAction,
}

/// A run-time move from one node to another. `target_port` is `Body` only when a
/// loop body returns to its Loop header; every other transition uses `Next`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Transition {
    pub target: String,
    pub target_port: Port,
}

/// One resolved node in the cursor program. Unused ports stay `None`.
#[derive(Debug, Clone, PartialEq)]
pub struct PlannedNode {
    pub node_id: String,
    pub title: String,
    /// Safe name for the execution trace: the user's label, or a generic action
    /// name. It never contains key combinations or fixed click coordinates.
    pub trace_title: String,
    pub action: PlannedAction,
    pub next: Option<Transition>,
    pub true_branch: Option<Transition>,
    pub false_branch: Option<Transition>,
    pub body: Option<Transition>,
    pub exit: Option<Transition>,
}

/// The validated cursor program. Start and End are not executable nodes; a `None`
/// transition means the run reached End.
#[derive(Debug, Clone, PartialEq)]
pub struct WorkflowPlan {
    pub start: Option<String>,
    pub nodes: HashMap<String, PlannedNode>,
    pub variables: Vec<VariableDef>,
    pub total: usize,
}

impl WorkflowPlan {
    /// First window-relative click, so a real run can be refused before any input when
    /// no target is locked. Resolution still happens again immediately before dispatch.
    pub fn first_window_click(&self) -> Option<crate::input::coordinates::CoordinateSpec> {
        self.nodes.values().find_map(|node| match &node.action {
            PlannedAction::MouseClick {
                mode: crate::input::coordinates::CoordinateMode::Window,
                x,
                y,
                ..
            } => Some(crate::input::coordinates::CoordinateSpec::window(*x, *y)),
            _ => None,
        })
    }

    /// Builds a simple linear program for tests and for callers that already have
    /// resolved steps. The last step has no successor, so the run completes there.
    pub fn linear(steps: Vec<PlannedStep>) -> Self {
        let ids: Vec<String> = steps.iter().map(|step| step.node_id.clone()).collect();
        let start = ids.first().cloned();
        let total = steps.len();
        let mut nodes = HashMap::new();
        for (index, step) in steps.into_iter().enumerate() {
            let next = ids.get(index + 1).map(|target| Transition {
                target: target.clone(),
                target_port: Port::Next,
            });
            nodes.insert(
                step.node_id.clone(),
                PlannedNode {
                    node_id: step.node_id,
                    title: step.title.clone(),
                    trace_title: step.title,
                    action: step.action,
                    next,
                    true_branch: None,
                    false_branch: None,
                    body: None,
                    exit: None,
                },
            );
        }
        Self {
            start,
            nodes,
            variables: Vec::new(),
            total,
        }
    }

    /// Number of executable nodes in the program (loop repetitions count at run time).
    pub fn len(&self) -> usize {
        self.total
    }

    pub fn is_empty(&self) -> bool {
        self.total == 0
    }
}

/// Draft checks: everything that must be true of the file itself, without requiring
/// a runnable graph. Saving and importing use this, so a half-built workflow can be
/// kept; running always uses [`build_plan`], which enforces the full rules.
pub fn validate_draft(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    check_header_and_nodes(doc)
}

/// Structural, variable and node-configuration checks that need no macro lookup.
pub fn validate_structure(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    check_header_and_nodes(doc)?;
    check_graph(doc)?;
    check_variable_configs(doc)?;
    check_node_configs(doc)
}

/// One blocking issue for the Workflow Issues panel. Validation remains single-source:
/// the message is exactly the error the runner would stop on, and the suggestion only
/// explains it. A valid document returns `None`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowIssue {
    /// Currently every blocking issue is an error; the field leaves room for advisory
    /// warnings without changing the panel's shape.
    pub severity: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node_title: Option<String>,
    pub suggestion: String,
}

/// Returns the authoritative first reason this workflow cannot run. The same
/// `build_plan` call is used by Run, so the editor cannot show a different rule set.
pub fn check(doc: &WorkflowDocument, macros: &dyn MacroLookup) -> Option<WorkflowIssue> {
    match build_plan(doc, macros) {
        Ok(_) => None,
        Err(problem) => {
            let node = problem
                .node_id
                .as_deref()
                .and_then(|id| doc.node(id))
                .map(|node| node.title());
            Some(WorkflowIssue {
                severity: "error".into(),
                suggestion: suggestion_for(&problem.message).into(),
                message: problem.message,
                node_id: problem.node_id,
                node_title: node,
            })
        }
    }
}

/// Plain-English next step for the current blocking error. It never changes the
/// validation rule; it only tells the user where to start.
fn suggestion_for(message: &str) -> &'static str {
    let lower = message.to_ascii_lowercase();
    if lower.contains("schema version") || lower.contains("save the workflow to upgrade") {
        return "Save the workflow to upgrade it to schema 2, then try again.";
    }
    if lower.contains("needs exactly one next connection")
        || lower.contains("only has a next output")
        || lower.contains("cannot have an outgoing connection")
    {
        return "Drag from a named output dot to the next node's input dot.";
    }
    if lower.contains("condition") && lower.contains("true") && lower.contains("false") {
        return "Connect both the True and False outputs to a node or to End.";
    }
    if lower.contains("loop") {
        return "Connect the Loop's Body and Exit outputs, and return every body path to the Loop's Body input.";
    }
    if lower.contains("not declared") {
        return "Add the variable in the Variables panel, or choose one that exists.";
    }
    if lower.contains("type") && (lower.contains("compare") || lower.contains("mismatch")) {
        return "Choose values of the same type for both sides of the comparison.";
    }
    if lower.contains("macro") {
        return "Choose a saved macro, or record it again before running.";
    }
    if lower.contains("not connected") || lower.contains("not reachable") {
        return "Connect this node to the Start path, or delete it.";
    }
    if lower.contains("cycle") || lower.contains("back-edge") {
        return "Use a Loop for repetition; only a Loop's Body back-edge may go backwards.";
    }
    if lower.contains("name") {
        return "Give the workflow a short name above the canvas.";
    }
    if lower.contains("step execution limit") || lower.contains("iteration limit") {
        return "Reduce the loop count or add a condition that eventually becomes false.";
    }
    "Select the highlighted node and fix its setting, then check again."
}

/// Generic, safe trace name for an unlabelled node. Input values never appear here.
fn trace_title(node: &WorkflowNode) -> String {
    if let Some(label) = node
        .label
        .as_ref()
        .map(|label| label.trim())
        .filter(|label| !label.is_empty())
    {
        return label.to_string();
    }
    match &node.kind {
        NodeKind::Start => "Start",
        NodeKind::End => "End",
        NodeKind::MouseClick { .. } => "Mouse click",
        NodeKind::KeyPress { .. } => "Key press",
        NodeKind::Delay { .. } => "Delay",
        NodeKind::RunMacro { .. } => "Run macro",
        NodeKind::SetVariable { .. } => "Store a value",
        NodeKind::IncrementVariable { .. } => "Add to a number",
        NodeKind::Condition { .. } => "If this is true",
        NodeKind::Loop { .. } => "Repeat",
    }
    .into()
}

/// Header, limits, ids, labels, variables, positions and the canvas view.
fn check_header_and_nodes(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    if doc.schema_version < MIN_WORKFLOW_SCHEMA_VERSION
        || doc.schema_version > super::model::WORKFLOW_SCHEMA_VERSION
    {
        return Err(WorkflowProblem::new(format!(
            "Unsupported workflow schema version {} (this build supports {}–{}).",
            doc.schema_version,
            MIN_WORKFLOW_SCHEMA_VERSION,
            super::model::WORKFLOW_SCHEMA_VERSION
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
    if doc.variables.len() > MAX_VARIABLES {
        return Err(WorkflowProblem::new(format!(
            "This workflow has {} variables, more than the {MAX_VARIABLES} supported.",
            doc.variables.len()
        )));
    }
    let mut variable_names: HashSet<&str> = HashSet::new();
    for variable in &doc.variables {
        if !is_valid_variable_name(&variable.name) {
            return Err(WorkflowProblem::new(format!(
                "Variable name \"{}\" is not valid. Use letters, digits and underscores, starting with a letter or underscore.",
                variable.name
            )));
        }
        if !variable_names.insert(variable.name.as_str()) {
            return Err(WorkflowProblem::new(format!(
                "Two variables share the name \"{}\".",
                variable.name
            )));
        }
        check_value(&variable.initial).map_err(|detail| {
            WorkflowProblem::new(format!("Variable \"{}\": {detail}", variable.name))
        })?;
        if variable.initial.kind() != variable.kind {
            return Err(WorkflowProblem::new(format!(
                "Variable \"{}\" is declared {} but starts with a {} value.",
                variable.name,
                variable.kind.label(),
                variable.initial.kind().label()
            )));
        }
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
        if doc.is_legacy() && is_phase_3b_kind(&node.kind) {
            return Err(WorkflowProblem::at(
                node,
                "Variables, conditions and loops need schema version 2. Save the workflow to upgrade it.",
            ));
        }
    }
    if doc.is_legacy() && !doc.variables.is_empty() {
        return Err(WorkflowProblem::new(
            "Variables need schema version 2. Save the workflow to upgrade it.",
        ));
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

fn is_phase_3b_kind(kind: &NodeKind) -> bool {
    matches!(
        kind,
        NodeKind::SetVariable { .. }
            | NodeKind::IncrementVariable { .. }
            | NodeKind::Condition { .. }
            | NodeKind::Loop { .. }
    )
}

/// Checks that the graph has one Start and one End, uses valid ports, has no
/// uncontrolled cycle and is fully reachable. Joins are allowed; every node has at
/// most one outgoing connection per named port.
fn check_graph(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    let mut by_id: HashMap<&str, &WorkflowNode> = HashMap::new();
    for node in &doc.nodes {
        by_id.insert(node.id.as_str(), node);
    }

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

    let mut outgoing: HashMap<&str, Vec<&WorkflowEdge>> = HashMap::new();
    let mut incoming: HashMap<&str, Vec<&WorkflowEdge>> = HashMap::new();
    let mut out_ports: HashMap<(&str, Port), usize> = HashMap::new();
    let mut in_ports: HashMap<(&str, Port), usize> = HashMap::new();
    let mut pair_seen: HashSet<(&str, &str)> = HashSet::new();
    let mut edge_ids: HashSet<&str> = HashSet::new();

    for edge in &doc.edges {
        if edge.id.is_empty() || edge.id.chars().count() > 64 {
            return Err(WorkflowProblem::new("A connection has an invalid id."));
        }
        if !edge_ids.insert(edge.id.as_str()) {
            return Err(WorkflowProblem::new(
                "Two connections share the same id. Recreate one of them.",
            ));
        }
        let Some(source) = by_id.get(edge.source.as_str()).copied() else {
            return Err(WorkflowProblem::new(format!(
                "A connection starts at \"{}\", which is not in this workflow.",
                edge.source
            )));
        };
        let Some(target) = by_id.get(edge.target.as_str()).copied() else {
            return Err(WorkflowProblem::new(format!(
                "A connection ends at \"{}\", which is not in this workflow.",
                edge.target
            )));
        };
        if edge.source == edge.target {
            return Err(WorkflowProblem::at(
                source,
                format!("\"{}\" is connected to itself.", source.title()),
            ));
        }
        if !pair_seen.insert((edge.source.as_str(), edge.target.as_str())) {
            return Err(WorkflowProblem::new(format!(
                "Two connections join \"{}\" to \"{}\". Use a different port or remove one.",
                source.title(),
                target.title()
            )));
        }

        let source_port = edge.source_port();
        let target_port = edge.target_port();
        match &source.kind {
            NodeKind::Start
            | NodeKind::MouseClick { .. }
            | NodeKind::KeyPress { .. }
            | NodeKind::Delay { .. }
            | NodeKind::RunMacro { .. }
            | NodeKind::SetVariable { .. }
            | NodeKind::IncrementVariable { .. } => {
                if source_port != Port::Next {
                    return Err(WorkflowProblem::at(
                        source,
                        format!(
                            "\"{}\" only has a Next output, not a {} output.",
                            source.title(),
                            source_port.as_str()
                        ),
                    ));
                }
            }
            NodeKind::Condition { .. } => {
                if !matches!(source_port, Port::True | Port::False) {
                    return Err(WorkflowProblem::at(
                        source,
                        "A Condition must use its True or False output, not Next.",
                    ));
                }
            }
            NodeKind::Loop { .. } => {
                if !matches!(source_port, Port::Body | Port::Exit) {
                    return Err(WorkflowProblem::at(
                        source,
                        "A Loop must use its Body or Exit output.",
                    ));
                }
            }
            NodeKind::End => {
                return Err(WorkflowProblem::at(
                    source,
                    "The End node cannot have an outgoing connection.",
                ))
            }
        }

        if matches!(target.kind, NodeKind::Loop { .. }) {
            if !matches!(target_port, Port::Next | Port::Body) {
                return Err(WorkflowProblem::at(
                    target,
                    "A Loop accepts a Next entry or a Body back-edge, not this port.",
                ));
            }
        } else if target_port != Port::Next {
            return Err(WorkflowProblem::at(
                target,
                format!(
                    "\"{}\" has no {} input.",
                    target.title(),
                    target_port.as_str()
                ),
            ));
        }
        if matches!(target.kind, NodeKind::Start) {
            return Err(WorkflowProblem::at(
                target,
                "The Start node cannot have an incoming connection.",
            ));
        }

        outgoing.entry(edge.source.as_str()).or_default().push(edge);
        incoming.entry(edge.target.as_str()).or_default().push(edge);
        *out_ports
            .entry((edge.source.as_str(), source_port))
            .or_default() += 1;
        *in_ports
            .entry((edge.target.as_str(), target_port))
            .or_default() += 1;
    }

    for node in &doc.nodes {
        let next_out = out_ports
            .get(&(node.id.as_str(), Port::Next))
            .copied()
            .unwrap_or(0);
        let true_out = out_ports
            .get(&(node.id.as_str(), Port::True))
            .copied()
            .unwrap_or(0);
        let false_out = out_ports
            .get(&(node.id.as_str(), Port::False))
            .copied()
            .unwrap_or(0);
        let body_out = out_ports
            .get(&(node.id.as_str(), Port::Body))
            .copied()
            .unwrap_or(0);
        let exit_out = out_ports
            .get(&(node.id.as_str(), Port::Exit))
            .copied()
            .unwrap_or(0);
        let incoming_all = incoming.get(node.id.as_str()).map(Vec::len).unwrap_or(0);
        let body_in = in_ports
            .get(&(node.id.as_str(), Port::Body))
            .copied()
            .unwrap_or(0);
        let next_in = in_ports
            .get(&(node.id.as_str(), Port::Next))
            .copied()
            .unwrap_or(0);

        match &node.kind {
            NodeKind::Start => {
                if incoming_all > 0 {
                    return Err(WorkflowProblem::at(
                        node,
                        "The Start node cannot have an incoming connection.",
                    ));
                }
                if next_out != 1 {
                    return Err(WorkflowProblem::at(
                        node,
                        format!(
                            "The Start node needs exactly one Next connection (has {next_out})."
                        ),
                    ));
                }
            }
            NodeKind::End => {
                if incoming_all == 0 {
                    return Err(WorkflowProblem::at(
                        node,
                        "The End node needs at least one incoming connection.",
                    ));
                }
                if next_out + true_out + false_out + body_out + exit_out > 0 {
                    return Err(WorkflowProblem::at(
                        node,
                        "The End node cannot have an outgoing connection.",
                    ));
                }
            }
            NodeKind::Condition { .. } => {
                if next_in == 0 {
                    return Err(WorkflowProblem::at(
                        node,
                        "\"Condition\" is not connected to the Start path.",
                    ));
                }
                if true_out != 1 || false_out != 1 {
                    return Err(WorkflowProblem::at(
                        node,
                        format!(
                            "A Condition needs one True and one False connection (True {true_out}, False {false_out})."
                        ),
                    ));
                }
                if next_out != 0 {
                    return Err(WorkflowProblem::at(
                        node,
                        "A Condition cannot also use a Next connection.",
                    ));
                }
            }
            NodeKind::Loop { .. } => {
                if next_in == 0 {
                    return Err(WorkflowProblem::at(
                        node,
                        "A Loop needs a Next entry from the code before it.",
                    ));
                }
                if body_out != 1 || exit_out != 1 {
                    return Err(WorkflowProblem::at(
                        node,
                        format!(
                            "A Loop needs one Body and one Exit connection (Body {body_out}, Exit {exit_out})."
                        ),
                    ));
                }
                if body_in != 1 {
                    return Err(WorkflowProblem::at(
                        node,
                        format!(
                            "A Loop needs exactly one Body back-edge into its body input (has {body_in})."
                        ),
                    ));
                }
                if next_out != 0 {
                    return Err(WorkflowProblem::at(
                        node,
                        "A Loop cannot also use a Next connection.",
                    ));
                }
            }
            _ => {
                if incoming_all == 0 {
                    return Err(WorkflowProblem::at(
                        node,
                        format!("\"{}\" is not connected to the Start path.", node.title()),
                    ));
                }
                if next_out > 1 {
                    return Err(WorkflowProblem::at(
                        node,
                        format!(
                            "\"{}\" has more than one Next connection; use one named output per port.",
                            node.title()
                        ),
                    ));
                }
            }
        }
    }

    // All nodes must be reachable from Start, including every branch and loop body.
    let start_id = starts[0].id.as_str();
    let mut reachable: HashSet<&str> = HashSet::new();
    let mut stack = vec![start_id];
    while let Some(id) = stack.pop() {
        if !reachable.insert(id) {
            continue;
        }
        if let Some(edges) = outgoing.get(id) {
            for edge in edges {
                stack.push(edge.target.as_str());
            }
        }
    }
    for node in &doc.nodes {
        if !reachable.contains(node.id.as_str()) {
            return Err(WorkflowProblem::at(
                node,
                format!(
                    "\"{}\" is not reachable from Start. Connect it or delete it.",
                    node.title()
                ),
            ));
        }
    }

    // Remove the structured loop back-edges, then the graph must be acyclic. This is
    // what permits branches and joins while forbidding arbitrary cycles.
    let mut colors: HashMap<&str, u8> = HashMap::new();
    for node in &doc.nodes {
        if !colors.contains_key(node.id.as_str()) {
            detect_cycle(node.id.as_str(), &outgoing, &by_id, &mut colors)?;
        }
    }

    // Validate each loop as a region: one entry through Body, one back-edge, and no
    // escape to any node outside the region except the loop header itself.
    let mut regions: HashMap<&str, HashSet<&str>> = HashMap::new();
    for node in &doc.nodes {
        if !matches!(node.kind, NodeKind::Loop { .. }) {
            continue;
        }
        let body_edge = outgoing
            .get(node.id.as_str())
            .and_then(|edges| edges.iter().find(|e| e.source_port() == Port::Body))
            .expect("validated loops have a Body edge");
        let body_entry = body_edge.target.as_str();
        if matches!(by_id[body_entry].kind, NodeKind::End) {
            return Err(WorkflowProblem::at(
                node,
                "A Loop body cannot be the End node.",
            ));
        }
        let back_edges: Vec<&&WorkflowEdge> = incoming
            .get(node.id.as_str())
            .map(|edges| {
                edges
                    .iter()
                    .filter(|e| e.target_port() == Port::Body)
                    .collect()
            })
            .unwrap_or_default();
        if back_edges.len() != 1 {
            return Err(WorkflowProblem::at(
                node,
                "A Loop needs exactly one body back-edge.",
            ));
        }
        if let Some(edge) = outgoing
            .get(node.id.as_str())
            .and_then(|edges| edges.iter().find(|e| e.source_port() == Port::Exit))
        {
            if edge.target == body_entry {
                return Err(WorkflowProblem::at(
                    node,
                    "A Loop's Exit cannot re-enter its own body.",
                ));
            }
        }

        let mut body: HashSet<&str> = HashSet::new();
        let mut stack = vec![body_entry];
        while let Some(id) = stack.pop() {
            if id == node.id.as_str() {
                continue;
            }
            if !body.insert(id) {
                continue;
            }
            for edge in outgoing.get(id).into_iter().flatten() {
                if edge.target == node.id.as_str() && edge.target_port() == Port::Body {
                    continue;
                }
                stack.push(edge.target.as_str());
            }
        }
        if body.is_empty() {
            return Err(WorkflowProblem::at(
                node,
                "A Loop body must contain at least one node.",
            ));
        }
        if body.contains(by_id[ends[0].id.as_str()].id.as_str()) {
            return Err(WorkflowProblem::at(
                node,
                "A Loop body must return to its Loop, not reach End directly.",
            ));
        }
        for id in &body {
            for edge in outgoing.get(id).into_iter().flatten() {
                if edge.target == node.id.as_str() {
                    if edge.target_port() != Port::Body {
                        return Err(WorkflowProblem::at(
                            node,
                            "A loop body must return through the Loop's Body input.",
                        ));
                    }
                } else if !body.contains(edge.target.as_str()) {
                    return Err(WorkflowProblem::at(
                        node,
                        "A branch leaves the Loop body. Every body path must return to the Loop.",
                    ));
                }
            }
        }
        // Nothing outside the body may jump into it except the Loop's own Body output.
        for edge in &doc.edges {
            if !body.contains(edge.target.as_str()) {
                continue;
            }
            let from_outside = !body.contains(edge.source.as_str());
            let is_entry = edge.target == body_entry
                && edge.source == node.id
                && edge.source_port() == Port::Body;
            if from_outside && !is_entry {
                return Err(WorkflowProblem::at(
                    node,
                    "A connection outside the Loop enters its body. Use the Loop's Body output instead.",
                ));
            }
        }
        // Exit must leave the region; entering the body again would be a second entry.
        if let Some(edge) = outgoing
            .get(node.id.as_str())
            .and_then(|edges| edges.iter().find(|e| e.source_port() == Port::Exit))
        {
            if body.contains(edge.target.as_str()) {
                return Err(WorkflowProblem::at(
                    node,
                    "A Loop's Exit enters its own body. Point Exit after the loop.",
                ));
            }
        }
        regions.insert(node.id.as_str(), body);
    }

    // Bounded nesting: count how many other loop regions contain each loop.
    for node in &doc.nodes {
        if !matches!(node.kind, NodeKind::Loop { .. }) {
            continue;
        }
        let depth = regions
            .iter()
            .filter(|(id, region)| **id != node.id.as_str() && region.contains(node.id.as_str()))
            .count()
            + 1;
        if depth > MAX_LOOP_DEPTH {
            return Err(WorkflowProblem::at(
                node,
                format!("Loops may be nested at most {MAX_LOOP_DEPTH} levels deep."),
            ));
        }
    }

    Ok(())
}

fn detect_cycle<'a>(
    id: &'a str,
    outgoing: &HashMap<&'a str, Vec<&'a WorkflowEdge>>,
    by_id: &HashMap<&'a str, &'a WorkflowNode>,
    colors: &mut HashMap<&'a str, u8>,
) -> Result<(), WorkflowProblem> {
    colors.insert(id, 1);
    for edge in outgoing.get(id).into_iter().flatten() {
        // A Body back-edge is the one structured cycle a loop may contain.
        if edge.target_port() == Port::Body {
            continue;
        }
        match colors.get(edge.target.as_str()).copied().unwrap_or(0) {
            0 => detect_cycle(edge.target.as_str(), outgoing, by_id, colors)?,
            1 => {
                return Err(WorkflowProblem::at(
                    by_id[edge.target.as_str()],
                    format!(
                        "\"{}\" is part of a cycle. Only a Loop's Body back-edge may repeat.",
                        by_id[edge.target.as_str()].title()
                    ),
                ))
            }
            _ => {}
        }
    }
    colors.insert(id, 2);
    Ok(())
}

/// Variable references and type-compatible comparisons, plus every existing node limit.
fn check_variable_configs(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    let vars: HashMap<&str, &VariableDef> =
        doc.variables.iter().map(|v| (v.name.as_str(), v)).collect();
    for node in &doc.nodes {
        match &node.kind {
            NodeKind::SetVariable { name, value } => {
                if name.trim().is_empty() {
                    return Err(bad_config(node, "choose a variable to store the value in."));
                }
                let variable = vars.get(name.as_str()).ok_or_else(|| {
                    bad_config(node, format!("the variable \"{name}\" is not declared."))
                })?;
                check_value(value).map_err(|detail| bad_config(node, detail))?;
                if value.kind() != variable.kind {
                    return Err(bad_config(
                        node,
                        format!(
                            "the value is a {}, but \"{name}\" is a {}.",
                            value.kind().label(),
                            variable.kind.label()
                        ),
                    ));
                }
            }
            NodeKind::IncrementVariable { name, by } => {
                if name.trim().is_empty() {
                    return Err(bad_config(node, "choose a Number variable to add to."));
                }
                let variable = vars.get(name.as_str()).ok_or_else(|| {
                    bad_config(node, format!("the variable \"{name}\" is not declared."))
                })?;
                if variable.kind != VariableType::Number {
                    return Err(bad_config(
                        node,
                        format!("\"{name}\" is not a number, so it cannot be incremented."),
                    ));
                }
                if !by.is_finite() {
                    return Err(bad_config(node, "the increment must be a finite number."));
                }
            }
            NodeKind::Condition { condition } => validate_condition(node, condition, &vars)?,
            NodeKind::Loop { mode } => {
                if let LoopMode::Count { count } = mode {
                    if *count > MAX_LOOP_COUNT {
                        return Err(bad_config(
                            node,
                            format!("set a loop count from 0 to {MAX_LOOP_COUNT}."),
                        ));
                    }
                }
                if let LoopMode::While { condition } = mode {
                    validate_condition(node, condition, &vars)?;
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn validate_condition(
    node: &WorkflowNode,
    condition: &ConditionSpec,
    vars: &HashMap<&str, &VariableDef>,
) -> Result<(), WorkflowProblem> {
    let left_type = operand_type(node, &condition.left, vars)?;
    if condition.op.is_boolean_check() {
        if condition.right.is_some() {
            return Err(bad_config(
                node,
                format!(
                    "\"{}\" does not take a right-hand value.",
                    condition.op.symbol()
                ),
            ));
        }
        if left_type != VariableType::Boolean {
            return Err(bad_config(
                node,
                format!(
                    "\"{}\" only works on a Boolean, but the left side is a {}.",
                    condition.op.symbol(),
                    left_type.label()
                ),
            ));
        }
        return Ok(());
    }
    let Some(right) = &condition.right else {
        return Err(bad_config(
            node,
            format!(
                "give the {} comparison a right-hand value.",
                condition.op.symbol()
            ),
        ));
    };
    let right_type = operand_type(node, right, vars)?;
    match condition.op {
        Comparison::Eq | Comparison::Ne => {
            if left_type != right_type {
                return Err(bad_config(
                    node,
                    format!(
                        "cannot compare a {} with a {}. Both sides must have the same type.",
                        left_type.label(),
                        right_type.label()
                    ),
                ));
            }
        }
        Comparison::Lt | Comparison::Lte | Comparison::Gt | Comparison::Gte => {
            if left_type != VariableType::Number || right_type != VariableType::Number {
                return Err(bad_config(
                    node,
                    "numeric comparisons need Number values on both sides.",
                ));
            }
        }
        Comparison::IsTrue | Comparison::IsFalse => unreachable!("handled above"),
    }
    Ok(())
}

fn operand_type(
    node: &WorkflowNode,
    operand: &Operand,
    vars: &HashMap<&str, &VariableDef>,
) -> Result<VariableType, WorkflowProblem> {
    match operand {
        Operand::Variable { name } if name.trim().is_empty() => {
            Err(bad_config(node, "choose a variable for this comparison."))
        }
        Operand::Variable { name } => vars
            .get(name.as_str())
            .map(|v| v.kind)
            .ok_or_else(|| bad_config(node, format!("the variable \"{name}\" is not declared."))),
        Operand::Literal { value } => {
            check_value(value).map_err(|detail| bad_config(node, detail))?;
            Ok(value.kind())
        }
    }
}

fn check_value(value: &VariableValue) -> Result<(), String> {
    match value {
        VariableValue::Number(n) if !n.is_finite() => Err("the number must be finite.".into()),
        VariableValue::String(s) if s.chars().count() > MAX_STRING_VALUE_CHARS => Err(format!(
            "the string must be at most {MAX_STRING_VALUE_CHARS} characters."
        )),
        _ => Ok(()),
    }
}

fn check_node_configs(doc: &WorkflowDocument) -> Result<(), WorkflowProblem> {
    let mut total_delay = 0u64;
    for node in &doc.nodes {
        match &node.kind {
            NodeKind::MouseClick {
                count,
                interval_ms,
                x,
                y,
                ..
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
            }
            NodeKind::KeyPress {
                combo,
                hold_ms,
                count,
                interval_ms,
            } => {
                KeyCombo::parse(combo).map_err(|e| bad_config(node, e.to_string()))?;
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
            }
            NodeKind::Delay { duration_ms } => {
                if *duration_ms > MAX_NODE_DELAY_MS {
                    return Err(bad_config(
                        node,
                        format!("set a delay of at most {MAX_NODE_DELAY_MS} ms."),
                    ));
                }
                total_delay = total_delay.saturating_add(*duration_ms);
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
            }
            _ => {}
        }
    }
    if total_delay > MAX_TOTAL_DELAY_MS {
        return Err(WorkflowProblem::new(format!(
            "The delays in this workflow add up to more than {MAX_TOTAL_DELAY_MS} ms."
        )));
    }
    Ok(())
}

/// Full validation plus resolution of every executable node and Run Macro reference.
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
    let end_id = doc
        .nodes
        .iter()
        .find(|n| matches!(n.kind, NodeKind::End))
        .expect("validated workflows have an End node")
        .id
        .as_str();

    let mut transitions: HashMap<&str, HashMap<Port, Option<Transition>>> = HashMap::new();
    for edge in &doc.edges {
        let target = if edge.target == end_id {
            None
        } else {
            Some(Transition {
                target: edge.target.clone(),
                target_port: edge.target_port(),
            })
        };
        transitions
            .entry(edge.source.as_str())
            .or_default()
            .insert(edge.source_port(), target);
    }

    let start_target = transitions
        .get(start.id.as_str())
        .and_then(|ports| ports.get(&Port::Next))
        .and_then(Clone::clone);

    let mut nodes = HashMap::new();
    for node in &doc.nodes {
        let action = match &node.kind {
            NodeKind::Start | NodeKind::End => continue,
            NodeKind::MouseClick {
                button,
                coordinate_mode,
                x,
                y,
                count,
                interval_ms,
            } => PlannedAction::MouseClick {
                button: *button,
                mode: *coordinate_mode,
                x: *x,
                y: *y,
                count: *count,
                interval: Duration::from_millis(*interval_ms),
            },
            NodeKind::KeyPress {
                combo,
                hold_ms,
                count,
                interval_ms,
            } => {
                let parsed = KeyCombo::parse(combo).map_err(|e| bad_config(node, e.to_string()))?;
                PlannedAction::KeyPress {
                    plan: PressPlan {
                        combo: parsed,
                        hold_ms: *hold_ms,
                        interval_ms: *interval_ms,
                        start_delay_ms: 0,
                        repeat_count: Some(u64::from(*count)),
                    },
                }
            }
            NodeKind::Delay { duration_ms } => PlannedAction::Delay {
                duration: Duration::from_millis(*duration_ms),
            },
            NodeKind::RunMacro {
                macro_id,
                repeat_count,
                speed,
            } => {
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
                PlannedAction::RunMacro {
                    name: macro_doc.name,
                    plan,
                }
            }
            NodeKind::SetVariable { name, value } => PlannedAction::SetVariable {
                name: name.clone(),
                value: value.clone(),
            },
            NodeKind::IncrementVariable { name, by } => PlannedAction::IncrementVariable {
                name: name.clone(),
                by: *by,
            },
            NodeKind::Condition { condition } => PlannedAction::Condition {
                condition: condition.clone(),
            },
            NodeKind::Loop { mode } => PlannedAction::Loop { mode: mode.clone() },
        };
        let ports = transitions.get(node.id.as_str());
        let take = |port: Port| ports.and_then(|map| map.get(&port)).and_then(Clone::clone);
        nodes.insert(
            node.id.clone(),
            PlannedNode {
                node_id: node.id.clone(),
                title: node.title(),
                trace_title: trace_title(node),
                action,
                next: take(Port::Next),
                true_branch: take(Port::True),
                false_branch: take(Port::False),
                body: take(Port::Body),
                exit: take(Port::Exit),
            },
        );
    }

    let total = nodes.len();
    Ok(WorkflowPlan {
        start: start_target.map(|transition| transition.target),
        nodes,
        variables: doc.variables.clone(),
        total,
    })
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
    use crate::workflows::model::{
        ConditionSpec, LoopMode, NodeKind, Operand, Port, VariableDef, VariableType, VariableValue,
        WorkflowEdge, WorkflowNode,
    };

    struct FakeMacros(HashMap<String, MacroDocument>);

    impl FakeMacros {
        fn empty() -> Self {
            Self(HashMap::new())
        }

        fn with(doc: MacroDocument) -> Self {
            Self(HashMap::from([(doc.id.clone(), doc)]))
        }
    }

    impl MacroLookup for FakeMacros {
        fn load(&self, id: &str) -> Result<MacroDocument, String> {
            self.0
                .get(id)
                .cloned()
                .ok_or_else(|| "not found".to_string())
        }
    }

    fn macro_doc() -> MacroDocument {
        let mut doc = MacroDocument::new("Macro", "m-1-abc");
        doc.events = vec![MacroEvent::new(0, EventKind::KeyDown { key: "A".into() })];
        doc.events
            .push(MacroEvent::new(0, EventKind::KeyUp { key: "A".into() }));
        doc
    }

    fn doc(nodes: Vec<WorkflowNode>, edges: Vec<WorkflowEdge>) -> WorkflowDocument {
        let mut doc = WorkflowDocument::new("Program", "w-test");
        doc.nodes = nodes;
        doc.edges = edges;
        doc
    }

    fn endpoints() -> (WorkflowNode, WorkflowNode) {
        (
            WorkflowNode::new("start-1", NodeKind::Start),
            WorkflowNode::new("end-1", NodeKind::End),
        )
    }

    fn linear(nodes: Vec<WorkflowNode>) -> WorkflowDocument {
        let (start, end) = endpoints();
        let mut all = vec![start];
        all.extend(nodes);
        all.push(end);
        let edges = all
            .windows(2)
            .enumerate()
            .map(|(i, pair)| {
                WorkflowEdge::with_ports(
                    format!("e-{i}"),
                    pair[0].id.clone(),
                    Port::Next,
                    pair[1].id.clone(),
                    Port::Next,
                )
            })
            .collect();
        doc(all, edges)
    }

    fn counter_setup(mode: LoopMode) -> WorkflowDocument {
        let (start, end) = endpoints();
        let nodes = vec![
            start,
            WorkflowNode::new(
                "n-set",
                NodeKind::SetVariable {
                    name: "counter".into(),
                    value: VariableValue::Number(0.0),
                },
            ),
            WorkflowNode::new("n-loop", NodeKind::Loop { mode }),
            WorkflowNode::new(
                "n-inc",
                NodeKind::IncrementVariable {
                    name: "counter".into(),
                    by: 1.0,
                },
            ),
            WorkflowNode::new(
                "n-key",
                NodeKind::KeyPress {
                    combo: "E".into(),
                    hold_ms: 10,
                    count: 1,
                    interval_ms: 0,
                },
            ),
            end,
        ];
        let edges = vec![
            WorkflowEdge::with_ports("e-1", "start-1", Port::Next, "n-set", Port::Next),
            WorkflowEdge::with_ports("e-2", "n-set", Port::Next, "n-loop", Port::Next),
            WorkflowEdge::with_ports("e-3", "n-loop", Port::Body, "n-inc", Port::Next),
            WorkflowEdge::with_ports("e-4", "n-inc", Port::Next, "n-key", Port::Next),
            WorkflowEdge::with_ports("e-5", "n-key", Port::Next, "n-loop", Port::Body),
            WorkflowEdge::with_ports("e-6", "n-loop", Port::Exit, "end-1", Port::Next),
        ];
        let mut d = doc(nodes, edges);
        d.variables.push(VariableDef {
            name: "counter".into(),
            kind: VariableType::Number,
            initial: VariableValue::Number(0.0),
        });
        d
    }

    #[test]
    fn accepts_the_linear_phase_3a_shape() {
        let d = linear(vec![WorkflowNode::new(
            "n-delay",
            NodeKind::Delay { duration_ms: 10 },
        )]);
        assert!(validate_structure(&d).is_ok());
        let plan = build_plan(&d, &FakeMacros::empty()).unwrap();
        assert_eq!(plan.len(), 1);
        assert_eq!(plan.start.as_deref(), Some("n-delay"));
    }

    #[test]
    fn schema_one_linear_document_still_builds() {
        let mut d = linear(vec![WorkflowNode::new(
            "n-delay",
            NodeKind::Delay { duration_ms: 10 },
        )]);
        d.schema_version = 1;
        assert!(validate_structure(&d).is_ok());
        assert_eq!(build_plan(&d, &FakeMacros::empty()).unwrap().len(), 1);
    }

    #[test]
    fn a_condition_requires_both_named_outputs() {
        let (start, end) = endpoints();
        let mut d = doc(
            vec![
                start,
                WorkflowNode::new(
                    "n-if",
                    NodeKind::Condition {
                        condition: ConditionSpec {
                            left: Operand::Literal {
                                value: VariableValue::Boolean(true),
                            },
                            op: Comparison::IsTrue,
                            right: None,
                        },
                    },
                ),
                end,
            ],
            vec![
                WorkflowEdge::with_ports("e-1", "start-1", Port::Next, "n-if", Port::Next),
                WorkflowEdge::with_ports("e-2", "n-if", Port::True, "end-1", Port::Next),
            ],
        );
        assert!(validate_structure(&d)
            .unwrap_err()
            .message
            .contains("one True and one False"));
        d.nodes.insert(
            2,
            WorkflowNode::new("n-false", NodeKind::Delay { duration_ms: 1 }),
        );
        d.edges.push(WorkflowEdge::with_ports(
            "e-3",
            "n-if",
            Port::False,
            "n-false",
            Port::Next,
        ));
        d.edges.push(WorkflowEdge::with_ports(
            "e-4",
            "n-false",
            Port::Next,
            "end-1",
            Port::Next,
        ));
        assert!(validate_structure(&d).is_ok());
    }

    #[test]
    fn accepts_a_counted_loop_region() {
        let d = counter_setup(LoopMode::Count { count: 3 });
        assert!(validate_structure(&d).is_ok());
        let plan = build_plan(&d, &FakeMacros::empty()).unwrap();
        assert_eq!(plan.len(), 4);
        assert!(plan.variables.iter().any(|v| v.name == "counter"));
    }

    #[test]
    fn accepts_a_while_loop_region() {
        let d = counter_setup(LoopMode::While {
            condition: ConditionSpec {
                left: Operand::Variable {
                    name: "counter".into(),
                },
                op: Comparison::Lt,
                right: Some(Operand::Literal {
                    value: VariableValue::Number(3.0),
                }),
            },
        });
        assert!(validate_structure(&d).is_ok());
    }

    #[test]
    fn rejects_a_loop_without_a_body_back_edge() {
        let mut d = counter_setup(LoopMode::Count { count: 2 });
        d.edges
            .retain(|e| !(e.source == "n-key" && e.target == "n-loop"));
        let error = validate_structure(&d).unwrap_err();
        assert!(error.message.contains("Body back-edge"), "{error}");
    }

    #[test]
    fn rejects_a_body_that_escapes_to_end() {
        let mut d = counter_setup(LoopMode::Count { count: 2 });
        d.edges
            .retain(|edge| !(edge.source == "n-loop" && edge.source_port == Some(Port::Exit)));
        for edge in &mut d.edges {
            if edge.source == "n-loop" && edge.source_port == Some(Port::Body) {
                edge.target = "end-1".into();
            }
        }
        d.edges.push(WorkflowEdge::with_ports(
            "e-exit",
            "n-loop",
            Port::Exit,
            "n-inc",
            Port::Next,
        ));
        let error = validate_structure(&d).unwrap_err();
        assert!(
            error.message.contains("Loop body cannot be the End")
                || error.message.contains("body")
                || error.message.contains("re-enter"),
            "{error}"
        );
    }

    #[test]
    fn rejects_an_uncontrolled_cycle() {
        let (start, end) = endpoints();
        let mut d = doc(
            vec![
                start,
                WorkflowNode::new(
                    "n-if",
                    NodeKind::Condition {
                        condition: ConditionSpec {
                            left: Operand::Literal {
                                value: VariableValue::Boolean(true),
                            },
                            op: Comparison::IsTrue,
                            right: None,
                        },
                    },
                ),
                WorkflowNode::new("n-delay", NodeKind::Delay { duration_ms: 1 }),
                end,
            ],
            vec![
                WorkflowEdge::with_ports("e-1", "start-1", Port::Next, "n-if", Port::Next),
                WorkflowEdge::with_ports("e-2", "n-if", Port::True, "n-delay", Port::Next),
                WorkflowEdge::with_ports("e-3", "n-if", Port::False, "end-1", Port::Next),
                WorkflowEdge::with_ports("e-4", "n-delay", Port::Next, "n-if", Port::Next),
            ],
        );
        d.variables = vec![];
        let error = validate_structure(&d).unwrap_err();
        assert!(error.message.contains("cycle"), "{error}");
    }

    #[test]
    fn rejects_a_condition_with_undefined_variable() {
        let (start, end) = endpoints();
        let d = doc(
            vec![
                start,
                WorkflowNode::new(
                    "n-if",
                    NodeKind::Condition {
                        condition: ConditionSpec {
                            left: Operand::Variable {
                                name: "missing".into(),
                            },
                            op: Comparison::IsTrue,
                            right: None,
                        },
                    },
                ),
                WorkflowNode::new("n-a", NodeKind::Delay { duration_ms: 1 }),
                WorkflowNode::new("n-b", NodeKind::Delay { duration_ms: 1 }),
                end,
            ],
            vec![
                WorkflowEdge::with_ports("e-1", "start-1", Port::Next, "n-if", Port::Next),
                WorkflowEdge::with_ports("e-2", "n-if", Port::True, "n-a", Port::Next),
                WorkflowEdge::with_ports("e-3", "n-if", Port::False, "n-b", Port::Next),
                WorkflowEdge::with_ports("e-4", "n-a", Port::Next, "end-1", Port::Next),
                WorkflowEdge::with_ports("e-5", "n-b", Port::Next, "end-1", Port::Next),
            ],
        );
        let error = validate_structure(&d).unwrap_err();
        assert!(error.message.contains("not declared"), "{error}");
        assert_eq!(error.node_id.as_deref(), Some("n-if"));
    }

    #[test]
    fn rejects_an_empty_variable_reference_with_plain_english() {
        let d = linear(vec![WorkflowNode::new(
            "n-set",
            NodeKind::SetVariable {
                name: "".into(),
                value: VariableValue::Number(0.0),
            },
        )]);
        let error = validate_structure(&d).unwrap_err();
        assert!(error.message.contains("choose a variable"), "{error}");
        assert_eq!(error.node_id.as_deref(), Some("n-set"));
    }

    #[test]
    fn rejects_type_mismatched_comparisons() {
        let (start, end) = endpoints();
        let mut d = doc(
            vec![
                start,
                WorkflowNode::new(
                    "n-if",
                    NodeKind::Condition {
                        condition: ConditionSpec {
                            left: Operand::Literal {
                                value: VariableValue::Number(1.0),
                            },
                            op: Comparison::Eq,
                            right: Some(Operand::Literal {
                                value: VariableValue::String("one".into()),
                            }),
                        },
                    },
                ),
                WorkflowNode::new("n-a", NodeKind::Delay { duration_ms: 1 }),
                WorkflowNode::new("n-b", NodeKind::Delay { duration_ms: 1 }),
                end,
            ],
            vec![
                WorkflowEdge::with_ports("e-1", "start-1", Port::Next, "n-if", Port::Next),
                WorkflowEdge::with_ports("e-2", "n-if", Port::True, "n-a", Port::Next),
                WorkflowEdge::with_ports("e-3", "n-if", Port::False, "n-b", Port::Next),
                WorkflowEdge::with_ports("e-4", "n-a", Port::Next, "end-1", Port::Next),
                WorkflowEdge::with_ports("e-5", "n-b", Port::Next, "end-1", Port::Next),
            ],
        );
        d.variables.push(VariableDef {
            name: "unused".into(),
            kind: VariableType::Number,
            initial: VariableValue::Number(0.0),
        });
        let error = validate_structure(&d).unwrap_err();
        assert!(error.message.contains("cannot compare"), "{error}");
    }

    #[test]
    fn rejects_a_set_value_of_the_wrong_type() {
        let mut d = linear(vec![WorkflowNode::new(
            "n-set",
            NodeKind::SetVariable {
                name: "counter".into(),
                value: VariableValue::String("nope".into()),
            },
        )]);
        d.variables.push(VariableDef {
            name: "counter".into(),
            kind: VariableType::Number,
            initial: VariableValue::Number(0.0),
        });
        let error = validate_structure(&d).unwrap_err();
        assert!(error.message.contains("value is a string"), "{error}");
    }

    #[test]
    fn duplicate_variable_names_are_rejected() {
        let mut d = counter_setup(LoopMode::Count { count: 1 });
        d.variables.push(d.variables[0].clone());
        let error = validate_structure(&d).unwrap_err();
        assert!(error.message.contains("share the name"), "{error}");
    }

    #[test]
    fn missing_start_and_end_are_still_rejected() {
        let (start, end) = endpoints();
        let mut d = linear(vec![WorkflowNode::new(
            "n-delay",
            NodeKind::Delay { duration_ms: 1 },
        )]);
        d.nodes.retain(|n| n.id != start.id);
        assert!(validate_structure(&d)
            .unwrap_err()
            .message
            .contains("Add a Start"));
        let mut d = linear(vec![WorkflowNode::new(
            "n-delay",
            NodeKind::Delay { duration_ms: 1 },
        )]);
        d.nodes.retain(|n| n.id != end.id);
        assert!(validate_structure(&d)
            .unwrap_err()
            .message
            .contains("Add an End"));
    }

    #[test]
    fn an_unreachable_node_is_rejected() {
        let mut d = linear(vec![WorkflowNode::new(
            "n-delay",
            NodeKind::Delay { duration_ms: 1 },
        )]);
        d.nodes.push(WorkflowNode::new(
            "n-orphan",
            NodeKind::Delay { duration_ms: 1 },
        ));
        let error = validate_structure(&d).unwrap_err();
        assert!(
            error.message.contains("not connected") || error.message.contains("not reachable"),
            "{error}"
        );
        assert_eq!(error.node_id.as_deref(), Some("n-orphan"));
    }

    #[test]
    fn a_branch_join_is_allowed_and_builds_two_targets() {
        let (start, end) = endpoints();
        let mut d = doc(
            vec![
                start,
                WorkflowNode::new(
                    "n-if",
                    NodeKind::Condition {
                        condition: ConditionSpec {
                            left: Operand::Literal {
                                value: VariableValue::Boolean(true),
                            },
                            op: Comparison::IsTrue,
                            right: None,
                        },
                    },
                ),
                WorkflowNode::new("n-true", NodeKind::Delay { duration_ms: 1 }),
                WorkflowNode::new("n-false", NodeKind::Delay { duration_ms: 1 }),
                WorkflowNode::new("n-join", NodeKind::Delay { duration_ms: 1 }),
                end,
            ],
            vec![
                WorkflowEdge::with_ports("e-1", "start-1", Port::Next, "n-if", Port::Next),
                WorkflowEdge::with_ports("e-2", "n-if", Port::True, "n-true", Port::Next),
                WorkflowEdge::with_ports("e-3", "n-if", Port::False, "n-false", Port::Next),
                WorkflowEdge::with_ports("e-4", "n-true", Port::Next, "n-join", Port::Next),
                WorkflowEdge::with_ports("e-5", "n-false", Port::Next, "n-join", Port::Next),
                WorkflowEdge::with_ports("e-6", "n-join", Port::Next, "end-1", Port::Next),
            ],
        );
        d.variables = vec![];
        assert!(validate_structure(&d).is_ok());
        let plan = build_plan(&d, &FakeMacros::empty()).unwrap();
        let ifn = &plan.nodes["n-if"];
        assert_eq!(ifn.true_branch.as_ref().unwrap().target, "n-true");
        assert_eq!(ifn.false_branch.as_ref().unwrap().target, "n-false");
    }

    #[test]
    fn a_missing_macro_is_rejected_only_at_build() {
        let d = linear(vec![WorkflowNode::new(
            "n-macro",
            NodeKind::RunMacro {
                macro_id: "m-missing".into(),
                repeat_count: 1,
                speed: 1.0,
            },
        )]);
        assert!(validate_structure(&d).is_ok());
        let error = build_plan(&d, &FakeMacros::empty()).unwrap_err();
        assert!(error.message.contains("could not be loaded"), "{error}");
        assert_eq!(error.node_id.as_deref(), Some("n-macro"));
    }

    #[test]
    fn a_valid_macro_is_resolved_into_the_program() {
        let d = linear(vec![WorkflowNode::new(
            "n-macro",
            NodeKind::RunMacro {
                macro_id: "m-1-abc".into(),
                repeat_count: 2,
                speed: 1.0,
            },
        )]);
        let plan = build_plan(&d, &FakeMacros::with(macro_doc())).unwrap();
        match &plan.nodes["n-macro"].action {
            PlannedAction::RunMacro { name, .. } => assert_eq!(name, "Macro"),
            other => panic!("unexpected action: {other:?}"),
        }
    }

    #[test]
    fn invalid_click_and_key_values_are_rejected_before_building() {
        let d = linear(vec![WorkflowNode::new(
            "n-click",
            NodeKind::MouseClick {
                button: MouseButton::Left,
                coordinate_mode: crate::input::coordinates::CoordinateMode::Screen,
                x: 2_000_000,
                y: 0,
                count: 1,
                interval_ms: 0,
            },
        )]);
        assert!(validate_structure(&d)
            .unwrap_err()
            .message
            .contains("coordinates"));
        let d = linear(vec![WorkflowNode::new(
            "n-key",
            NodeKind::KeyPress {
                combo: "NotAKey".into(),
                hold_ms: 0,
                count: 1,
                interval_ms: 0,
            },
        )]);
        assert!(validate_structure(&d)
            .unwrap_err()
            .message
            .contains("Unknown key"));
    }

    #[test]
    fn a_loop_count_over_the_limit_is_rejected() {
        let d = counter_setup(LoopMode::Count {
            count: MAX_LOOP_COUNT + 1,
        });
        assert!(validate_structure(&d)
            .unwrap_err()
            .message
            .contains("loop count"));
    }

    #[test]
    fn build_plan_keeps_the_named_body_transition() {
        let d = counter_setup(LoopMode::Count { count: 2 });
        let plan = build_plan(&d, &FakeMacros::empty()).unwrap();
        let loop_node = &plan.nodes["n-loop"];
        assert_eq!(loop_node.body.as_ref().unwrap().target, "n-inc");
        let key = &plan.nodes["n-key"];
        assert_eq!(key.next.as_ref().unwrap().target, "n-loop");
        assert_eq!(key.next.as_ref().unwrap().target_port, Port::Body);
    }

    #[test]
    fn trace_titles_never_include_configured_keys_or_coordinates() {
        let key = WorkflowNode::new(
            "n-key",
            NodeKind::KeyPress {
                combo: "Ctrl+Shift+E".into(),
                hold_ms: 10,
                count: 1,
                interval_ms: 0,
            },
        );
        let mut click = WorkflowNode::new(
            "n-click",
            NodeKind::MouseClick {
                button: MouseButton::Left,
                coordinate_mode: crate::input::coordinates::CoordinateMode::Screen,
                x: 1234,
                y: 987,
                count: 1,
                interval_ms: 0,
            },
        );
        click.label = Some("Open the menu".into());
        let plan = build_plan(&linear(vec![key, click]), &FakeMacros::empty()).unwrap();
        assert_eq!(plan.nodes["n-key"].trace_title, "Key press");
        assert!(!plan.nodes["n-key"].trace_title.contains('E'));
        assert_eq!(plan.nodes["n-click"].trace_title, "Open the menu");
        assert!(!plan.nodes["n-click"].trace_title.contains("1234"));
    }

    #[test]
    fn the_issue_panel_uses_the_authoritative_error_and_a_suggestion() {
        let d = WorkflowDocument::new("Draft", "w-issue");
        let issue = check(&d, &FakeMacros::empty()).expect("unconnected draft has an issue");
        assert_eq!(issue.severity, "error");
        assert!(
            issue.message.contains("exactly one Next connection"),
            "{issue:?}"
        );
        assert_eq!(issue.node_id.as_deref(), Some("start-1"));
        assert_eq!(issue.node_title.as_deref(), Some("Start"));
        assert!(issue.suggestion.contains("output dot"), "{issue:?}");
    }

    #[test]
    fn a_valid_workflow_has_no_issue() {
        let d = linear(vec![WorkflowNode::new(
            "n-wait",
            NodeKind::Delay { duration_ms: 10 },
        )]);
        assert!(check(&d, &FakeMacros::empty()).is_none());
    }
}
