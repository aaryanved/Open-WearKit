import { describe, expect, it } from "vitest";
import {
  addDays,
  assertCivilDate,
  assertDateRange,
  chunkDateRange,
  civilDateOf,
  daysBetween,
  eachDate,
} from "../src/dates.js";
import { GOOGLE_HEALTH_SCOPES, metricsForScopes, scopesForMetrics } from "../src/metrics.js";

describe("dates", () => {
  it("validates calendar dates", () => {
    expect(assertCivilDate("2024-02-29")).toBe("2024-02-29");
    for (const bad of ["2023-02-29", "2026-13-01", "2026-1-1", "20261207", "yesterday"]) {
      expect(() => assertCivilDate(bad)).toThrow(
        expect.objectContaining({ code: "INVALID_ARGUMENT" }) as Error,
      );
    }
  });

  it("does date arithmetic across month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-12-01", "2026-12-08")).toBe(7);
    expect(eachDate("2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  it("chunks ranges", () => {
    expect(chunkDateRange("2026-12-01", "2026-12-30", 14)).toEqual([
      { start: "2026-12-01", end: "2026-12-14" },
      { start: "2026-12-15", end: "2026-12-28" },
      { start: "2026-12-29", end: "2026-12-30" },
    ]);
  });

  it("limits range length and order", () => {
    expect(() => assertDateRange("2026-12-08", "2026-12-01", 90)).toThrow(/on or after/);
    expect(() => assertDateRange("2026-01-01", "2026-12-31", 90)).toThrow(/at most 90 days/);
    expect(assertDateRange("2026-12-01", "2026-12-01", 1)).toEqual({
      start: "2026-12-01",
      end: "2026-12-01",
    });
  });

  it("computes local dates in a time zone", () => {
    const instant = new Date("2026-12-08T03:00:00Z");
    expect(civilDateOf(instant, "UTC")).toBe("2026-12-08");
    expect(civilDateOf(instant, "America/Los_Angeles")).toBe("2026-12-07");
    expect(() => civilDateOf(instant, "Not/AZone")).toThrow(/Unknown time zone/);
  });
});

describe("metrics", () => {
  it("requests the minimal set of scopes", () => {
    expect(scopesForMetrics(["steps", "distance", "exercise"])).toEqual([
      GOOGLE_HEALTH_SCOPES.activityAndFitness,
    ]);
    expect(scopesForMetrics(["sleep", "heartRate", "steps"])).toHaveLength(3);
  });

  it("maps granted scopes back to metrics", () => {
    expect(metricsForScopes([GOOGLE_HEALTH_SCOPES.sleep, "openid"])).toEqual(["sleep"]);
    expect(metricsForScopes([GOOGLE_HEALTH_SCOPES.healthMetrics])).toEqual([
      "heartRate",
      "restingHeartRate",
      "heartRateVariability",
    ]);
  });
});
