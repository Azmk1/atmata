import {
  GitBranch,
  Keyboard,
  MousePointerClick,
  Repeat,
  X,
} from "lucide-react";
import type { TemplateId } from "../../lib/workflowTemplates";
import { WORKFLOW_TEMPLATES } from "../../lib/workflowTemplates";
import { PanelHeader } from "../hud";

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
      <PanelHeader
        label="Start from a template"
        chip="TPL"
        aside={
          <button
            type="button"
            onClick={onClose}
            aria-label="Close template gallery"
            data-testid="wf-templates-close"
            className="hud-button hud-button--ghost hud-button--sm"
          >
            <X size={15} aria-hidden="true" />
            Close
          </button>
        }
      />
      <p className="text-xs text-muted">
        These are safe, editable examples. Creating one saves a new workflow;
        nothing runs until you press Run.
      </p>

      <div className="grid gap-2 sm:grid-cols-2 min-[1400px]:grid-cols-4">
        {WORKFLOW_TEMPLATES.map((template) => {
          const Icon = ICONS[template.id];
          return (
            <article
              key={template.id}
              data-testid={`wf-template-${template.id}`}
              className="flex flex-col gap-2 rounded border border-primary/25 bg-bg/40 p-3"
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
                className="hud-button hud-button--outline hud-button--sm mt-auto"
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
