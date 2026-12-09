import { describe, expect, it, vi } from "vitest";
import { isWearKitError, WearKitError } from "../src/errors.js";

describe("WearKitError", () => {
  it("is recognized when it comes from another copy of the package", async () => {
    vi.resetModules();
    const other = await import("../src/errors.js");
    expect(other.WearKitError).not.toBe(WearKitError);

    const foreign = new other.WearKitError("INVALID_ARGUMENT", "Bad date.");
    expect(foreign instanceof WearKitError).toBe(true);
    expect(isWearKitError(foreign)).toBe(true);
    expect(isWearKitError(foreign, "INVALID_ARGUMENT")).toBe(true);
    expect(isWearKitError(foreign, "NOT_CONNECTED")).toBe(false);
  });

  it("is not confused with other errors", () => {
    const lookalike = Object.assign(new Error("x"), {
      name: "WearKitError",
      code: "NOT_CONNECTED",
    });
    expect(lookalike instanceof WearKitError).toBe(false);
    expect(isWearKitError(lookalike)).toBe(false);
    expect(isWearKitError(null)).toBe(false);
    expect(new WearKitError("NOT_CONNECTED", "x") instanceof Error).toBe(true);
  });
});
