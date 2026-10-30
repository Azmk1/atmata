import { AlertTriangle, CheckCircle2, Info, LocateFixed } from "lucide-react";
import type { WorkflowIssue } from "../../lib/types";

interface Props {
  issues: WorkflowIssue[] | null;
  checking: boolean;
  error: string | null;
  onSelectNode: (id: string) => void;
}

/// Advisory presentation of the backend's authoritative run blocker. The panel
/// never invents a second validation rule: it shows the issue returned by
/// `workflow_check`, which uses the same planner as Run.
export function WorkflowIssuesPanel({
  issues,
  checking,
  error,
  onSelectNode,
}: Props) {
  return (
    <section
      className="system-panel flex flex-col gap-3 p-4"
      aria-label="Workflow issues"
      data-testid="wf-issues"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">Workflow issues</h3>
          <p className="text-xs text-muted">Checked before Run or Simulate.</p>
        </div>
        <span className="text-xs text-muted" data-testid="wf-issues-state">
          {checking ? "Checking…" : error ? "Check failed" : "Checked"}
        </span>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-danger/40 bg-danger/10 p-2 text-xs text-danger"
          data-testid="wf-issues-error"
        >
          {error}
        </p>
      )}

      {!error && checking && issues === null && (
        <p className="text-sm text-muted">Checking the graph…</p>
      )}

      {!error && !checking && issues === null && (
        <p className="text-sm text-muted">
          Open or create a workflow to check its graph.
        </p>
      )}

      {!error && !checking && issues !== null && issues.length === 0 && (
        <p
          className="flex items-start gap-2 text-sm text-success"
          data-testid="wf-issues-clear"
        >
          <CheckCircle2
            size={15}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          No issues found. This workflow is ready to run or simulate.
        </p>
      )}

      {issues && issues.length > 0 && (
        <ul className="flex flex-col gap-2">
          {issues.map((issue, index) => {
            const isError = issue.severity === "error";
            const Icon = isError ? AlertTriangle : Info;
            return (
              <li
                key={`${issue.nodeId ?? "workflow"}-${index}`}
                data-testid="wf-issue"
                data-severity={issue.severity}
                className={`rounded-lg border p-2.5 text-xs ${
                  isError
                    ? "border-danger/40 bg-danger/10"
                    : "border-warn/40 bg-warn/10"
                }`}
              >
                <div className="flex items-start gap-2">
                  <Icon
                    size={14}
                    className={`mt-0.5 shrink-0 ${
                      isError ? "text-danger" : "text-warn"
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="font-medium text-text">
                      {issue.nodeTitle ??
                        (issue.nodeId ? issue.nodeId : "Workflow")}
                    </p>
                    <p
                      className="mt-0.5 text-muted"
                      data-testid="wf-issue-message"
                    >
                      {issue.message}
                    </p>
                    <p
                      className="mt-1.5 text-text"
                      data-testid="wf-issue-suggestion"
                    >
                      <span className="text-muted">Suggested fix: </span>
                      {issue.suggestion}
                    </p>
                    {issue.nodeId && (
                      <button
                        type="button"
                        onClick={() => onSelectNode(issue.nodeId!)}
                        data-testid={`wf-issue-focus-${issue.nodeId}`}
                        className="focus-ring mt-2 inline-flex items-center gap-1 rounded border border-primary/35 px-2 py-1 text-[0.7rem] text-primary hover:bg-primary/10"
                      >
                        <LocateFixed size={12} aria-hidden="true" />
                        Select this node
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
