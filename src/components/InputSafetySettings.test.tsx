import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { InputSafetySettings } from "./InputSafetySettings";
import type { SafetyStatus, WindowTarget } from "../lib/types";

const mocks = vi.hoisted(() => ({
  inputSafetyList: vi.fn(),
  inputSafetyStatus: vi.fn(),
  inputSafetyLock: vi.fn(),
  inputSafetyUnlock: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    inputSafetyList: mocks.inputSafetyList,
    inputSafetyStatus: mocks.inputSafetyStatus,
    inputSafetyLock: mocks.inputSafetyLock,
    inputSafetyUnlock: mocks.inputSafetyUnlock,
  },
  isTauri: () => true,
  errorMessage: (e: unknown) => (typeof e === "string" ? e : "error"),
}));

const target: WindowTarget = {
  hwnd: 131276,
  pid: 4242,
  processName: "KeyTarget.exe",
  title: "UDA Keyboard Target",
  foreground: true,
  available: true,
};

const unlocked: SafetyStatus = { locked: false, target: null, error: null };
const locked: SafetyStatus = { locked: true, target, error: null };

function renderSettings() {
  render(<InputSafetySettings />);
}

describe("InputSafetySettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.inputSafetyList.mockResolvedValue([target]);
    mocks.inputSafetyStatus.mockResolvedValue(unlocked);
    mocks.inputSafetyLock.mockResolvedValue(locked);
    mocks.inputSafetyUnlock.mockResolvedValue(unlocked);
  });

  it("lists a window with its process, PID and foreground state", async () => {
    renderSettings();
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: /KeyTarget.exe/ }),
      ).toBeTruthy(),
    );
    const option = screen.getByRole("option", { name: /UDA Keyboard Target/ });
    expect(option).toHaveTextContent("PID 4242");
    expect(option).toHaveTextContent("foreground");
  });

  it("locks to the selected handle and shows the live target", async () => {
    renderSettings();
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: /KeyTarget.exe/ }),
      ).toBeTruthy(),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Target window" }), {
      target: { value: "131276" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Lock to selected window" }),
    );
    await waitFor(() =>
      expect(mocks.inputSafetyLock).toHaveBeenCalledWith(131276),
    );
    expect(await screen.findByText("UDA Keyboard Target")).toBeTruthy();
    expect(screen.getByText(/HWND 131276/)).toBeTruthy();
    expect(screen.getAllByText("yes").length).toBeGreaterThan(0);
  });

  it("refuses to enable the lock without a selected window", async () => {
    renderSettings();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Lock input to one window" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Choose a window first/,
    );
    expect(mocks.inputSafetyLock).not.toHaveBeenCalled();
  });

  it("turns the lock off through the same checkbox", async () => {
    mocks.inputSafetyStatus.mockResolvedValue(locked);
    renderSettings();
    const checkbox = await screen.findByRole("checkbox", {
      name: "Lock input to one window",
    });
    await waitFor(() => expect(checkbox).toBeChecked());
    fireEvent.click(checkbox);
    await waitFor(() =>
      expect(mocks.inputSafetyUnlock).toHaveBeenCalledTimes(1),
    );
  });

  it("shows a disappeared target as a warning without falling back", async () => {
    mocks.inputSafetyStatus.mockResolvedValue({
      locked: true,
      target: { ...target, available: false, foreground: false },
      error:
        "The locked target window is no longer available. Select another window or turn off target lock.",
    });
    renderSettings();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /no longer available/,
    );
    expect(screen.getAllByText("no").length).toBeGreaterThan(0);
    expect(mocks.inputSafetyLock).not.toHaveBeenCalled();
  });
});
