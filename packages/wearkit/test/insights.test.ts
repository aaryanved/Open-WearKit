import { describe, expect, it } from "vitest";
import {
  addDays,
  cadence,
  cardioFitness,
  computeInsights,
  createWearKit,
  heartRateRhythm,
  MemoryTokenStore,
  readiness,
  restingHeartRateAlert,
  sleepDebt,
  sleepRegularity,
  sleepTiming,
  stepsAgainstEvidence,
  trainingLoad,
  trimp,
  type DailySummary,
  type ExerciseSession,
  type HeartRateSeriesPoint,
  type MetricResult,
  type SleepSession,
  type TimeSeriesPoint,
} from "../src/index.js";
import { startOfDay } from "../src/dates.js";

const END = "2026-12-06";
const NONE = { status: "no_data", value: null } as const;
const DENIED = { status: "not_authorized", value: null } as const;
const has = <T>(value: T): MetricResult<T> => ({ status: "available", value });

function day(date: string, fields: Partial<DailySummary> = {}): DailySummary {
  return {
    date,
    steps: NONE,
    distanceMeters: NONE,
    activeCaloriesKcal: NONE,
    totalCaloriesKcal: NONE,
    activeZoneMinutes: NONE,
    heartRate: NONE,
    restingHeartRateBpm: NONE,
    heartRateVariability: NONE,
    sleep: NONE,
    exercises: has([]),
    vo2Max: NONE,
    ...fields,
  };
}

/** `count` days ending on END, oldest first. `fields(i)` gets the index from the oldest day. */
function days(count: number, fields: (index: number) => Partial<DailySummary>): DailySummary[] {
  return Array.from({ length: count }, (_, index) =>
    day(addDays(END, index - count + 1), fields(index)),
  );
}

function night(date: string, bed: string, wake: string, options: Partial<SleepSession> = {}) {
  // Bedtimes before noon fall on the wake date, later ones on the evening before.
  const start = `${bed < "12:00" ? date : addDays(date, -1)}T${bed}:00Z`;
  const end = `${date}T${wake}:00Z`;
  const minutes = (Date.parse(end) - Date.parse(start)) / 60_000;
  const session: SleepSession = {
    id: null,
    date,
    start,
    end,
    type: "stages",
    isMainSleep: true,
    isNap: false,
    isProcessed: true,
    minutesAsleep: minutes,
    minutesAwake: 0,
    minutesInBed: minutes,
    minutesToFallAsleep: 0,
    stageMinutes: { light: minutes },
    stages: [{ stage: "light", start, end }],
    ...options,
  };
  return session;
}

function workout(
  date: string,
  minutes: number,
  averageHeartRateBpm: number | null,
): ExerciseSession {
  return {
    id: null,
    date,
    type: "RUNNING",
    name: "Run",
    start: `${date}T07:00:00Z`,
    end: `${date}T07:${String(minutes).padStart(2, "0")}:00Z`,
    durationSeconds: minutes * 60,
    activeDurationSeconds: minutes * 60,
    caloriesKcal: null,
    distanceMeters: null,
    steps: null,
    averageHeartRateBpm,
    activeZoneMinutes: null,
  };
}

describe("readiness", () => {
  const stable = (index: number) => ({
    heartRateVariability: has({ averageMs: 50 + (index % 3), deepSleepMs: null }),
    restingHeartRateBpm: has(55 + (index % 3) - 1),
    sleep: has(night(addDays(END, index - 59), "23:00", "07:00")),
  });

  it("is normal when HRV and resting heart rate are in their usual ranges", () => {
    const result = readiness(days(60, stable), END);
    expect(result.status).toBe("available");
    expect(result.value).toMatchObject({
      state: "normal",
      heartRateVariability: { state: "within" },
      restingHeartRate: { state: "within", bpm: 56 },
      sleep: { state: "within", minutesAsleep: 480 },
    });
  });

  it("is low when HRV drops and resting heart rate rises", () => {
    const input = days(60, (index) =>
      index < 53
        ? stable(index)
        : {
            heartRateVariability: has({ averageMs: 30, deepSleepMs: null }),
            restingHeartRateBpm: has(64),
          },
    );
    expect(readiness(input, END).value).toMatchObject({
      state: "low",
      heartRateVariability: { state: "below" },
      restingHeartRate: { state: "above" },
    });
  });

  it("calibrates until it has two weeks of history, and respects permissions", () => {
    expect(readiness(days(10, stable), END)).toMatchObject({
      status: "calibrating",
      daysAvailable: 9,
      daysRequired: 14,
    });
    const denied = days(30, () => ({ heartRateVariability: DENIED, restingHeartRateBpm: DENIED }));
    expect(readiness(denied, END).status).toBe("not_authorized");
    expect(
      readiness(
        days(30, () => ({})),
        END,
      ).status,
    ).toBe("no_data");
  });
});

describe("resting heart rate alert", () => {
  it("alerts on a sustained rise and stays quiet otherwise", () => {
    const normal = (index: number) => ({ restingHeartRateBpm: has(54 + (index % 3)) });
    expect(restingHeartRateAlert(days(60, normal), END).value).toMatchObject({ level: "none" });

    const rising = days(60, (index) =>
      index < 55 ? normal(index) : { restingHeartRateBpm: has(62) },
    );
    expect(restingHeartRateAlert(rising, END).value).toMatchObject({
      level: "alert",
      bpm: 62,
      baselineBpm: 55,
      elevatedDays: 5,
    });

    const oneHighDay = days(60, (index) =>
      index < 59 ? normal(index) : { restingHeartRateBpm: has(60) },
    );
    expect(restingHeartRateAlert(oneHighDay, END).value?.level).toBe("watch");

    // Before today's value arrives, the trend uses yesterday's.
    const morning = [...rising.slice(0, -1), day(END)];
    expect(restingHeartRateAlert(morning, END).value).toMatchObject({
      date: addDays(END, -1),
      level: "alert",
      elevatedDays: 4,
    });
    expect(restingHeartRateAlert(days(20, normal), END).status).toBe("calibrating");
  });
});

describe("training load", () => {
  const base = (index: number, sessions: ExerciseSession[]): Partial<DailySummary> => ({
    steps: has(8000),
    restingHeartRateBpm: has(50),
    heartRate: has({ averageBpm: 70, minBpm: 48, maxBpm: 190 }),
    exercises: has(sessions.map((session) => ({ ...session, date: addDays(END, index - 59) }))),
  });

  it("scores workouts by heart rate reserve used", () => {
    expect(trimp(workout(END, 30, 120), 50, 190)).toBe(15);
    expect(trimp(workout(END, 30, 40), 50, 190)).toBe(0);
    expect(trimp(workout(END, 30, null), 50, 190)).toBeNull();
  });

  it("is usual under steady training and above usual after a spike", () => {
    const steady = days(60, (index) => base(index, [workout(END, 30, 120)]));
    const result = trainingLoad(steady, END);
    expect(result.value).toMatchObject({
      load: 15,
      status: "usual",
      maxHeartRateBpm: 190,
      restingHeartRateBpm: 50,
      maxHeartRateSource: "observed",
      unscoredSessions: 0,
    });
    expect(result.value?.history).toHaveLength(28);
    expect(result.value?.ratio).toBeCloseTo(1, 1);

    const spike = days(60, (index) =>
      base(
        index,
        index >= 53 ? [workout(END, 59, 160), workout(END, 59, 160)] : [workout(END, 30, 120)],
      ),
    );
    expect(trainingLoad(spike, END).value?.status).toBe("above_usual");
    expect(trainingLoad(spike, END, { age: 40 }).value).toMatchObject({
      maxHeartRateBpm: 180,
      maxHeartRateSource: "age",
    });
  });

  it("calibrates without four weeks of data", () => {
    expect(
      trainingLoad(
        days(20, (index) => base(index, [])),
        END,
      ),
    ).toMatchObject({
      status: "calibrating",
      daysRequired: 28,
    });
  });
});

describe("sleep", () => {
  const dates = Array.from({ length: 14 }, (_, index) => addDays(END, index - 13));

  it("scores identical nights as perfectly regular", () => {
    const result = sleepRegularity(dates.map((date) => night(date, "23:00", "07:00")));
    expect(result.value).toEqual({ index: 100, daysCompared: 13 });
  });

  it("scores shifting schedules lower, and skips nights without data", () => {
    const shifting = dates.map((date, index) =>
      index % 2 === 0 ? night(date, "23:00", "07:00") : night(date, "03:00", "11:00"),
    );
    const shifted = sleepRegularity(shifting).value?.index ?? 100;
    expect(shifted).toBeLessThan(50);

    const withGap = dates
      .filter((_, index) => index !== 6)
      .map((date) => night(date, "23:00", "07:00"));
    expect(sleepRegularity(withGap).value?.index).toBe(100);
    expect(sleepRegularity(withGap.slice(0, 5)).status).toBe("calibrating");
  });

  it("averages timing across midnight and measures social jetlag", () => {
    // 2026-12-05 is a Saturday and 2026-12-06 a Sunday: those nights sleep an hour later.
    const nights = dates.map((date) => {
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      return weekday === 0 || weekday === 6
        ? night(date, "00:30", "08:30")
        : night(date, "23:30", "07:30");
    });
    const result = sleepTiming(nights, "UTC");
    expect(result.value).toMatchObject({
      averageMidpoint: "03:47",
      socialJetlagMinutes: 60,
      nights: 14,
    });
    expect(result.value?.averageBedtime).toBe("23:47");
  });

  it("adds up sleep debt against need", () => {
    const short = dates.map((date) => night(date, "00:00", "07:00"));
    expect(sleepDebt(short, END, 480).value).toEqual({
      debtMinutes: 14 * 60,
      needMinutes: 480,
      needSource: "option",
      nights: 14,
    });
    expect(sleepDebt(short, END).value).toMatchObject({
      needMinutes: 420,
      needSource: "free_nights",
      debtMinutes: 0,
    });
    expect(sleepDebt(short.slice(0, 3), END).status).toBe("calibrating");
  });
});

describe("heart rate rhythm", () => {
  function hourly(hours: number, peakHour: number): HeartRateSeriesPoint[] {
    const start = Date.parse("2026-12-01T00:00:00Z");
    return Array.from({ length: hours }, (_, index) => {
      const clock = index % 24;
      const bpm = 70 + 10 * Math.cos(((clock + 0.5 - peakHour) * 2 * Math.PI) / 24);
      return {
        start: new Date(start + index * 3_600_000).toISOString(),
        end: new Date(start + (index + 1) * 3_600_000).toISOString(),
        averageBpm: bpm,
        minBpm: bpm,
        maxBpm: bpm,
      };
    });
  }

  it("recovers the daily high, low, and swing", () => {
    expect(heartRateRhythm(hourly(96, 15), "UTC").value).toEqual({
      averageBpm: 70,
      amplitudeBpm: 10,
      peakTime: "15:00",
      lowTime: "03:00",
      fit: 1,
      days: 4,
    });
    expect(heartRateRhythm(hourly(48, 15), "UTC").status).toBe("calibrating");
  });
});

describe("activity", () => {
  it("measures walking cadence from one-minute steps", () => {
    const start = Date.parse("2026-12-06T12:00:00Z");
    const minute = (index: number, value: number): TimeSeriesPoint => ({
      start: new Date(start + index * 60_000).toISOString(),
      end: new Date(start + (index + 1) * 60_000).toISOString(),
      value,
    });
    const steps = [
      ...Array.from({ length: 30 }, (_, index) => minute(index, 110)),
      ...Array.from({ length: 10 }, (_, index) => minute(30 + index, 135)),
      minute(40, 20),
    ];
    expect(cadence(steps).value).toEqual({
      peakOneMinute: 135,
      peakThirtyMinutes: 118,
      moderateMinutes: 30,
      vigorousMinutes: 10,
    });
    expect(cadence([]).status).toBe("no_data");
  });

  it("compares steps with the evidence for the person's age", () => {
    const input = days(7, () => ({ steps: has(7000) }));
    expect(stepsAgainstEvidence(input, END, 65).value).toMatchObject({
      averageSteps: 7000,
      targetRange: [6000, 8000],
      state: "within",
    });
    expect(stepsAgainstEvidence(input, END, 30).value?.state).toBe("below");
  });

  it("reports Google's VO2 max and its change over a month", () => {
    const input = days(40, (index) => ({
      vo2Max: has({ mlPerKgPerMin: 40 + index / 10, fitnessLevel: "good", estimated: false }),
    }));
    expect(cardioFitness(input, END).value).toMatchObject({
      date: END,
      mlPerKgPerMin: 43.9,
      fitnessLevel: "good",
      changeSinceMonthAgo: 3.7,
    });
    expect(
      cardioFitness(
        days(40, () => ({ vo2Max: DENIED })),
        END,
      ).status,
    ).toBe("not_authorized");
  });
});

describe("computeInsights", () => {
  it("marks insights whose data wasn't granted, and needs an age for step targets", () => {
    const input = days(30, () => ({ sleep: DENIED, heartRate: DENIED }));
    const insights = computeInsights({ days: input });
    expect(insights.date).toBe(END);
    expect(insights.sleepRegularity.status).toBe("not_authorized");
    expect(insights.sleepDebt.status).toBe("not_authorized");
    expect(insights.heartRateRhythm.status).toBe("not_authorized");
    expect(insights.steps).toBeNull();
    expect(computeInsights({ days: input, age: 40 }).steps?.status).toBe("no_data");
  });

  it("reads everything it needs through getInsights", async () => {
    const now = Date.parse("2026-12-07T20:00:00Z");
    const wearkit = createWearKit({
      mock: true,
      tokenStore: new MemoryTokenStore(),
      timeZone: "UTC",
      now: () => now,
    });
    const { url, state } = wearkit.createAuthorization({ userId: "u" });
    const callback = new URL(url);
    await wearkit.completeAuthorization({
      code: callback.searchParams.get("code") ?? "",
      state: callback.searchParams.get("state") ?? "",
      expectedState: state,
      userId: "u",
    });
    const insights = await wearkit.user("u").getInsights({ date: END, age: 35 });
    for (const key of [
      "readiness",
      "restingHeartRateAlert",
      "trainingLoad",
      "cardioFitness",
      "sleepRegularity",
      "sleepTiming",
      "sleepDebt",
      "heartRateRhythm",
      "cadence",
    ] as const) {
      expect(insights[key].status, key).toBe("available");
    }
    expect(insights.steps?.status).toBe("available");

    const limited = await wearkit.user("u").getInsights({ date: END, metrics: ["steps"] });
    expect(limited.readiness.status).toBe("not_authorized");
    expect(limited.sleepDebt.status).toBe("not_authorized");
  });
});

describe("startOfDay", () => {
  it("finds local midnight across time zones and daylight saving", () => {
    expect(new Date(startOfDay("2026-12-07", "America/Toronto")).toISOString()).toBe(
      "2026-12-07T05:00:00.000Z",
    );
    expect(new Date(startOfDay("2026-07-07", "America/Toronto")).toISOString()).toBe(
      "2026-07-07T04:00:00.000Z",
    );
    expect(new Date(startOfDay("2026-12-07", "Asia/Kolkata")).toISOString()).toBe(
      "2026-12-06T18:30:00.000Z",
    );
  });
});
