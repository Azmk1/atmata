import type { LucideIcon } from "lucide-react";

export interface NavItem<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
}

interface SidebarProps<T extends string> {
  items: NavItem<T>[];
  active: T;
  onSelect: (id: T) => void;
}

export function Sidebar<T extends string>({
  items,
  active,
  onSelect,
}: SidebarProps<T>) {
  return (
    <nav
      aria-label="Main"
      className="flex w-60 shrink-0 flex-col border-r border-primary/25 bg-surface/60 p-4"
    >
      <div className="mb-6 px-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-arcane">
          System
        </p>
        <h1 className="mt-1 text-base font-semibold text-text">
          Automation Center
        </h1>
        <div className="glow-line mt-3" />
      </div>
      <ul className="flex flex-col gap-1">
        {items.map(({ id, label, icon: Icon }) => {
          const isActive = id === active;
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => onSelect(id)}
                aria-current={isActive ? "page" : undefined}
                className={[
                  "focus-ring flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors",
                  isActive
                    ? "bg-primary/20 text-text shadow-[inset_2px_0_0_var(--color-arcane)]"
                    : "text-muted hover:bg-primary/10 hover:text-text",
                ].join(" ")}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
