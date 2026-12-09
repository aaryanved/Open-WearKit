/**
 * A fake Google backend for mock mode and tests. It implements the HTTP endpoints WearKit calls
 * (OAuth token, revocation, identity, rollups, and reconcile) with the same request and response
 * shapes as the real Google Health API v4, and generates deterministic synthetic data: the same
 * date always produces the same values. None of it is real health data.
 */
import { addDays } from "../dates.js";
import { GOOGLE_REVOCATION_ENDPOINT, GOOGLE_TOKEN_ENDPOINT } from "../google/oauth.js";
import { GOOGLE_HEALTH_API_BASE_URL } from "../google/client.js";
import { civilToGoogleDate, durationToSeconds } from "../google/normalize.js";
import type {
  GoogleCivilDateTime,
  GoogleDataPoint,
  GoogleDailyRollUpRequest,
  GoogleRollUpRequest,
  GoogleRollupValues,
  GoogleSleepStage,
} from "../google/types.js";
import { GOOGLE_HEALTH_SCOPES } from "../metrics.js";

export const MOCK_AUTHORIZATION_CODE_PREFIX = "wearkit-mock-code.";
const ACCESS_PREFIX = "wearkit-mock-access.";
const REFRESH_PREFIX = "wearkit-mock-refresh.";
export const MOCK_HEALTH_USER_ID = "1000000000000000001";

/** Which scope each data type needs, mirroring the real API. */
const DATA_TYPE_SCOPES: Record<string, string> = {
  steps: GOOGLE_HEALTH_SCOPES.activityAndFitness,
  distance: GOOGLE_HEALTH_SCOPES.activityAndFitness,
  "active-energy-burned": GOOGLE_HEALTH_SCOPES.activityAndFitness,
  "total-calories": GOOGLE_HEALTH_SCOPES.activityAndFitness,
  "active-zone-minutes": GOOGLE_HEALTH_SCOPES.activityAndFitness,
  exercise: GOOGLE_HEALTH_SCOPES.activityAndFitness,
  "heart-rate": GOOGLE_HEALTH_SCOPES.healthMetrics,
  "daily-resting-heart-rate": GOOGLE_HEALTH_SCOPES.healthMetrics,
  "daily-heart-rate-variability": GOOGLE_HEALTH_SCOPES.healthMetrics,
  "daily-vo2-max": GOOGLE_HEALTH_SCOPES.activityAndFitness,
  sleep: GOOGLE_HEALTH_SCOPES.sleep,
};

export interface MockFetchOptions {
  /** Current time in epoch milliseconds. Data after "now" doesn't exist yet. */
  now?: () => number;
  /** Token lifetime in seconds. Default 3600, like Google. */
  accessTokenLifetimeSeconds?: number;
}

/** Creates a `fetch` implementation that serves the mock Google backend. */
export function createMockFetch(options: MockFetchOptions = {}): typeof fetch {
  const now = options.now ?? Date.now;
  const lifetime = options.accessTokenLifetimeSeconds ?? 3600;
  const revoked = new Set<string>();

  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const endpoint = `${url.origin}${url.pathname}`;

    if (endpoint === GOOGLE_TOKEN_ENDPOINT && request.method === "POST") {
      const form = new URLSearchParams(await request.text());
      const grantType = form.get("grant_type");
      let scopes: string | null = null;
      if (grantType === "authorization_code") {
        scopes = decodeScopes(form.get("code"), MOCK_AUTHORIZATION_CODE_PREFIX);
      } else if (grantType === "refresh_token") {
        const token = form.get("refresh_token") ?? "";
        scopes = revoked.has(token) ? null : decodeScopes(token, REFRESH_PREFIX);
      }
      if (scopes === null)
        return json(400, { error: "invalid_grant", error_description: "Bad Request" });
      const encoded = Buffer.from(scopes).toString("base64url");
      return json(200, {
        access_token: `${ACCESS_PREFIX}${encoded}.${now()}`,
        expires_in: lifetime,
        scope: scopes,
        token_type: "Bearer",
        ...(grantType === "authorization_code"
          ? { refresh_token: `${REFRESH_PREFIX}${encoded}` }
          : {}),
      });
    }

    if (endpoint === GOOGLE_REVOCATION_ENDPOINT && request.method === "POST") {
      const token = new URLSearchParams(await request.text()).get("token") ?? "";
      revoked.add(token);
      return new Response(null, { status: 200 });
    }

    if (!request.url.startsWith(GOOGLE_HEALTH_API_BASE_URL)) {
      return json(404, { error: { code: 404, message: "Not found", status: "NOT_FOUND" } });
    }

    const authorization = request.headers.get("authorization") ?? "";
    const scopes = decodeScopes(
      authorization.replace(/^Bearer /, "").replace(/\.\d+$/, ""),
      ACCESS_PREFIX,
    );
    if (scopes === null) {
      return json(401, {
        error: {
          code: 401,
          message: "Request had invalid authentication credentials.",
          status: "UNAUTHENTICATED",
        },
      });
    }

    const path = url.pathname.slice(new URL(GOOGLE_HEALTH_API_BASE_URL).pathname.length);
    if (path === "/users/me/identity") {
      return json(200, { name: "users/me/identity", healthUserId: MOCK_HEALTH_USER_ID });
    }

    const match = /^\/users\/me\/dataTypes\/([a-z0-9-]+)\/dataPoints(?::(\w+))?$/.exec(path);
    if (!match)
      return json(404, { error: { code: 404, message: "Not found", status: "NOT_FOUND" } });
    const dataType = match[1] as string;
    const method = match[2] ?? "list";
    const requiredScope = DATA_TYPE_SCOPES[dataType];
    if (!requiredScope) {
      return json(400, {
        error: {
          code: 400,
          message: `Mock mode doesn't simulate "${dataType}".`,
          status: "INVALID_ARGUMENT",
        },
      });
    }
    if (!scopes.split(" ").includes(requiredScope)) {
      return json(403, {
        error: {
          code: 403,
          message: "Request had insufficient authentication scopes.",
          status: "PERMISSION_DENIED",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
            },
          ],
        },
      });
    }

    const generator = new MockData(now());
    if (method === "dailyRollUp" && request.method === "POST") {
      return json(
        200,
        generator.dailyRollUp(dataType, (await request.json()) as GoogleDailyRollUpRequest),
      );
    }
    if (method === "rollUp" && request.method === "POST") {
      return json(200, generator.rollUp(dataType, (await request.json()) as GoogleRollUpRequest));
    }
    if ((method === "reconcile" || method === "list") && request.method === "GET") {
      const points = generator.dataPoints(dataType, url.searchParams.get("filter") ?? "");
      const pageSize = Number(url.searchParams.get("pageSize") ?? 1440);
      const offset = Number(url.searchParams.get("pageToken") ?? 0);
      const page = points.slice(offset, offset + pageSize);
      const next = offset + pageSize < points.length ? String(offset + pageSize) : undefined;
      // Like the real API, results are ordered by start time, newest first.
      return json(200, { dataPoints: page, ...(next ? { nextPageToken: next } : {}) });
    }
    return json(400, {
      error: { code: 400, message: "Unsupported mock request.", status: "INVALID_ARGUMENT" },
    });
  };
}

function decodeScopes(value: string | null, prefix: string): string | null {
  if (!value?.startsWith(prefix)) return null;
  try {
    return Buffer.from(value.slice(prefix.length), "base64url").toString("utf8");
  } catch {
    return null;
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Share of a day's activity in each hour (sums to 1): quiet nights, a morning and an evening peak. */
const HOURLY_ACTIVITY = (() => {
  const raw = [0, 0, 0, 0, 0, 0, 1, 4, 7, 6, 5, 5, 7, 6, 5, 5, 6, 9, 8, 6, 4, 3, 1, 0];
  const total = raw.reduce((sum, value) => sum + value, 0);
  return raw.map((value) => value / total);
})();

interface MockDay {
  steps: number;
  activeKcal: number;
  restingBpm: number;
  hrvMs: number;
  deepHrvMs: number;
  azm: { fatBurn: number; cardio: number; peak: number };
  sleep: {
    start: number;
    end: number;
    stages: Array<{ type: "AWAKE" | "LIGHT" | "DEEP" | "REM"; start: number; end: number }>;
  };
  exercise: {
    type: string;
    name: string;
    start: number;
    end: number;
    kcal: number;
    steps: number;
    distanceMm: number;
    avgBpm: number;
  } | null;
}

class MockData {
  readonly #now: number;
  readonly #today: string;

  constructor(now: number) {
    this.#now = now;
    this.#today = new Date(now).toISOString().slice(0, 10);
  }

  dailyRollUp(dataType: string, request: GoogleDailyRollUpRequest) {
    const start = civilDate(request.range.start);
    const end = civilDate(request.range.end);
    const rollupDataPoints = [];
    for (let date = start; date < end && date <= this.#today; date = addDays(date, 1)) {
      const day = this.#day(date);
      const fraction = this.#elapsedFraction(date);
      const values = dailyValues(dataType, day, fraction);
      if (!values) continue;
      rollupDataPoints.push({
        civilStartTime: { date: civilToGoogleDate(date) },
        civilEndTime: { date: civilToGoogleDate(addDays(date, 1)) },
        ...values,
      });
    }
    return { rollupDataPoints };
  }

  rollUp(dataType: string, request: GoogleRollUpRequest) {
    const start = Date.parse(request.range.startTime ?? "");
    const end = Math.min(Date.parse(request.range.endTime ?? ""), this.#now);
    const windowMs = (durationToSeconds(request.windowSize) ?? 3600) * 1000;
    const rollupDataPoints = [];
    for (let windowStart = start; windowStart < end; windowStart += windowMs) {
      const windowEnd = Math.min(windowStart + windowMs, end);
      const values = this.#windowValues(dataType, windowStart, windowEnd);
      if (!values) continue;
      rollupDataPoints.push({
        startTime: new Date(windowStart).toISOString(),
        endTime: new Date(windowEnd).toISOString(),
        ...values,
      });
    }
    return { rollupDataPoints };
  }

  dataPoints(dataType: string, filter: string): GoogleDataPoint[] {
    const lower = /(?:>=)\s*"([\d-]+)/.exec(filter)?.[1];
    const upper = /<\s*"([\d-]+)/.exec(filter)?.[1];
    if (!lower || !upper) return [];
    const points: GoogleDataPoint[] = [];
    for (
      let date = lower.slice(0, 10);
      date < upper.slice(0, 10) && date <= this.#today;
      date = addDays(date, 1)
    ) {
      const day = this.#day(date);
      const point = this.#dataPoint(dataType, date, day);
      if (point) points.push(point);
    }
    return points.reverse();
  }

  #dataPoint(dataType: string, date: string, day: MockDay): GoogleDataPoint | null {
    const name = `users/${MOCK_HEALTH_USER_ID}/dataTypes/${dataType}/dataPoints/mock-${date}`;
    const dataSource = {
      recordingMethod: "PASSIVELY_MEASURED",
      platform: "FITBIT",
      device: { displayName: "Mock tracker", formFactor: "FITNESS_BAND" },
    };
    switch (dataType) {
      case "daily-resting-heart-rate":
        if (date === this.#today && this.#now < day.sleep.end) return null;
        return {
          dataSource,
          dailyRestingHeartRate: {
            date: civilToGoogleDate(date),
            beatsPerMinute: String(day.restingBpm),
            dailyRestingHeartRateMetadata: { calculationMethod: "WITH_SLEEP" },
          },
        };
      case "daily-heart-rate-variability":
        if (day.sleep.end > this.#now) return null;
        return {
          dataSource,
          dailyHeartRateVariability: {
            date: civilToGoogleDate(date),
            averageHeartRateVariabilityMilliseconds: day.hrvMs,
            deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds: day.deepHrvMs,
          },
        };
      case "daily-vo2-max": {
        if (day.sleep.end > this.#now) return null;
        // Derived from resting heart rate (Uth et al., 2004), so the mock stays deterministic.
        const value = Math.round((15.3 * 190 * 10) / day.restingBpm) / 10;
        return {
          dataSource,
          dailyVo2Max: {
            date: civilToGoogleDate(date),
            vo2Max: value,
            cardioFitnessLevel: value >= 50 ? "EXCELLENT" : value >= 46 ? "VERY_GOOD" : "GOOD",
            estimated: false,
          },
        };
      }
      case "sleep":
        if (day.sleep.end > this.#now) return null;
        return { dataPointName: name, dataSource, sleep: mockSleep(day) };
      case "exercise": {
        const exercise = day.exercise;
        if (!exercise || exercise.end > this.#now) return null;
        return {
          dataPointName: name,
          dataSource,
          exercise: {
            interval: interval(exercise.start, exercise.end),
            exerciseType: exercise.type,
            displayName: exercise.name,
            activeDuration: `${(exercise.end - exercise.start) / 1000}s`,
            metricsSummary: {
              caloriesKcal: exercise.kcal,
              distanceMillimeters: exercise.distanceMm,
              steps: String(exercise.steps),
              averageHeartRateBeatsPerMinute: String(exercise.avgBpm),
              activeZoneMinutes: String(Math.round((exercise.end - exercise.start) / 60_000 / 2)),
            },
          },
        };
      }
      default:
        return null;
    }
  }

  #windowValues(dataType: string, start: number, end: number): GoogleRollupValues | null {
    const day = this.#day(new Date(start).toISOString().slice(0, 10));
    let share = 0;
    let stepShare = 0;
    let activity = 0;
    for (let minute = start; minute < end; minute += 60_000) {
      const time = new Date(minute);
      const hour = time.getUTCHours();
      const hourShare = HOURLY_ACTIVITY[hour] ?? 0;
      share += hourShare / 60;
      activity = Math.max(activity, hourShare);
      // People walk in bursts, not evenly: each hour's steps fall in a few minutes at about 110
      // steps a minute. Hourly totals stay the same.
      const walking = Math.min(60, Math.max(1, Math.ceil((day.steps * hourShare) / 112)));
      const offset = (hour * 17) % (61 - walking);
      const minuteOfHour = time.getUTCMinutes();
      if (minuteOfHour >= offset && minuteOfHour < offset + walking) {
        stepShare += hourShare / walking;
      }
    }
    switch (dataType) {
      case "steps":
        return { steps: { countSum: String(Math.round(day.steps * stepShare)) } };
      case "distance":
        return { distance: { millimetersSum: String(Math.round(day.steps * share * 762)) } };
      case "active-energy-burned":
        return { activeEnergyBurned: { kcalSum: round(day.activeKcal * share, 1) } };
      case "heart-rate": {
        const random = rng(`${dataType}:${start}`);
        const average = day.restingBpm + 6 + activity * 260 + random() * 4;
        return {
          heartRate: {
            beatsPerMinuteAvg: round(average, 1),
            beatsPerMinuteMin: Math.round(average - 6 - random() * 4),
            beatsPerMinuteMax: Math.round(average + 8 + activity * 300 * random()),
          },
        };
      }
      default:
        return null;
    }
  }

  /** Fraction of a date that has elapsed: 1 for past days, partial for today. */
  #elapsedFraction(date: string): number {
    if (date < this.#today) return 1;
    const midnight = Date.parse(`${date}T00:00:00Z`);
    let share = 0;
    for (let hour = 0; hour < 24; hour++) {
      const hourStart = midnight + hour * 3_600_000;
      if (hourStart >= this.#now) break;
      share += (HOURLY_ACTIVITY[hour] ?? 0) * Math.min(1, (this.#now - hourStart) / 3_600_000);
    }
    return share;
  }

  #day(date: string): MockDay {
    const random = rng(date);
    const midnight = Date.parse(`${date}T00:00:00Z`);
    const steps = Math.round(5200 + random() * 7300);
    const wake = midnight + (6.4 + random() * 1.2) * 3_600_000;
    const sleepStart = wake - (6.6 + random() * 1.8) * 3_600_000;
    const hasExercise = random() < 0.55;
    const running = random() < 0.4;
    const exerciseStart = midnight + (17.25 + random()) * 3_600_000;
    const exerciseMinutes = Math.round(24 + random() * 30);
    return {
      steps,
      activeKcal: round(steps * 0.045 + random() * 120, 1),
      restingBpm: Math.round(55 + random() * 8),
      hrvMs: round(32 + random() * 26, 1),
      deepHrvMs: round(38 + random() * 30, 1),
      // About one day in five earns no Active Zone Minutes.
      azm:
        random() < 0.2
          ? { fatBurn: 0, cardio: 0, peak: 0 }
          : {
              fatBurn: Math.round(8 + random() * 25),
              cardio: Math.round(random() * 14),
              peak: Math.round(random() * 4),
            },
      sleep: { start: sleepStart, end: wake, stages: sleepStages(sleepStart, wake, random) },
      exercise: hasExercise
        ? {
            type: running ? "RUNNING" : "WALKING",
            name: running ? "Run" : "Walk",
            start: exerciseStart,
            end: exerciseStart + exerciseMinutes * 60_000,
            kcal: round(exerciseMinutes * (running ? 10.5 : 4.8), 1),
            steps: Math.round(exerciseMinutes * (running ? 160 : 105)),
            distanceMm: Math.round(exerciseMinutes * (running ? 170_000 : 85_000)),
            avgBpm: running ? Math.round(142 + random() * 14) : Math.round(98 + random() * 12),
          }
        : null,
    };
  }
}

function dailyValues(dataType: string, day: MockDay, fraction: number): GoogleRollupValues | null {
  if (fraction <= 0) return null;
  switch (dataType) {
    case "steps":
      return { steps: { countSum: String(Math.round(day.steps * fraction)) } };
    case "distance":
      return { distance: { millimetersSum: String(Math.round(day.steps * fraction * 762)) } };
    case "active-energy-burned":
      return { activeEnergyBurned: { kcalSum: round(day.activeKcal * fraction, 1) } };
    case "total-calories":
      return {
        totalCalories: {
          kcalSum: round(1640 * Math.max(fraction, 0.05) + day.activeKcal * fraction, 1),
        },
      };
    case "active-zone-minutes":
      // Like the real API, days without any Active Zone Minutes have no rollup entry.
      if (day.azm.fatBurn + day.azm.cardio + day.azm.peak === 0) return null;
      return {
        activeZoneMinutes: {
          sumInFatBurnHeartZone: String(Math.round(day.azm.fatBurn * fraction)),
          sumInCardioHeartZone: String(Math.round(day.azm.cardio * fraction)),
          sumInPeakHeartZone: String(Math.round(day.azm.peak * fraction)),
        },
      };
    case "heart-rate":
      return {
        heartRate: {
          beatsPerMinuteAvg: round(day.restingBpm + 14.5, 1),
          beatsPerMinuteMin: day.restingBpm - 6,
          beatsPerMinuteMax: Math.round(day.restingBpm + 70 + day.azm.peak * 8),
        },
      };
    default:
      return null;
  }
}

function sleepStages(start: number, end: number, random: () => number): MockDay["sleep"]["stages"] {
  const stages: MockDay["sleep"]["stages"] = [];
  let cursor = start;
  const push = (type: MockDay["sleep"]["stages"][number]["type"], minutes: number) => {
    const stageEnd = Math.min(end, cursor + Math.round(minutes) * 60_000);
    if (stageEnd > cursor) stages.push({ type, start: cursor, end: stageEnd });
    cursor = stageEnd;
  };
  push("AWAKE", 6 + random() * 10);
  // Sleep cycles of roughly 90 minutes: deep sleep early in the night, more REM toward morning.
  for (let cycle = 0; cursor < end; cycle++) {
    const late = Math.min(cycle / 4, 1);
    push("LIGHT", 28 + random() * 18);
    push("DEEP", (1 - late) * (22 + random() * 20) + 4);
    push("LIGHT", 12 + random() * 10);
    push("REM", 10 + late * (18 + random() * 14));
    if (random() < 0.35) push("AWAKE", 2 + random() * 6);
  }
  return stages;
}

function mockSleep(day: MockDay) {
  const minutes = { AWAKE: 0, LIGHT: 0, DEEP: 0, REM: 0 };
  const counts = { AWAKE: 0, LIGHT: 0, DEEP: 0, REM: 0 };
  for (const stage of day.sleep.stages) {
    minutes[stage.type] += Math.round((stage.end - stage.start) / 60_000);
    counts[stage.type] += 1;
  }
  const asleep = minutes.LIGHT + minutes.DEEP + minutes.REM;
  const stages: GoogleSleepStage[] = day.sleep.stages.map((stage) => ({
    type: stage.type,
    startTime: new Date(stage.start).toISOString(),
    endTime: new Date(stage.end).toISOString(),
    startUtcOffset: "0s",
    endUtcOffset: "0s",
  }));
  return {
    interval: interval(day.sleep.start, day.sleep.end),
    type: "STAGES" as const,
    stages,
    metadata: { mainSleep: true, processed: true, nap: false, stagesStatus: "SUCCEEDED" },
    summary: {
      minutesInSleepPeriod: String(asleep + minutes.AWAKE),
      minutesAsleep: String(asleep),
      minutesAwake: String(minutes.AWAKE),
      minutesToFallAsleep: String(
        Math.round(((day.sleep.stages[0]?.end ?? day.sleep.start) - day.sleep.start) / 60_000),
      ),
      minutesAfterWakeUp: "0",
      stagesSummary: (["AWAKE", "LIGHT", "DEEP", "REM"] as const).map((type) => ({
        type,
        minutes: String(minutes[type]),
        count: String(counts[type]),
      })),
    },
  };
}

function interval(start: number, end: number) {
  return {
    startTime: new Date(start).toISOString(),
    endTime: new Date(end).toISOString(),
    startUtcOffset: "0s",
    endUtcOffset: "0s",
    civilStartTime: civilDateTime(start),
    civilEndTime: civilDateTime(end),
  };
}

function civilDateTime(ms: number): GoogleCivilDateTime {
  const date = new Date(ms);
  return {
    date: { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() },
    time: {
      hours: date.getUTCHours(),
      minutes: date.getUTCMinutes(),
      seconds: date.getUTCSeconds(),
    },
  };
}

function civilDate(value: GoogleCivilDateTime): string {
  const date = value.date ?? {};
  return `${String(date.year ?? 1970).padStart(4, "0")}-${String(date.month ?? 1).padStart(2, "0")}-${String(date.day ?? 1).padStart(2, "0")}`;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Deterministic pseudo-random numbers (mulberry32) seeded from a string. */
function rng(seed: string): () => number {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index++) {
    state = Math.imul(state ^ seed.charCodeAt(index), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
