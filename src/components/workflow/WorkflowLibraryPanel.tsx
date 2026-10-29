import { useRef, useState } from "react";
import { Copy, Download, Pencil, Trash2, Upload } from "lucide-react";
import type { WorkflowSummary } from "../../lib/types";
import { errorMessage } from "../../lib/api";

interface Props {
  summaries: WorkflowSummary[];
  activeId: string | null;
  disabled: boolean;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => Promise<boolean>;
  onDuplicate: (id: string) => Promise<boolean>;
  onDelete: (id: string, name: string) => Promise<boolean>;
  onExport: (id: string) => Promise<string>;
  onImport: (json: string) => Promise<boolean>;
}

/// Saved workflows. Import always creates a new workflow, so nothing here can
/// overwrite an existing file.
export function WorkflowLibraryPanel({
  summaries,
  activeId,
  disabled,
  onOpen,
  onRename,
  onDuplicate,
  onDelete,
  onExport,
  onImport,
}: Props) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [json, setJson] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = async (action: () => Promise<unknown>, ok: string) => {
    setProblem(null);
    setMessage(null);
    try {
      await action();
      setMessage(ok);
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };

  const exportOne = async (summary: WorkflowSummary) => {
    await run(async () => {
      const text = await onExport(summary.id);
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${safeFileName(summary.name)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    }, "Exported as a JSON file.");
  };

  const importText = async (text: string) => {
    setProblem(null);
    setMessage(null);
    try {
      const ok = await onImport(text);
      if (!ok) return;
      setJson("");
      if (fileRef.current) fileRef.current.value = "";
      setMessage("Imported as a new workflow.");
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };

  return (
    <section
      className="system-panel flex flex-col gap-3 p-4"
      aria-label="Workflow library"
      data-testid="wf-library"
    >
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Saved workflows</h3>
        <span className="text-xs text-muted">{summaries.length} saved</span>
      </div>

      {summaries.length === 0 ? (
        <p className="text-sm text-muted">
          Nothing saved yet. Build a workflow, then save it.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {summaries.map((summary) => (
            <li
              key={summary.id}
              data-testid={`wf-saved-${summary.name}`}
              className={`flex flex-wrap items-center gap-1 rounded-md border px-2 py-1.5 text-sm ${
                summary.id === activeId
                  ? "border-arcane/50 bg-arcane/5"
                  : "border-transparent hover:bg-primary/5"
              }`}
            >
              {renaming === summary.id ? (
                <>
                  <input
                    aria-label={`New name for ${summary.name}`}
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    data-testid={`wf-rename-input-${summary.name}`}
                    className="focus-ring min-w-0 flex-1 rounded border border-primary/30 bg-bg px-2 py-1 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void run(async () => {
                        const ok = await onRename(summary.id, renameValue);
                        if (ok) setRenaming(null);
                      }, "Workflow renamed.")
                    }
                    className="focus-ring rounded px-2 py-1 text-sm text-success hover:bg-success/10"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenaming(null)}
                    className="focus-ring rounded px-2 py-1 text-sm text-muted hover:text-text"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onOpen(summary.id)}
                    disabled={disabled}
                    className="focus-ring min-w-0 flex-1 truncate text-left hover:text-arcane disabled:opacity-50"
                    title={`Open ${summary.name}`}
                    data-testid={`wf-open-${summary.name}`}
                  >
                    {summary.name}
                  </button>
                  <span
                    className="w-full text-[0.7rem] text-muted tabular-nums"
                    title={`Workflow id ${summary.id}`}
                  >
                    #{summary.id.slice(-6)} · {summary.nodeCount} nodes ·{" "}
                    {savedOn(summary.modifiedAt)}
                  </span>
                  <IconButton
                    label={`Rename ${summary.name}`}
                    testId={`wf-rename-${summary.name}`}
                    disabled={disabled}
                    onClick={() => {
                      setRenaming(summary.id);
                      setRenameValue(summary.name);
                    }}
                  >
                    <Pencil size={13} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Duplicate ${summary.name}`}
                    testId={`wf-duplicate-${summary.name}`}
                    disabled={disabled}
                    onClick={() =>
                      void run(
                        () => onDuplicate(summary.id),
                        "Workflow duplicated.",
                      )
                    }
                  >
                    <Copy size={13} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Export ${summary.name}`}
                    testId={`wf-export-${summary.name}`}
                    disabled={disabled}
                    onClick={() => void exportOne(summary)}
                  >
                    <Download size={13} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Delete ${summary.name}`}
                    testId={`wf-delete-${summary.name}`}
                    disabled={disabled}
                    danger
                    onClick={() =>
                      void run(async () => {
                        await onDelete(summary.id, summary.name);
                      }, "Workflow deleted.")
                    }
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </IconButton>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-2 border-t border-primary/15 pt-3">
        <p className="hud-label">Import</p>
        <p className="text-xs text-muted">
          Adds a workflow JSON file as a new workflow. Existing workflows are
          never overwritten.
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          aria-label="Import a workflow JSON file"
          data-testid="wf-import-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () => void importText(String(reader.result ?? ""));
            reader.onerror = () => setProblem("Could not read that file.");
            reader.readAsText(file);
          }}
          className="focus-ring max-w-full text-xs text-muted file:mr-2 file:rounded file:border-0 file:bg-primary/15 file:px-2 file:py-1 file:text-text"
        />
        <textarea
          aria-label="Workflow JSON to import"
          data-testid="wf-import-json"
          value={json}
          onChange={(e) => setJson(e.target.value)}
          placeholder='{"schemaVersion":1,"name":"…","nodes":[…],"edges":[…]}'
          rows={3}
          className="focus-ring w-full rounded-md border border-primary/30 bg-bg px-3 py-2 font-mono text-xs"
        />
        <button
          type="button"
          onClick={() => void importText(json)}
          disabled={disabled || json.trim() === ""}
          data-testid="wf-import-paste"
          className="focus-ring inline-flex items-center gap-2 self-start rounded-lg border border-arcane/50 px-3 py-1.5 text-sm text-arcane hover:bg-arcane/10 disabled:opacity-40"
        >
          <Upload size={14} aria-hidden="true" /> Import pasted JSON
        </button>
        {problem && (
          <p
            role="alert"
            className="text-sm text-danger"
            data-testid="wf-library-error"
          >
            {problem}
          </p>
        )}
        {message && (
          <p className="text-sm text-success" data-testid="wf-library-notice">
            {message}
          </p>
        )}
      </div>
    </section>
  );
}

function IconButton({
  label,
  testId,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  testId: string;
  onClick: () => void;
  disabled: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      className={`focus-ring rounded p-1.5 disabled:opacity-40 ${
        danger ? "text-danger hover:bg-danger/10" : "text-muted hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}

function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9 _-]/g, "").trim() || "workflow";
}

function savedOn(iso: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return match ? `${match[1]} ${match[2]}` : iso;
}
