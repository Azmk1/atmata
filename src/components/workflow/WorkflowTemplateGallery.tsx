import {
  GitBranch,
  Keyboard,
  MousePointerClick,
  Repeat,
  Sparkles,
  X,
} from "lucide-react";
import type { TemplateId } from "../../lib/workflowTemplates";
import { WORKFLOW_TEMPLATES } from "../../lib/workflowTemplates";

const ICONS: Record<TemplateId, typeof MousePointerClick> = {
  "click-loop": MousePointerClick,
  "keyboard-sequence": Keyboard,
  "conditional-action": GitBranch,
  "counter-repetition": Repeat,
};

interface Props {
  disabled: boolean;
  onUse: (id: TemplateId) => void;
  onClose: () => void;
}

/// Local template gallery. A template is plain schema-2 data: selecting one creates
/// a fresh workflow file and never starts input.
export function WorkflowTemplateGallery({ disabled, onUse, onClose }: Props) {
  return (
    <section
      className="system-panel flex flex-col gap-3 p-4"
      aria-label="Workflow templates"
      data-testid="wf-template-gallery"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="hud-label flex items-center gap-1.5 text-arcane">
            <Sparkles size={13} aria-hidden="true" />
            Start from a template
          </p>
          <p className="mt-1 text-xs text-muted">
            These are safe, editable examples. Creating one saves a new
            workflow; nothing runs until you press Run.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close template gallery"
          data-testid="wf-templates-close"
          className="focus-ring rounded p-1 text-muted hover:text-text"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 min-[1400px]:grid-cols-4">
        {WORKFLOW_TEMPLATES.map((template) => {
          const Icon = ICONS[template.id];
          return (
            <article
              key={template.id}
              data-testid={`wf-template-${template.id}`}
              className="flex flex-col gap-2 rounded-lg border border-primary/25 bg-bg/40 p-3"
            >
              <div className="flex items-center gap-2">
                <Icon size={15} className="text-arcane" aria-hidden="true" />
                <h4 className="text-sm font-semibold">{template.name}</h4>
              </div>
              <p className="text-xs text-muted">{template.summary}</p>
              <p className="text-[0.7rem] leading-relaxed text-muted/90">
                {template.detail}
              </p>
              <button
                type="button"
                onClick={() => onUse(template.id)}
                disabled={disabled}
                data-testid={`wf-use-template-${template.id}`}
                className="focus-ring mt-auto rounded-md border border-arcane/50 px-3 py-1.5 text-xs text-arcane hover:bg-arcane/10 disabled:opacity-40"
              >
                Use this template
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
