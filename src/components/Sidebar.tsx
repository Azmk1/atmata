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
      <div className="mb-6 flex items-center gap-3 px-2">
        <span
          aria-hidden="true"
          className="inline-block h-7 w-7 rotate-0 bg-arcane/90 shadow-[0_0_14px_var(--color-arcane)]"
          style={{
            clipPath:
              "polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)",
          }}
        />
        <div>
          <h1 className="text-sm font-semibold tracking-[0.12em] text-text">
            AUTOMATION
          </h1>
          <p className="hud-label mt-0.5 text-[0.6rem] text-arcane">
            Control Center
          </p>
        </div>
      </div>
      <div className="glow-line mb-4" />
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
                  "focus-ring flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors",
                  isActive
                    ? "bg-arcane/10 text-text shadow-[inset_2px_0_0_var(--color-arcane)]"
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
