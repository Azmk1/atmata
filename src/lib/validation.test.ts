import { describe, expect, it } from "vitest";
import {
  validateClickerConfig,
  MIN_INTERVAL_MS,
  MAX_INTERVAL_MS,
} from "./validation";
import { DEFAULT_CLICKER } from "./defaults";

describe("validateClickerConfig", () => {
  it("accepts defaults", () => {
    expect(validateClickerConfig(DEFAULT_CLICKER)).toBeNull();
  });

  it("rejects intervals below the safe minimum", () => {
    expect(
      validateClickerConfig({
        ...DEFAULT_CLICKER,
        intervalMs: MIN_INTERVAL_MS - 1,
      }),
    ).not.toBeNull();
  });

  it("accepts both interval boundaries", () => {
    expect(
      validateClickerConfig({
        ...DEFAULT_CLICKER,
        intervalMs: MIN_INTERVAL_MS,
      }),
    ).toBeNull();
    expect(
      validateClickerConfig({
        ...DEFAULT_CLICKER,
        intervalMs: MAX_INTERVAL_MS,
      }),
    ).toBeNull();
  });

  it("rejects non-integer and NaN intervals", () => {
    expect(
      validateClickerConfig({ ...DEFAULT_CLICKER, intervalMs: 12.5 }),
    ).not.toBeNull();
    expect(
      validateClickerConfig({ ...DEFAULT_CLICKER, intervalMs: Number.NaN }),
    ).not.toBeNull();
  });

  it("requires a positive repeat count only in count mode", () => {
    expect(
      validateClickerConfig({ ...DEFAULT_CLICKER, repeatCount: 0 }),
    ).not.toBeNull();
    expect(
      validateClickerConfig({
        ...DEFAULT_CLICKER,
        repeatMode: "continuous",
        repeatCount: 0,
      }),
    ).toBeNull();
  });

  it("rejects fixed coordinates that are not integers", () => {
    expect(
      validateClickerConfig({
        ...DEFAULT_CLICKER,
        positionMode: "fixed",
        x: Number.NaN,
        y: 0,
      }),
    ).not.toBeNull();
  });
});
