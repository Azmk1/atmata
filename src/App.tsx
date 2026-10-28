import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  MousePointerClick,
  Keyboard,
  Circle,
  Workflow,
  ListChecks,
  ShieldCheck,
  Settings as SettingsIcon,
} from "lucide-react";
import { Sidebar, type NavItem } from "./components/Sidebar";
import { DashboardPage } from "./pages/DashboardPage";
import { AutoClickerPage } from "./pages/AutoClickerPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SafetyPage } from "./pages/SafetyPage";
import { ComingSoonPage } from "./pages/ComingSoonPage";
import { KeyPresserPage } from "./pages/KeyPresserPage";
import { MacroRecorderPage } from "./pages/MacroRecorderPage";
import { useAppSettings } from "./hooks/useAppSettings";

export type PageId =
  | "dashboard"
  | "autoClicker"
  | "keyPresser"
  | "macroRecorder"
  | "workflows"
  | "automations"
  | "safety"
  | "settings";

const NAV: NavItem<PageId>[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "autoClicker", label: "Auto Clicker", icon: MousePointerClick },
  { id: "keyPresser", label: "Key Presser", icon: Keyboard },
  { id: "macroRecorder", label: "Macro Recorder", icon: Circle },
  { id: "workflows", label: "Workflows", icon: Workflow },
  { id: "automations", label: "My Automations", icon: ListChecks },
  { id: "safety", label: "Safety Center", icon: ShieldCheck },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];

const COMING_SOON: Partial<Record<PageId, string>> = {
  workflows: "Workflows",
  automations: "My Automations",
};

export default function App() {
  const [page, setPage] = useState<PageId>("dashboard");
  const { settings, update, loaded, error } = useAppSettings();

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
    const name = COMING_SOON[page];
    return name ? <ComingSoonPage name={name} /> : null;
  };

  return (
    <div className="system-backdrop flex h-full text-text">
      <Sidebar items={NAV} active={page} onSelect={setPage} />
      <main className="flex-1 overflow-y-auto p-8" aria-live="polite">
        {renderPage()}
      </main>
    </div>
  );
}
