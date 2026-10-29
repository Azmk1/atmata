import { useRef, useState } from "react";
import { Copy, Download, Pencil, Trash2, Upload } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { formatDuration } from "../lib/macro";
import type { MacroSummary } from "../lib/types";

interface Props {
  summaries: MacroSummary[];
  activeId: string | null;
  disabled: boolean;
  onOpen: (id: string) => void;
  onRenamed: () => void;
  onDeleted: () => void;
  onImported: (json: string) => Promise<void>;
}

/// Lists saved macros and handles rename, duplicate, delete, export and import.
/// Nothing here runs automation; it only manages local files.
export function MacroLibrary({
  summaries,
  activeId,
  disabled,
  onOpen,
  onRenamed,
  onDeleted,
  onImported,
}: Props) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [json, setJson] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const run = async (action: () => Promise<void>, ok: string) => {
    setProblem(null);
    setMessage(null);
    try {
      await action();
      setMessage(ok);
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };

  const startRename = (summary: MacroSummary) => {
    setRenaming(summary.id);
    setRenameValue(summary.name);
  };

  const saveRename = async (id: string) => {
    await run(async () => {
      await api.macroRename(id, renameValue);
      setRenaming(null);
      onRenamed();
    }, "Macro renamed.");
  };

  const duplicate = async (summary: MacroSummary) => {
    await run(async () => {
      await api.macroDuplicate(summary.id, `${summary.name} copy`);
      onRenamed();
    }, "Macro duplicated.");
  };

  const remove = async (summary: MacroSummary) => {
    // Deleting a saved macro cannot be undone, so ask first.
    if (!window.confirm(`Delete "${summary.name}" permanently?`)) return;
    await run(async () => {
      await api.macroDelete(summary.id);
      onDeleted();
    }, "Macro deleted.");
  };

  const exportMacro = async (summary: MacroSummary) => {
    await run(async () => {
      const text = await api.macroExport(summary.id);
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
    await run(async () => {
      await onImported(text);
      setJson("");
      if (fileRef.current) fileRef.current.value = "";
    }, "Imported into the editor as a new macro.");
  };

  return (
    <section
      className="system-panel flex flex-col gap-4 p-5"
      aria-label="Macro library"
    >
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Saved macros</h3>
        <span className="text-xs text-muted">{summaries.length} saved</span>
      </div>

      {summaries.length === 0 ? (
        <p className="text-sm text-muted">
          Nothing saved yet. Record something, then save it.
        </p>
      ) : (
        <ul className="flex flex-col gap-1" data-testid="macro-library">
          {summaries.map((summary) => (
            <li
              key={summary.id}
              className={`flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                summary.id === activeId
                  ? "border-arcane/50 bg-arcane/5"
                  : "border-transparent hover:bg-primary/5"
              }`}
              data-testid={`macro-saved-${summary.name}`}
            >
              {renaming === summary.id ? (
                <>
                  <input
                    aria-label={`New name for ${summary.name}`}
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    className="focus-ring min-w-0 flex-1 rounded border border-primary/30 bg-bg px-2 py-1 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void saveRename(summary.id)}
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
                  >
                    {summary.name}
                  </button>
                  {/* Names are user-chosen and may repeat, so every row also shows an
                      id suffix and the saved date to tell identical names apart. */}
                  <span
                    className="text-xs text-muted tabular-nums"
                    data-testid={`macro-meta-${summary.name}`}
                    title={`Macro id ${summary.id}`}
                  >
                    {shortId(summary.id)} · {summary.eventCount} events ·{" "}
                    {formatDuration(summary.durationMs)} ·{" "}
                    {savedOn(summary.modifiedAt)}
                  </span>
                  <IconButton
                    label={`Rename ${summary.name}`}
                    testId={`macro-rename-${summary.name}`}
                    onClick={() => startRename(summary)}
                  >
                    <Pencil size={13} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Duplicate ${summary.name}`}
                    testId={`macro-duplicate-${summary.name}`}
                    onClick={() => void duplicate(summary)}
                  >
                    <Copy size={13} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Export ${summary.name}`}
                    testId={`macro-export-${summary.name}`}
                    onClick={() => void exportMacro(summary)}
                  >
                    <Download size={13} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Delete ${summary.name}`}
                    testId={`macro-delete-saved-${summary.name}`}
                    onClick={() => void remove(summary)}
                    danger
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
          Imports a macro JSON file as a new macro. Existing macros are never
          overwritten.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            aria-label="Import a macro JSON file"
            data-testid="macro-import-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () =>
                void importText(String(reader.result ?? ""));
              reader.onerror = () => setProblem("Could not read that file.");
              reader.readAsText(file);
            }}
            className="focus-ring max-w-full text-xs text-muted file:mr-2 file:rounded file:border-0 file:bg-primary/15 file:px-2 file:py-1 file:text-text"
          />
          <button
            type="button"
            onClick={() => void importText(json)}
            disabled={json.trim() === ""}
            data-testid="macro-import-paste"
            className="focus-ring inline-flex items-center gap-2 rounded-lg border border-arcane/50 px-3 py-1.5 text-sm text-arcane hover:bg-arcane/10 disabled:opacity-40"
          >
            <Upload size={14} aria-hidden="true" /> Import pasted JSON
          </button>
        </div>
        <textarea
          aria-label="Macro JSON to import"
          data-testid="macro-import-json"
          value={json}
          onChange={(e) => setJson(e.target.value)}
          placeholder='{"schemaVersion":1,"id":"…","name":"…","events":[…] }'
          rows={3}
          className="focus-ring w-full rounded-md border border-primary/30 bg-bg px-3 py-2 font-mono text-xs"
        />
        {problem && (
          <p
            role="alert"
            className="text-sm text-danger"
            data-testid="macro-library-error"
          >
            {problem}
          </p>
        )}
        {message && (
          <p
            className="text-sm text-success"
            data-testid="macro-library-notice"
          >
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
  danger,
  children,
}: {
  label: string;
  testId: string;
  onClick: () => void;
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
      className={`focus-ring rounded p-1.5 ${
        danger ? "text-danger hover:bg-danger/10" : "text-muted hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}

/// File names are display-only; the actual on-disk name always uses the macro id.
function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9 _-]/g, "").trim() || "macro";
}

/// Last six characters of a macro id: enough to tell two same-named macros apart.
function shortId(id: string): string {
  return id.length <= 6 ? id : `…#${id.slice(-6)}`;
}

/// `2026-10-27T22:25:03Z` becomes `2026-10-27 22:25`; a malformed value is shown as-is.
function savedOn(iso: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return match ? `${match[1]} ${match[2]}` : iso;
}
