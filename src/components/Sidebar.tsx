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
      className="flex w-[228px] shrink-0 flex-col border-r border-primary/15 bg-surface/40 px-3 py-5"
    >
      <p className="hud-label px-3 pb-3 text-[0.55rem]">Modules</p>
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
                  "focus-ring flex w-full items-center gap-3 border px-3 py-2.5 text-left text-[0.78rem] uppercase tracking-[0.09em] transition-colors",
                  isActive
                    ? "border-primary/25 bg-primary/10 text-text shadow-[inset_2px_0_0_var(--color-primary)]"
                    : "border-transparent text-muted hover:border-primary/15 hover:bg-primary/5 hover:text-text",
                ].join(" ")}
              >
                <Icon
                  size={15}
                  aria-hidden="true"
                  className={isActive ? "text-arcane" : "text-muted"}
                />
                <span>{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-auto border-t border-primary/15 px-3 pt-4">
        <p className="hud-label text-[0.55rem]">Engine</p>
        <p className="hud-value mt-1.5 text-sm text-text">v0.1.0</p>
        <p className="mt-1 text-[0.68rem] leading-relaxed text-muted">
          Local only. No network, no telemetry, no account.
        </p>
      </div>
    </nav>
  );
}
