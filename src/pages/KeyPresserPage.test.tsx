import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { KeyPresserPage } from "./KeyPresserPage";
import { DEFAULT_SETTINGS } from "../lib/defaults";
import type { ClickerStatus } from "../lib/types";

const mocks = vi.hoisted(() => ({
  keyPresserStart: vi.fn(),
  keyPresserStop: vi.fn(),
  keyPresserStatus: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: {
    keyPresserStart: mocks.keyPresserStart,
    keyPresserStop: mocks.keyPresserStop,
    keyPresserStatus: mocks.keyPresserStatus,
  },
  toPressRequest: (c: unknown) => c,
  errorMessage: (e: unknown) => (typeof e === "string" ? e : "error"),
  isTauri: () => true,
}));

const idle: ClickerStatus = { state: "idle" };

function renderPage() {
  const onSettingsChange = vi.fn().mockResolvedValue(null);
  render(
    <KeyPresserPage
      settings={DEFAULT_SETTINGS}
      onSettingsChange={onSettingsChange}
    />,
  );
  return { onSettingsChange };
}

describe("KeyPresserPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.keyPresserStatus.mockResolvedValue(idle);
    mocks.keyPresserStart.mockResolvedValue(undefined);
    mocks.keyPresserStop.mockResolvedValue(undefined);
  });

  it("starts idle with Start enabled and Stop disabled", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("keypresser-state")).toHaveTextContent("Idle"),
    );
    expect(screen.getByTestId("keypresser-start")).toBeEnabled();
    expect(screen.getByTestId("keypresser-stop")).toBeDisabled();
  });

  it("blocks Start and explains an empty key", () => {
    renderPage();
    fireEvent.change(screen.getByTestId("keypresser-combo"), {
      target: { value: "  " },
    });
    expect(screen.getByTestId("keypresser-start")).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(/Choose a key/);
    expect(mocks.keyPresserStart).not.toHaveBeenCalled();
  });

  it("blocks Start when the interval is too fast", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Interval in milliseconds"), {
      target: { value: "1" },
    });
    expect(screen.getByTestId("keypresser-start")).toBeDisabled();
    expect(screen.getByRole("note")).toHaveTextContent(/Key interval must be/);
  });

  it("sends the configuration when Start is pressed", async () => {
    renderPage();
    fireEvent.click(screen.getByTestId("keypresser-start"));
    await waitFor(() => expect(mocks.keyPresserStart).toHaveBeenCalledTimes(1));
    expect(mocks.keyPresserStart).toHaveBeenCalledWith(
      DEFAULT_SETTINGS.keyPresser,
    );
  });

  it("moves from Idle to Running after Start without a remount", async () => {
    // Same regression as the Auto Clicker: the status must follow a new run.
    mocks.keyPresserStatus
      .mockResolvedValueOnce(idle)
      .mockResolvedValue({ state: "running" });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("keypresser-state")).toHaveTextContent("Idle"),
    );
    fireEvent.click(screen.getByTestId("keypresser-start"));
    await waitFor(() =>
      expect(screen.getByTestId("keypresser-state")).toHaveTextContent(
        "Running",
      ),
    );
    expect(screen.getByTestId("keypresser-start")).toBeDisabled();
    expect(screen.getByTestId("keypresser-stop")).toBeEnabled();
  });

  it("sends a stop request while running", async () => {
    mocks.keyPresserStatus.mockResolvedValue({ state: "running" });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("keypresser-state")).toHaveTextContent(
        "Running",
      ),
    );
    fireEvent.click(screen.getByTestId("keypresser-stop"));
    await waitFor(() => expect(mocks.keyPresserStop).toHaveBeenCalledTimes(1));
  });

  it("shows backend error messages in an alert", async () => {
    mocks.keyPresserStatus.mockResolvedValue({
      state: "error",
      stats: { successfulClicks: 2, failedClicks: 1 },
      message: "Could not send keyboard input: denied",
    });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not send keyboard input: denied",
    );
    await waitFor(() =>
      expect(screen.getByTestId("keypresser-successful")).toHaveTextContent(
        "2",
      ),
    );
    expect(screen.getByTestId("keypresser-failed")).toHaveTextContent("1");
  });

  it("disables configuration controls while running", async () => {
    mocks.keyPresserStatus.mockResolvedValue({ state: "running" });
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("keypresser-state")).toHaveTextContent(
        "Running",
      ),
    );
    expect(screen.getByTestId("keypresser-combo")).toBeDisabled();
  });
});
