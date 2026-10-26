import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useAppSettings } from "./useAppSettings";
import { DEFAULT_SETTINGS } from "../lib/defaults";

const mocks = vi.hoisted(() => ({
  settingsGet: vi.fn(),
  settingsSave: vi.fn(),
}));

vi.mock("../lib/api", () => ({
  api: { settingsGet: mocks.settingsGet, settingsSave: mocks.settingsSave },
  errorMessage: (e: unknown) => (typeof e === "string" ? e : "error"),
  isTauri: () => true,
}));

describe("useAppSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settingsGet.mockResolvedValue(DEFAULT_SETTINGS);
    mocks.settingsSave.mockResolvedValue(undefined);
  });

  it("loads settings from disk", async () => {
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.settings).toEqual(DEFAULT_SETTINGS);
    expect(result.current.error).toBeNull();
  });

  it("reverts a rejected save without reporting it as a load failure", async () => {
    // Regression: a rejected save used to set the shared `error`, so Settings showed
    // "Settings could not be loaded; defaults are shown" next to a hotkey conflict.
    mocks.settingsSave.mockRejectedValue(
      "Toggle Key Presser uses the same shortcut",
    );
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let returned: string | null = null;
    await act(async () => {
      returned = await result.current.update({
        ...DEFAULT_SETTINGS,
        reducedMotion: true,
      });
    });

    expect(returned).toBe("Toggle Key Presser uses the same shortcut");
    expect(result.current.error).toBeNull();
    expect(result.current.settings.reducedMotion).toBe(false);
  });

  it("keeps a successful save", async () => {
    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      const returned = await result.current.update({
        ...DEFAULT_SETTINGS,
        reducedMotion: true,
      });
      expect(returned).toBeNull();
    });

    expect(result.current.settings.reducedMotion).toBe(true);
    expect(mocks.settingsSave).toHaveBeenCalledTimes(1);
  });
});
