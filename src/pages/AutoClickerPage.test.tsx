import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AutoClickerPage } from "./AutoClickerPage";
import { DEFAULT_SETTINGS } from "../lib/defaults";
import type { ClickerStatus } from "../lib/types";

const mocks = vi.hoisted(() => ({
  clickerStart: vi.fn(),
  clickerStop: vi.fn(),
  clickerStatus: vi.fn(),
  inputSafetyStatus: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    clickerStart: mocks.clickerStart,
    clickerStop: mocks.clickerStop,
    clickerStatus: mocks.clickerStatus,
    inputSafetyStatus: mocks.inputSafetyStatus,
  },
  errorMessage: (e: unknown) => (typeof e === "string" ? e : "error"),
  isTauri: () => true,
}));

const idle: ClickerStatus = { state: "idle" };

function renderPage() {
  const onSettingsChange = vi.fn().mockResolvedValue(null);
  render(
    <AutoClickerPage
      settings={DEFAULT_SETTINGS}
      onSettingsChange={onSettingsChange}
    />,
  );
  return { onSettingsChange };
}

describe("AutoClickerPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.clickerStatus.mockResolvedValue(idle);
    mocks.clickerStart.mockResolvedValue(undefined);
    mocks.clickerStop.mockResolvedValue(undefined);
    mocks.inputSafetyStatus.mockResolvedValue({
      locked: false,
      target: null,
      error: null,
    });
  });

  it("starts idle with Start enabled and Stop disabled", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("clicker-state")).toHaveTextContent("Idle"),
    );
    expect(screen.getByRole("button", { name: /start/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /stop/i })).toBeDisabled();
  });

  it("sends the configuration when Start is pressed", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /start/i }));
    await waitFor(() => expect(mocks.clickerStart).toHaveBeenCalledTimes(1));
    expect(mocks.clickerStart).toHaveBeenCalledWith(DEFAULT_SETTINGS.clicker);
  });

  it("blocks Start and explains an interval that is too fast", async () => {
    renderPage();
    const interval = screen.getByLabelText("Interval in milliseconds");
    fireEvent.change(interval, { target: { value: "1" } });
    expect(screen.getByRole("button", { name: /start/i })).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(
      /Click interval must be/,
    );
    expect(mocks.clickerStart).not.toHaveBeenCalled();
  });

  it("shows Stop enabled while running and sends a stop request", async () => {
    mocks.clickerStatus.mockResolvedValue({ state: "running" });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("clicker-state")).toHaveTextContent("Running"),
    );
    expect(screen.getByRole("button", { name: /start/i })).toBeDisabled();
    const stop = screen.getByRole("button", { name: /stop/i });
    expect(stop).toBeEnabled();
    fireEvent.click(stop);
    await waitFor(() => expect(mocks.clickerStop).toHaveBeenCalledTimes(1));
  });

  it("shows backend error messages in an alert", async () => {
    const errorStatus: ClickerStatus = {
      state: "error",
      stats: { successfulClicks: 2, failedClicks: 1 },
      message: "Could not send mouse input: denied",
    };
    mocks.clickerStatus.mockResolvedValue(errorStatus);
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not send mouse input: denied",
    );
    await waitFor(() =>
      expect(screen.getByTestId("counter-successful")).toHaveTextContent("2"),
    );
    expect(screen.getByTestId("counter-failed")).toHaveTextContent("1");
  });

  it("moves from Idle to Running after Start without a remount", async () => {
    // Regression: Start used to leave the status stuck on Idle until the page remounted.
    mocks.clickerStatus
      .mockResolvedValueOnce(idle)
      .mockResolvedValue({ state: "running" });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("clicker-state")).toHaveTextContent("Idle"),
    );
    fireEvent.click(screen.getByRole("button", { name: /start/i }));
    await waitFor(() =>
      expect(screen.getByTestId("clicker-state")).toHaveTextContent("Running"),
    );
    expect(screen.getByRole("button", { name: /start/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /stop/i })).toBeEnabled();
  });

  it("disables the configuration controls while running", async () => {
    mocks.clickerStatus.mockResolvedValue({ state: "running" });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("clicker-state")).toHaveTextContent("Running"),
    );
    expect(screen.getByLabelText("Interval in milliseconds")).toBeDisabled();
  });

  it("sends window-client coordinates and shows the selected target", async () => {
    mocks.inputSafetyStatus.mockResolvedValue({
      locked: true,
      target: {
        hwnd: 10,
        pid: 42,
        processName: "ClickTarget.exe",
        title: "UDA Click Target",
        foreground: true,
        available: true,
      },
      error: null,
    });
    renderPage();
    fireEvent.change(screen.getByTestId("clicker-position-mode"), {
      target: { value: "window" },
    });
    fireEvent.change(screen.getByTestId("clicker-x"), {
      target: { value: "100" },
    });
    fireEvent.change(screen.getByTestId("clicker-y"), {
      target: { value: "100" },
    });
    expect(await screen.findByText(/UDA Click Target/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /start/i }));
    await waitFor(() => expect(mocks.clickerStart).toHaveBeenCalledTimes(1));
    expect(mocks.clickerStart).toHaveBeenCalledWith(
      expect.objectContaining({
        positionMode: "window",
        x: 100,
        y: 100,
      }),
    );
  });
});
