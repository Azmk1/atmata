import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./hooks/useAppSettings", async () => {
  const { DEFAULT_SETTINGS } = await import("./lib/defaults");
  return {
    useAppSettings: () => ({
      settings: DEFAULT_SETTINGS,
      update: vi.fn(),
      loaded: true,
      error: null,
    }),
  };
});

vi.mock("./pages/DashboardPage", () => ({
  DashboardPage: () => <div>Dashboard stub</div>,
}));

import App from "./App";

describe("App shell accessibility", () => {
  it("announces only the page name, not the whole scrolling page", () => {
    render(<App />);
    const main = document.querySelector("main");
    expect(main).not.toBeNull();
    expect(main).not.toHaveAttribute("aria-live");

    const live = document.querySelector('[aria-live="polite"]');
    expect(live).toHaveTextContent("Dashboard");
    expect(live).toHaveClass("sr-only");
  });

  it("offers a skip link to the main content", () => {
    render(<App />);
    expect(
      screen.getByRole("link", { name: "Skip to main content" }),
    ).toHaveAttribute("href", "#main-content");
    expect(document.querySelector("main")).toHaveAttribute(
      "id",
      "main-content",
    );
  });

  it("does not ship the placeholder My Automations destination", () => {
    render(<App />);
    expect(screen.queryByText("My Automations")).not.toBeInTheDocument();
  });

  it("keeps the wordmark as the primary heading and states that it is local", () => {
    render(<App />);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /universal automation/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Local only")).toBeInTheDocument();
  });

  it("marks the active route and announces the new page name", () => {
    render(<App />);
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    const dashboard = nav.getByRole("button", { name: /dashboard/i });
    expect(dashboard).toHaveAttribute("aria-current", "page");

    fireEvent.click(nav.getByRole("button", { name: /safety center/i }));

    expect(nav.getByRole("button", { name: /safety center/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(dashboard).not.toHaveAttribute("aria-current");
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(
      "Safety Center",
    );
  });
});
