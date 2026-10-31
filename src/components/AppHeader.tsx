/**
 * App chrome above every page: brand mark, wordmark, tagline and the fixed
 * local-only status chips. It reflects no run state, so it is safe to keep
 * static; per-tool status lives on the Dashboard and tool pages.
 */
export function AppHeader() {
  return (
    <header className="relative z-10 flex h-[76px] shrink-0 items-center justify-between gap-6 border-b border-primary/20 bg-bg/70 px-6 backdrop-blur-md">
      <div className="flex min-w-0 items-center gap-3.5">
        <svg
          viewBox="0 0 30 34"
          className="h-9 w-8 shrink-0 drop-shadow-[0_0_10px_rgb(46_230_207/0.45)]"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="brand-hex" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#8bfff1" />
              <stop offset="1" stopColor="#17b7a6" />
            </linearGradient>
          </defs>
          <path d="M15 1 28 8.5v17L15 33 2 25.5v-17Z" fill="url(#brand-hex)" />
          <path d="M15 1 28 8.5 15 16 2 8.5Z" fill="#c8fff8" opacity="0.45" />
          <path d="M15 16v17L2 25.5v-17Z" fill="#04332e" opacity="0.38" />
        </svg>
        <div className="min-w-0">
          <h1 className="truncate text-[0.95rem] font-semibold uppercase tracking-[0.26em] text-text">
            Universal Automation
          </h1>
          <p className="hud-label mt-1 text-[0.55rem] tracking-[0.3em] text-arcane">
            Deterministic · Local · Explainable
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="hud-chip hidden items-center md:inline-flex">
          Desktop
        </span>
        <span className="hud-chip hidden items-center lg:inline-flex">
          No telemetry
        </span>
        <span className="hud-chip items-center">v0.1.0</span>
        <span className="ml-1 inline-flex items-center gap-2 rounded-full border border-success/45 bg-success/10 px-3 py-1 font-mono text-[0.6rem] uppercase tracking-[0.18em] text-success">
          <span
            className="h-1.5 w-1.5 rounded-full bg-success shadow-[0_0_6px_var(--color-success)]"
            aria-hidden="true"
          />
          Local only
        </span>
      </div>
    </header>
  );
}
