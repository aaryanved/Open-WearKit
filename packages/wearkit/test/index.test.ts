import { describe, expect, it } from "vitest";
import { VERSION } from "../src/index.js";

describe("wearkit", () => {
  it("exports a version string", () => {
    expect(VERSION).toBe("0.0.0");
  });
});
