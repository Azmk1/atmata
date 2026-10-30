import { render, screen } from "@testing-library/react";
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
});
