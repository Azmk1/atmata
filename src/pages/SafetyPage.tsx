import { ShieldCheck } from "lucide-react";

const POINTS: { title: string; body: string }[] = [
  {
    title: "Nothing starts by itself",
    body: "Automation runs only after you press Start. The app never runs a clicker on launch.",
  },
  {
    title: "Emergency stop",
    body: "The shortcut in Settings stops every run system-wide. The Stop button in the Auto Clicker page stops a run while the app is open.",
  },
  {
    title: "Standard OS input only",
    body: "Clicks use the normal operating-system input API, the same path your real mouse uses. Nothing is injected into other processes, and no drivers are installed.",
  },
  {
    title: "Not undetectable, no ban protection",
    body: "This tool does not hide itself and does not guarantee protection from detection, bans or account penalties. Automating input in games or online services may violate their rules. You are responsible for how you use it.",
  },
  {
    title: "Background windows are not supported",
    body: "Input goes to whichever window has focus. Sending clicks to a background window is not implemented or verified.",
  },
  {
    title: "Full control of your mouse",
    body: "While a run is active, your own mouse input is mixed with the clicks. Keep your hands off the mouse or press the emergency stop.",
  },
];

export function SafetyPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-arcane">
          Safety Center
        </p>
        <h2 className="mt-1 flex items-center gap-2 text-2xl font-semibold">
          <ShieldCheck size={22} className="text-arcane" aria-hidden="true" />{" "}
          Know what this tool does
        </h2>
      </header>
      <ul className="flex flex-col gap-3">
        {POINTS.map((p) => (
          <li key={p.title} className="system-panel p-5">
            <h3 className="font-semibold">{p.title}</h3>
            <p className="mt-1 text-sm text-muted">{p.body}</p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted">
        Platform details, including macOS Accessibility permission and Linux
        Wayland limits, are in PLATFORM_SUPPORT.md.
      </p>
    </div>
  );
}
