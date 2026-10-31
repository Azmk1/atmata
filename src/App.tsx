import { useEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  MousePointerClick,
  Keyboard,
  Circle,
  Workflow,
  ShieldCheck,
  Settings as SettingsIcon,
  AlertTriangle,
} from "lucide-react";
import { Sidebar, type NavItem } from "./components/Sidebar";
import { AppHeader } from "./components/AppHeader";
import { DashboardPage } from "./pages/DashboardPage";
import { AutoClickerPage } from "./pages/AutoClickerPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SafetyPage } from "./pages/SafetyPage";
import { KeyPresserPage } from "./pages/KeyPresserPage";
import { MacroRecorderPage } from "./pages/MacroRecorderPage";
import { WorkflowBuilderPage } from "./pages/WorkflowBuilderPage";
import { useAppSettings } from "./hooks/useAppSettings";
import { api, isTauri } from "./lib/api";

export type PageId =
  | "dashboard"
  | "autoClicker"
  | "keyPresser"
  | "macroRecorder"
  | "workflows"
  | "safety"
  | "settings";

const NAV: NavItem<PageId>[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "autoClicker", label: "Auto Clicker", icon: MousePointerClick },
  { id: "keyPresser", label: "Key Presser", icon: Keyboard },
  { id: "macroRecorder", label: "Macro Recorder", icon: Circle },
  { id: "workflows", label: "Workflows", icon: Workflow },
  { id: "safety", label: "Safety Center", icon: ShieldCheck },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];

export default function App() {
  const [page, setPage] = useState<PageId>("dashboard");
  const { settings, update, loaded, error } = useAppSettings();
  const mainRef = useRef<HTMLElement>(null);
  const [hotkeyError, setHotkeyError] = useState<string | null>(null);

  // A hotkey can be refused while this window is in the background (for example, its
  // shortcut keys were still held at the barrier). Surface that reason on every page.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const read = () => {
      api
        .hotkeyStatus()
        .then((message) => {
          if (!cancelled) setHotkeyError(message);
        })
        .catch(() => {
          // Advisory only; the next poll retries.
        });
    };
    read();
    const timer = window.setInterval(read, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // Every page starts at the top: the scroll container is shared, so without this a
  // page would open at whatever offset the previous one had been scrolled to.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [page]);

  useEffect(() => {
    document.body.classList.toggle("reduce-motion", settings.reducedMotion);
  }, [settings.reducedMotion]);

  const renderPage = () => {
    if (page === "dashboard") return <DashboardPage onOpen={setPage} />;
    if (page === "autoClicker")
      return <AutoClickerPage settings={settings} onSettingsChange={update} />;
    if (page === "keyPresser")
      return <KeyPresserPage settings={settings} onSettingsChange={update} />;
    if (page === "macroRecorder")
      return <MacroRecorderPage settings={settings} />;
    if (page === "workflows")
      return <WorkflowBuilderPage settings={settings} />;
    if (page === "settings")
      return (
        <SettingsPage
          settings={settings}
          onChange={update}
          loaded={loaded}
          loadError={error}
        />
      );
    if (page === "safety") return <SafetyPage />;
    return null;
  };

  const pageLabel = NAV.find((item) => item.id === page)?.label ?? "Dashboard";

  return (
    <div className="system-backdrop flex h-full flex-col text-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-bg"
      >
        Skip to main content
      </a>
      <AppHeader />
      <div className="flex min-h-0 flex-1">
        <Sidebar items={NAV} active={page} onSelect={setPage} />
        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-y-auto px-8 py-7"
        >
          {/* Only the page name is announced; marking the whole scroll area live made
            screen readers read every control again on each update. */}
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {pageLabel}
          </p>
          {page !== "settings" && hotkeyError && (
            <div
              role="alert"
              className="mx-auto mb-6 flex max-w-4xl items-start gap-2 rounded-lg border border-warn/50 bg-warn/10 p-3 text-sm text-warn"
            >
              <AlertTriangle
                size={16}
                className="mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <span>{hotkeyError}</span>
            </div>
          )}
          {renderPage()}
        </main>
      </div>
    </div>
  );
}
