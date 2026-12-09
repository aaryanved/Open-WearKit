import type { CivilDate } from "./dates.js";
import type { MetricName } from "./metrics.js";

/**
 * The result for one metric. `value` is `null` unless `status` is `"available"`, so
 * `summary.steps.value ?? 0` works without narrowing, while `status` explains a missing value:
 *
 * - `"available"`: the provider returned data.
 * - `"no_data"`: the user granted access, but there is no data for this period (the device wasn't
 *   worn, hasn't synced yet, or doesn't measure this metric).
 * - `"not_authorized"`: the user did not grant the permission for this metric.
 */
export type MetricResult<T> =
  | { status: "available"; value: T }
  | { status: "no_data"; value: null }
  | { status: "not_authorized"; value: null };

export interface ActiveZoneMinutes {
  total: number;
  fatBurn: number;
  cardio: number;
  peak: number;
}

export interface HeartRateSummary {
  averageBpm: number;
  minBpm: number;
  maxBpm: number;
}

/** Google's cardio fitness level for a VO2 max value. */
export type CardioFitnessLevel = "poor" | "fair" | "average" | "good" | "very_good" | "excellent";

export interface Vo2Max {
  /** VO2 max in ml of oxygen per kg of body weight per minute. */
  mlPerKgPerMin: number;
  /** Google's fitness level for this value, when provided. */
  fitnessLevel: CardioFitnessLevel | null;
  /** `true` when Google's confidence has dropped enough that it marks the value as an estimate. */
  estimated: boolean;
}

export interface HeartRateVariability {
  /** Average RMSSD during sleep, in milliseconds. */
  averageMs: number;
  /** RMSSD during deep sleep, in milliseconds, when the provider reports it. */
  deepSleepMs: number | null;
}

export type SleepStageName = "awake" | "light" | "deep" | "rem" | "asleep" | "restless";

export interface SleepStageSegment {
  stage: SleepStageName;
  /** RFC 3339 timestamp. */
  start: string;
  /** RFC 3339 timestamp. */
  end: string;
}

export interface SleepSession {
  /** Google's resource name for the session, when provided. */
  id: string | null;
  /** The local date the session ended on. WearKit attributes sleep to the day you wake up. */
  date: CivilDate;
  /** RFC 3339 timestamp. */
  start: string;
  /** RFC 3339 timestamp. */
  end: string;
  /** `"stages"` sessions have light/deep/REM stages; `"classic"` sessions only asleep/restless/awake. */
  type: "stages" | "classic" | "unknown";
  /** The provider's pick of the day's primary sleep. */
  isMainSleep: boolean;
  isNap: boolean;
  /** `false` while Google is still computing stages for a recent session. */
  isProcessed: boolean;
  minutesAsleep: number | null;
  minutesAwake: number | null;
  /** Time from going to bed to getting up (Google's `minutesInSleepPeriod`). */
  minutesInBed: number | null;
  minutesToFallAsleep: number | null;
  /** Minutes per stage. Stages that weren't recorded are absent. */
  stageMinutes: Partial<Record<SleepStageName, number>>;
  /** Contiguous, non-overlapping stage segments covering the session. */
  stages: SleepStageSegment[];
}

export interface ExerciseSession {
  /** Google's resource name for the session, when provided. */
  id: string | null;
  /** The local date the session started on. */
  date: CivilDate;
  /** Google's exercise type, such as `"RUNNING"` or `"WALKING"`. */
  type: string;
  /** Human-readable name, such as "Run". */
  name: string;
  /** RFC 3339 timestamp. */
  start: string;
  /** RFC 3339 timestamp. */
  end: string;
  durationSeconds: number;
  /** Duration excluding pauses, when reported. */
  activeDurationSeconds: number | null;
  caloriesKcal: number | null;
  distanceMeters: number | null;
  steps: number | null;
  averageHeartRateBpm: number | null;
  activeZoneMinutes: number | null;
}

/** One day of normalized data. Dates are the user's local calendar dates. */
export interface DailySummary {
  date: CivilDate;
  steps: MetricResult<number>;
  distanceMeters: MetricResult<number>;
  activeCaloriesKcal: MetricResult<number>;
  totalCaloriesKcal: MetricResult<number>;
  activeZoneMinutes: MetricResult<ActiveZoneMinutes>;
  heartRate: MetricResult<HeartRateSummary>;
  restingHeartRateBpm: MetricResult<number>;
  heartRateVariability: MetricResult<HeartRateVariability>;
  /** The main sleep session that ended on this date. */
  sleep: MetricResult<SleepSession>;
  /** Exercise sessions that started on this date; an empty array means none were recorded. */
  exercises: MetricResult<ExerciseSession[]>;
  /** Google's daily cardio fitness (VO2 max) estimate. */
  vo2Max: MetricResult<Vo2Max>;
}

/** A value aggregated over one time window. */
export interface TimeSeriesPoint {
  /** RFC 3339 timestamp, inclusive. */
  start: string;
  /** RFC 3339 timestamp, exclusive. */
  end: string;
  value: number;
}

export interface HeartRateSeriesPoint extends HeartRateSummary {
  /** RFC 3339 timestamp, inclusive. */
  start: string;
  /** RFC 3339 timestamp, exclusive. */
  end: string;
}

/** A user's connection, without any tokens. Safe to return to a browser. */
export interface Connection {
  /** Your application's identifier for the user. */
  userId: string;
  provider: "google";
  /** The user's Google Health user ID. Use it to match webhook notifications to users. */
  healthUserId: string;
  /** Scopes the user granted. */
  scopes: string[];
  /** Metrics the granted scopes allow reading. */
  metrics: MetricName[];
  /** RFC 3339 timestamp of the first successful connection. */
  connectedAt: string;
  /**
   * When the refresh token expires, if Google reported it. Google reports this for apps in
   * "Testing" mode, whose refresh tokens expire after 7 days. `null` means no known expiry.
   */
  refreshTokenExpiresAt: string | null;
}
