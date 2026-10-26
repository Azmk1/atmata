import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useAutomationStatus } from "./useClickerStatus";
import type { ClickerStatus } from "../lib/types";

vi.mock("../lib/api", () => ({ isTauri: () => true }));

const idle: ClickerStatus = { state: "idle" };
const running: ClickerStatus = { state: "running" };
const stopped: ClickerStatus = {
  state: "stopped",
  stats: { successfulClicks: 5, failedClicks: 0 },
};

describe("useAutomationStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("picks up a run started outside the page, such as from a global hotkey", async () => {
    // Regression: the hook used to stop polling once idle, so a hotkey-started run
    // left the Dashboard and the tool page showing "Ready"/"Idle" while input was
    // being sent.
    const read = vi
      .fn<() => Promise<ClickerStatus>>()
      .mockResolvedValueOnce(idle)
      .mockResolvedValue(running);
    const { result } = renderHook(() => useAutomationStatus(read));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual(idle);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current).toEqual(running);
  });

  it("reports the terminal state of a run it never started", async () => {
    const read = vi
      .fn<() => Promise<ClickerStatus>>()
      .mockResolvedValueOnce(running)
      .mockResolvedValue(stopped);
    const { result } = renderHook(() => useAutomationStatus(read));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual(running);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(result.current).toEqual(stopped);
  });

  it("re-reads immediately when the caller starts a run", async () => {
    const read = vi
      .fn<() => Promise<ClickerStatus>>()
      .mockResolvedValue(running);
    const { result, rerender } = renderHook(
      ({ wake }: { wake: number }) => useAutomationStatus(read, wake),
      { initialProps: { wake: 0 } },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    read.mockClear();

    rerender({ wake: 1 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual(running);
  });

  it("keeps polling after a failed read", async () => {
    const read = vi
      .fn<() => Promise<ClickerStatus>>()
      .mockRejectedValueOnce(new Error("ipc busy"))
      .mockResolvedValue(running);
    const { result } = renderHook(() => useAutomationStatus(read));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual(idle);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current).toEqual(running);
  });
});
