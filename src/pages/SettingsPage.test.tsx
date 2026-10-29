import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SettingsPage } from "./SettingsPage";
import { DEFAULT_SETTINGS } from "../lib/defaults";
import type { AppSettings, WorkflowSummary } from "../lib/types";

const mocks = vi.hoisted(() => ({
  hotkeyStatus: vi.fn(),
  macroList: vi.fn(),
  workflowList: vi.fn(),
  inputSafetyList: vi.fn(),
  inputSafetyStatus: vi.fn(),
  inputSafetyLock: vi.fn(),
  inputSafetyUnlock: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    hotkeyStatus: mocks.hotkeyStatus,
    macroList: mocks.macroList,
    workflowList: mocks.workflowList,
    inputSafetyList: mocks.inputSafetyList,
    inputSafetyStatus: mocks.inputSafetyStatus,
    inputSafetyLock: mocks.inputSafetyLock,
    inputSafetyUnlock: mocks.inputSafetyUnlock,
  },
  isTauri: () => true,
}));

const workflow: WorkflowSummary = {
  id: "w-1-abc",
  name: "Daily Routine",
  nodeCount: 3,
  modifiedAt: "2026-01-01T00:00:00Z",
};

function renderPage(overrides: Partial<AppSettings> = {}) {
  const settings = { ...DEFAULT_SETTINGS, ...overrides };
  const onChange = vi.fn().mockResolvedValue(null);
  render(
    <SettingsPage
      settings={settings}
      onChange={onChange}
      loaded
      loadError={null}
    />,
  );
  return { onChange, settings };
}

const recordButton = (label: string) =>
  screen.getByRole("button", { name: `${label}: record shortcut` });

describe("SettingsPage global hotkeys", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hotkeyStatus.mockResolvedValue(null);
    mocks.macroList.mockResolvedValue([]);
    mocks.workflowList.mockResolvedValue([workflow]);
    mocks.inputSafetyList.mockResolvedValue([]);
    mocks.inputSafetyStatus.mockResolvedValue({
      locked: false,
      target: null,
      error: null,
    });
    mocks.inputSafetyLock.mockResolvedValue({
      locked: false,
      target: null,
      error: null,
    });
    mocks.inputSafetyUnlock.mockResolvedValue({
      locked: false,
      target: null,
      error: null,
    });
  });

  it("captures a combination and shows it before saving", async () => {
    const { onChange } = renderPage();
    const button = recordButton("Start Auto Clicker");
    fireEvent.click(button);
    expect(button).toHaveTextContent("Press shortcut…");
    fireEvent.keyDown(button, { key: "F6", ctrlKey: true, altKey: true });
    expect(button).toHaveTextContent("Ctrl+Alt+F6");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save hotkeys" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.calls[0][0].startAutoClickerShortcut).toBe(
      "Ctrl+Alt+F6",
    );
  });

  it("rejects a combination without a modifier", () => {
    renderPage();
    const button = recordButton("Start Key Presser");
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: "k" });
    expect(screen.getByRole("alert")).toHaveTextContent(/Include Ctrl/);
  });

  it("names both actions when shortcuts conflict", async () => {
    const { onChange } = renderPage({
      stopAutoClickerShortcut: "Ctrl+Alt+F5",
    });
    const button = recordButton("Start Auto Clicker");
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: "F5", ctrlKey: true, altKey: true });
    const alert = screen.getByRole("alert").textContent ?? "";
    expect(alert).toContain("same shortcut");
    expect(alert).toContain("Start Auto Clicker");
    expect(alert).toContain("Stop Auto Clicker");
    fireEvent.click(screen.getByRole("button", { name: "Save hotkeys" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("clears an optional binding but refuses to clear the emergency stop", async () => {
    const { onChange } = renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Clear Toggle Auto Clicker" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save hotkeys" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.calls[0][0].toggleAutoClickerShortcut).toBe("");

    onChange.mockClear();
    fireEvent.click(
      screen.getByRole("button", { name: "Clear Stop everything" }),
    );
    // The clear button disappears once the field is empty; Save reports the problem.
    fireEvent.click(screen.getByRole("button", { name: "Save hotkeys" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Emergency stop cannot be unassigned/,
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("restores the default bindings", async () => {
    const { onChange } = renderPage({
      startAutoClickerShortcut: "Ctrl+Alt+F9",
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Restore default hotkeys" }),
    );
    expect(recordButton("Start Auto Clicker")).toHaveTextContent(
      "Not assigned",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save hotkeys" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.calls[0][0]).toMatchObject({
      startAutoClickerShortcut: "",
      toggleAutoClickerShortcut: "Ctrl+Alt+F1",
      hotkeyMacroId: null,
    });
  });

  it("saves the selected workflow id, not its name", async () => {
    const { onChange } = renderPage();
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: "Daily Routine" }),
      ).toBeTruthy(),
    );
    fireEvent.change(
      screen.getByRole("combobox", {
        name: "Workflow started by the shortcut",
      }),
      { target: { value: "w-1-abc" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Save hotkeys" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.calls[0][0].hotkeyWorkflowId).toBe("w-1-abc");
  });

  it("shows a rejected save and a startup registration error", async () => {
    mocks.hotkeyStatus.mockResolvedValue(
      "Start Auto Clicker could not be registered.",
    );
    const { onChange } = renderPage();
    await waitFor(() =>
      expect(screen.getByText(/could not be registered/)).toBeTruthy(),
    );
    onChange.mockResolvedValueOnce("OS refused it.");
    fireEvent.click(recordButton("Start Auto Clicker"));
    fireEvent.keyDown(recordButton("Start Auto Clicker"), {
      key: "F7",
      ctrlKey: true,
      altKey: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Save hotkeys" }));
    await waitFor(() =>
      expect(screen.getByText("OS refused it.")).toBeTruthy(),
    );
  });
});
