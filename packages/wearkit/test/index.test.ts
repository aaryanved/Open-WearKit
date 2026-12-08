import { describe, expect, it } from "vitest";
import { VERSION } from "../src/index.js";

describe("wearkit", () => {
  it("exports a version string", () => {
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});
