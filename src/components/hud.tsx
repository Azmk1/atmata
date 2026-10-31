import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";

/** Panel header: mono label, optional tag chip, optional right-aligned controls. */
export function PanelHeader({
  label,
  chip,
  aside,
  headingId,
}: {
  label: string;
  chip?: string;
  aside?: ReactNode;
  headingId?: string;
}) {
  const Label = headingId ? "h3" : "span";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        <Label id={headingId} className="hud-label">
          {label}
        </Label>
        {chip && (
          <span className="hud-chip inline-flex items-center">{chip}</span>
        )}
      </div>
      {aside && <div className="flex items-center gap-2">{aside}</div>}
    </div>
  );
}

/** Page title block used by every route so the hierarchy never drifts. */
export function PageHeader({
  eyebrow,
  title,
  description,
  meta,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="max-w-2xl">
        <p className="hud-label text-arcane">{eyebrow}</p>
        <h2 className="mt-1 text-2xl font-semibold tracking-wide">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">{description}</p>
        {meta && <div className="mt-3">{meta}</div>}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}

export type StatusTone = "idle" | "active" | "warn" | "danger";

const TONE: Record<StatusTone, { box: string; dot: string }> = {
  idle: {
    box: "border-primary/40 bg-primary/5 text-arcane",
    dot: "bg-arcane shadow-[0_0_6px_var(--color-arcane)]",
  },
  active: {
    box: "border-success/60 bg-success/10 text-success",
    dot: "bg-success shadow-[0_0_6px_var(--color-success)]",
  },
  warn: {
    box: "border-warn/60 bg-warn/10 text-warn",
    dot: "bg-warn shadow-[0_0_6px_var(--color-warn)]",
  },
  danger: {
    box: "border-danger/60 bg-danger/10 text-danger",
    dot: "bg-danger shadow-[0_0_6px_var(--color-danger)]",
  },
};

/** Small LED pill. Text always carries the state, so color is never the only cue. */
export function StatusPill({
  tone = "idle",
  children,
  testId,
  state,
  role,
}: {
  tone?: StatusTone;
  children: ReactNode;
  testId?: string;
  state?: string;
  role?: "status" | "note";
}) {
  const t = TONE[tone];
  return (
    <span
      role={role}
      data-testid={testId}
      data-state={state}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[0.62rem] uppercase tracking-[0.18em] ${t.box}`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${t.dot}`}
      />
      {children}
    </span>
  );
}

const CALLOUT_ICON = {
  danger: AlertTriangle,
  warn: AlertTriangle,
  success: CheckCircle2,
  info: Info,
};

/** One alert frame for errors, warnings and notices. */
export function Callout({
  tone = "danger",
  children,
  testId,
}: {
  tone?: "danger" | "warn" | "success" | "info";
  children: ReactNode;
  testId?: string;
}) {
  const Icon = CALLOUT_ICON[tone];
  return (
    <div
      role={tone === "success" ? "status" : "alert"}
      data-testid={testId}
      className={`hud-alert hud-alert--${tone}`}
    >
      <Icon size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Quiet empty state for a panel that has nothing to show yet. */
export function EmptyState({
  icon: Icon,
  title,
  body,
  testId,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  testId?: string;
}) {
  return (
    <div
      className="flex flex-col items-center gap-2 px-4 py-8 text-center"
      data-testid={testId}
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-full border border-primary/25 bg-primary/5">
        <Icon size={16} className="text-arcane" aria-hidden="true" />
      </span>
      <p className="text-sm font-medium text-text">{title}</p>
      <p className="max-w-sm text-xs leading-relaxed text-muted">{body}</p>
    </div>
  );
}
