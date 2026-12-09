import {
  addDays,
  assertCivilDate,
  assertDateRange,
  chunkDateRange,
  civilDateOf,
  eachDate,
  startOfDay,
  type CivilDate,
} from "./dates.js";
import { WearKitError } from "./errors.js";
import { computeInsights, type Insights } from "./insights/index.js";
import type { DataSourceFamily, GoogleHealthClient } from "./google/client.js";
import { dataSourceFamilyName } from "./google/client.js";
import {
  activeCaloriesFromRollup,
  activeZoneMinutesFromRollup,
  civilDateTimeToDate,
  civilToGoogleDate,
  distanceMetersFromRollup,
  exerciseSession,
  heartRateFromRollup,
  heartRateVariability,
  pickMainSleep,
  restingHeartRate,
  sleepSession,
  stepsFromRollup,
  totalCaloriesFromRollup,
  vo2Max,
} from "./google/normalize.js";
import type { GoogleDataPoint, GoogleRollupValues } from "./google/types.js";
import { ALL_METRICS, METRICS, type MetricName } from "./metrics.js";
import type {
  ActiveZoneMinutes,
  Connection,
  DailySummary,
  ExerciseSession,
  HeartRateSeriesPoint,
  HeartRateSummary,
  MetricResult,
  SleepSession,
  TimeSeriesPoint,
  Vo2Max,
} from "./types.js";

/** The longest date range one call accepts. Keeps a single call well inside Google's rate limits. */
export const MAX_RANGE_DAYS = 90;

/** Google caps daily rollups of these data types at 14 days per request. */
const FOURTEEN_DAY_ROLLUPS = new Set(["heart-rate", "total-calories"]);

type DailyRollupMetric = Extract<
  MetricName,
  "steps" | "distance" | "activeCalories" | "totalCalories" | "activeZoneMinutes" | "heartRate"
>;

/** Metrics that can be read as a time series of aggregated windows. */
export type SeriesMetric = Extract<MetricName, "steps" | "distance" | "activeCalories">;

const SERIES_EXTRACTORS: Record<SeriesMetric, (values: GoogleRollupValues) => number | null> = {
  steps: stepsFromRollup,
  distance: distanceMetersFromRollup,
  activeCalories: activeCaloriesFromRollup,
};

export interface DailySummaryOptions {
  /** Restrict the summary to these metrics. Others are reported as `not_authorized`. Defaults to all granted metrics. */
  metrics?: readonly MetricName[];
}

export interface InsightsOptions extends DailySummaryOptions {
  /** The day the insights are for. Defaults to today in the configured time zone. */
  date?: string;
  /** Age in years. Enables step targets and an age-based maximum heart rate. */
  age?: number;
  /** Maximum heart rate, if known. Otherwise estimated from age or the highest seen. */
  maxHeartRate?: number;
  /** Sleep need in minutes, if known. Otherwise estimated from free nights. */
  sleepNeedMinutes?: number;
  /** IANA time zone for "today", day boundaries, and clock times. Defaults to the configured one. */
  timeZone?: string;
}

/** Days of history `getInsights` reads for baselines. */
export const INSIGHT_HISTORY_DAYS = 60;

/** Days of hourly heart rate `getInsights` reads, for the daily rhythm and recent maximums. */
const HEART_RATE_HISTORY_DAYS = 7;

/** Daily heart rate summaries from windowed heart rate, by local date. */
function dailyHeartRate(
  points: readonly HeartRateSeriesPoint[],
  timeZone: string | undefined,
): Map<CivilDate, MetricResult<HeartRateSummary>> {
  const days = new Map<CivilDate, { sum: number; count: number; min: number; max: number }>();
  for (const point of points) {
    const date = civilDateOf(new Date(point.start), timeZone);
    const day = days.get(date) ?? { sum: 0, count: 0, min: Infinity, max: -Infinity };
    day.sum += point.averageBpm;
    day.count++;
    day.min = Math.min(day.min, point.minBpm);
    day.max = Math.max(day.max, point.maxBpm);
    days.set(date, day);
  }
  const result = new Map<CivilDate, MetricResult<HeartRateSummary>>();
  for (const [date, day] of days) {
    result.set(date, {
      status: "available",
      value: { averageBpm: day.sum / day.count, minBpm: day.min, maxBpm: day.max },
    });
  }
  return result;
}

/** The metrics insights use. `getInsights` reads only these. */
const INSIGHT_METRICS: readonly MetricName[] = [
  "steps",
  "heartRate",
  "restingHeartRate",
  "heartRateVariability",
  "sleep",
  "exercise",
  "vo2Max",
];

export interface DateRange {
  /** First date, `YYYY-MM-DD`, inclusive. */
  start: string;
  /** Last date, `YYYY-MM-DD`, inclusive. */
  end: string;
}

export interface TimeSeriesOptions {
  /** Start instant (inclusive), as a Date or an RFC 3339 string. */
  start: Date | string;
  /** End instant (exclusive), as a Date or an RFC 3339 string. */
  end: Date | string;
  /** Window size in minutes. Default 60. */
  intervalMinutes?: number;
}

interface WearKitUserInit {
  userId: string;
  client: GoogleHealthClient;
  getConnection: () => Promise<Connection | null>;
  /** Like getConnection, but throws NOT_CONNECTED or REAUTHORIZATION_REQUIRED instead of returning null. */
  requireConnection: () => Promise<Connection>;
  now: () => number;
  disconnect: () => Promise<{ revoked: boolean }>;
  dataSourceFamily: DataSourceFamily | undefined;
  timeZone: string | undefined;
}

/**
 * Reads normalized health data for one connected user. Get one from `wearkit.user(userId)`.
 *
 * Every method throws `NOT_CONNECTED` if the user hasn't connected, and `REAUTHORIZATION_REQUIRED`
 * if the connection was revoked or expired.
 */
export class WearKitUser {
  readonly userId: string;
  /**
   * The underlying Google Health API client, for data types WearKit doesn't normalize yet. Requests
   * through it are authenticated as this user and get the same retries and error mapping.
   */
  readonly raw: GoogleHealthClient;

  readonly #init: WearKitUserInit;

  constructor(init: WearKitUserInit) {
    this.#init = init;
    this.userId = init.userId;
    this.raw = init.client;
  }

  /** The user's connection, or `null` if they haven't connected. */
  getConnection(): Promise<Connection | null> {
    return this.#init.getConnection();
  }

  /** Revokes access at Google and deletes the stored tokens. */
  disconnect(): Promise<{ revoked: boolean }> {
    return this.#init.disconnect();
  }

  /**
   * A summary of one day. Defaults to today in the configured time zone. Data for today is partial
   * and grows as the user's device syncs.
   */
  async getDailySummary(date?: string, options: DailySummaryOptions = {}): Promise<DailySummary> {
    const day =
      date === undefined
        ? civilDateOf(new Date(this.#init.now()), this.#init.timeZone)
        : assertCivilDate(date);
    const [summary] = await this.getDailySummaries({ start: day, end: day }, options);
    return summary as DailySummary;
  }

  /** One summary per date from `start` to `end` (inclusive), oldest first. At most 90 days. */
  async getDailySummaries(
    range: DateRange,
    options: DailySummaryOptions = {},
  ): Promise<DailySummary[]> {
    const { start, end } = assertDateRange(range.start, range.end, MAX_RANGE_DAYS);
    const granted = await this.#grantedMetrics(options.metrics);
    const dates = eachDate(start, end);
    const allowed = (metric: MetricName) => granted.has(metric);

    const [
      steps,
      distance,
      activeCalories,
      totalCalories,
      activeZoneMinutes,
      heartRate,
      resting,
      hrv,
      sleep,
      exercises,
      vo2,
    ] = await Promise.all([
      this.#dailyRollup("steps", allowed, start, end, stepsFromRollup),
      this.#dailyRollup("distance", allowed, start, end, distanceMetersFromRollup),
      this.#dailyRollup("activeCalories", allowed, start, end, activeCaloriesFromRollup),
      this.#dailyRollup("totalCalories", allowed, start, end, totalCaloriesFromRollup),
      this.#dailyRollup("activeZoneMinutes", allowed, start, end, activeZoneMinutesFromRollup),
      this.#dailyRollup("heartRate", allowed, start, end, heartRateFromRollup),
      this.#guard(allowed("restingHeartRate"), () => this.#restingHeartRate(start, end)),
      this.#guard(allowed("heartRateVariability"), () => this.#heartRateVariability(start, end)),
      this.#guard(allowed("sleep"), () => this.getSleep({ start, end })),
      this.#guard(allowed("exercise"), () => this.getExercises({ start, end })),
      this.#guard(allowed("vo2Max"), () => this.#vo2Max(start, end)),
    ]);

    return dates.map((date) => ({
      date,
      steps: fromMap(steps, date),
      distanceMeters: fromMap(distance, date),
      activeCaloriesKcal: fromMap(activeCalories, date),
      totalCaloriesKcal: fromMap(totalCalories, date),
      activeZoneMinutes: activeZoneMinutesFor(activeZoneMinutes, steps, date),
      heartRate: fromMap(heartRate, date),
      restingHeartRateBpm: fromMap(resting, date),
      heartRateVariability: fromMap(hrv, date),
      sleep: sleepForDate(sleep, date),
      exercises:
        exercises === NOT_AUTHORIZED
          ? notAuthorized()
          : available(exercises.filter((session) => session.date === date)),
      vo2Max: fromMap(vo2, date),
    }));
  }

  /**
   * Sleep sessions that ended between `start` and `end` (inclusive, local dates), oldest first,
   * including naps. Use `isMainSleep` to find each night's primary session.
   */
  async getSleep(range: DateRange): Promise<SleepSession[]> {
    const { start, end } = assertDateRange(range.start, range.end, MAX_RANGE_DAYS);
    const points = await this.#reconcileAll(
      "sleep",
      `sleep.interval.civil_end_time >= "${start}" AND sleep.interval.civil_end_time < "${addDays(end, 1)}"`,
      25,
    );
    return points
      .flatMap((point) => sleepSession(point.sleep, pointName(point)) ?? [])
      .sort((a, b) => a.start.localeCompare(b.start));
  }

  /** Exercise sessions that started between `start` and `end` (inclusive, local dates), oldest first. */
  async getExercises(range: DateRange): Promise<ExerciseSession[]> {
    const { start, end } = assertDateRange(range.start, range.end, MAX_RANGE_DAYS);
    const points = await this.#reconcileAll(
      "exercise",
      `exercise.interval.civil_start_time >= "${start}" AND exercise.interval.civil_start_time < "${addDays(end, 1)}"`,
      25,
    );
    return points
      .flatMap((point) => exerciseSession(point.exercise, pointName(point)) ?? [])
      .sort((a, b) => a.start.localeCompare(b.start));
  }

  /**
   * Heart rate aggregated into windows (average, minimum, maximum). Windows without data are
   * omitted. The range can span at most 14 days, a Google Health API limit.
   */
  async getHeartRateSeries(options: TimeSeriesOptions): Promise<HeartRateSeriesPoint[]> {
    const response = await this.#rollUp("heart-rate", options, 14);
    return response.flatMap((point) => {
      const value = heartRateFromRollup(point);
      return value && point.startTime && point.endTime
        ? [{ start: point.startTime, end: point.endTime, ...value }]
        : [];
    });
  }

  /**
   * Steps, distance (meters), or active calories (kcal) aggregated into windows. Windows without
   * data are omitted. The range can span at most 90 days.
   */
  async getTimeSeries(
    metric: SeriesMetric,
    options: TimeSeriesOptions,
  ): Promise<TimeSeriesPoint[]> {
    const extract = SERIES_EXTRACTORS[metric] as
      ((values: GoogleRollupValues) => number | null) | undefined;
    if (!extract) {
      throw new WearKitError(
        "INVALID_ARGUMENT",
        `"${metric}" has no time series. Use one of: ${Object.keys(SERIES_EXTRACTORS).join(", ")}, or getHeartRateSeries().`,
      );
    }
    const dataType = METRICS[metric].dataTypes[0] as string;
    const response = await this.#rollUp(dataType, options, MAX_RANGE_DAYS);
    return response.flatMap((point) => {
      const value = extract(point);
      return value !== null && point.startTime && point.endTime
        ? [{ start: point.startTime, end: point.endTime, value }]
        : [];
    });
  }

  /**
   * Derived insights for a day: recovery, a resting heart rate alert, training load, cardio fitness,
   * sleep regularity, timing and debt, the daily heart rate rhythm, and walking cadence. Reads the
   * 60 days before the date for baselines, so it makes more requests than a summary; cache the
   * result. See {@link computeInsights} to compute them from data you already have.
   */
  async getInsights(options: InsightsOptions = {}): Promise<Insights> {
    const timeZone = options.timeZone ?? this.#init.timeZone;
    const date =
      options.date === undefined
        ? civilDateOf(new Date(this.#init.now()), timeZone)
        : assertCivilDate(options.date);
    const granted = await this.#grantedMetrics(options.metrics);
    const dayStart = startOfDay(date, timeZone);
    const dayEnd = startOfDay(addDays(date, 1), timeZone);
    const metrics = INSIGHT_METRICS.filter((metric) => options.metrics?.includes(metric) ?? true);
    const wantsHeartRate = metrics.includes("heartRate") && granted.has("heartRate");
    // Google's daily heart rate rollups take seconds per request, so daily heart rate comes from
    // the hourly series instead, which the daily rhythm needs anyway.
    const [history, sleep, heartRate, steps] = await Promise.all([
      this.getDailySummaries(
        { start: addDays(date, -(INSIGHT_HISTORY_DAYS - 1)), end: date },
        { metrics: metrics.filter((metric) => metric !== "heartRate") },
      ),
      granted.has("sleep") ? this.getSleep({ start: addDays(date, -13), end: date }) : undefined,
      wantsHeartRate
        ? this.getHeartRateSeries({
            start: new Date(startOfDay(addDays(date, -(HEART_RATE_HISTORY_DAYS - 1)), timeZone)),
            end: new Date(dayEnd),
            intervalMinutes: 60,
          })
        : undefined,
      granted.has("steps")
        ? this.getTimeSeries("steps", {
            start: new Date(dayStart),
            end: new Date(dayEnd),
            intervalMinutes: 1,
          })
        : undefined,
    ]);
    const daily = heartRate ? dailyHeartRate(heartRate, timeZone) : null;
    const days = history.map((day) => ({
      ...day,
      heartRate: daily
        ? (daily.get(day.date) ?? { status: "no_data" as const, value: null })
        : day.heartRate,
    }));
    return computeInsights({
      days,
      date,
      sleep,
      heartRate,
      steps,
      timeZone,
      age: options.age,
      maxHeartRate: options.maxHeartRate,
      sleepNeedMinutes: options.sleepNeedMinutes,
    });
  }

  async #grantedMetrics(requested: readonly MetricName[] | undefined): Promise<Set<MetricName>> {
    const connection = await this.#init.requireConnection();
    const wanted = new Set(requested ?? ALL_METRICS);
    return new Set(connection.metrics.filter((metric) => wanted.has(metric)));
  }

  /** Runs `read` only when the metric is allowed; maps a scope rejection to "not authorized". */
  async #guard<T>(allowed: boolean, read: () => Promise<T>): Promise<T | typeof NOT_AUTHORIZED> {
    if (!allowed) return NOT_AUTHORIZED;
    try {
      return await read();
    } catch (error) {
      if (error instanceof WearKitError && error.code === "INSUFFICIENT_SCOPE")
        return NOT_AUTHORIZED;
      throw error;
    }
  }

  #dailyRollup<T>(
    metric: DailyRollupMetric,
    allowed: (metric: MetricName) => boolean,
    start: CivilDate,
    end: CivilDate,
    extract: (values: GoogleRollupValues) => T | null,
  ): Promise<Map<CivilDate, T> | typeof NOT_AUTHORIZED> {
    return this.#guard(allowed(metric), async () => {
      const dataType = METRICS[metric].dataTypes[0] as string;
      const chunks = chunkDateRange(
        start,
        end,
        FOURTEEN_DAY_ROLLUPS.has(dataType) ? 14 : MAX_RANGE_DAYS,
      );
      // Chunks are independent, and Google's heart rate rollups take seconds each, so request
      // them in parallel rather than one after another.
      const responses = await Promise.all(
        chunks.map((chunk) =>
          this.raw.dailyRollUp(dataType, {
            range: {
              start: { date: civilToGoogleDate(chunk.start) },
              end: { date: civilToGoogleDate(addDays(chunk.end, 1)) },
            },
            windowSizeDays: 1,
            ...this.#family(),
          }),
        ),
      );
      const values = new Map<CivilDate, T>();
      for (const response of responses) {
        for (const point of response.rollupDataPoints ?? []) {
          const date = civilDateTimeToDate(point.civilStartTime);
          const value = extract(point);
          if (date && value !== null) values.set(date, value);
        }
      }
      return values;
    });
  }

  async #restingHeartRate(start: CivilDate, end: CivilDate): Promise<Map<CivilDate, number>> {
    const points = await this.#reconcileAll(
      "daily-resting-heart-rate",
      `daily_resting_heart_rate.date >= "${start}" AND daily_resting_heart_rate.date < "${addDays(end, 1)}"`,
    );
    const values = new Map<CivilDate, number>();
    for (const point of points) {
      const value = restingHeartRate(point.dailyRestingHeartRate);
      if (value) values.set(value.date, value.bpm);
    }
    return values;
  }

  async #vo2Max(start: CivilDate, end: CivilDate): Promise<Map<CivilDate, Vo2Max>> {
    const points = await this.#reconcileAll(
      "daily-vo2-max",
      `daily_vo2_max.date >= "${start}" AND daily_vo2_max.date < "${addDays(end, 1)}"`,
    );
    const values = new Map<CivilDate, Vo2Max>();
    for (const point of points) {
      const value = vo2Max(point.dailyVo2Max);
      if (value) values.set(value.date, value.value);
    }
    return values;
  }

  async #heartRateVariability(start: CivilDate, end: CivilDate) {
    const points = await this.#reconcileAll(
      "daily-heart-rate-variability",
      `daily_heart_rate_variability.date >= "${start}" AND daily_heart_rate_variability.date < "${addDays(end, 1)}"`,
    );
    const values = new Map<
      CivilDate,
      NonNullable<ReturnType<typeof heartRateVariability>>["value"]
    >();
    for (const point of points) {
      const value = heartRateVariability(point.dailyHeartRateVariability);
      if (value) values.set(value.date, value.value);
    }
    return values;
  }

  async #reconcileAll(
    dataType: string,
    filter: string,
    pageSize?: number,
  ): Promise<GoogleDataPoint[]> {
    const all: GoogleDataPoint[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.raw.reconcileDataPoints(dataType, {
        filter,
        ...(pageSize ? { pageSize } : {}),
        ...(pageToken ? { pageToken } : {}),
        ...(this.#init.dataSourceFamily ? { dataSourceFamily: this.#init.dataSourceFamily } : {}),
      });
      all.push(...(page.dataPoints ?? []));
      pageToken = page.nextPageToken || undefined;
    } while (pageToken);
    return all;
  }

  async #rollUp(dataType: string, options: TimeSeriesOptions, maxDays: number) {
    const start = toInstant(options.start, "start");
    const end = toInstant(options.end, "end");
    if (end <= start) throw new WearKitError("INVALID_ARGUMENT", "end must be after start.");
    if (end.getTime() - start.getTime() > maxDays * 86_400_000) {
      throw new WearKitError(
        "INVALID_ARGUMENT",
        `The range can span at most ${maxDays} days for this metric.`,
      );
    }
    const intervalMinutes = options.intervalMinutes ?? 60;
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1) {
      throw new WearKitError(
        "INVALID_ARGUMENT",
        "intervalMinutes must be a positive whole number.",
      );
    }
    const response = await this.raw.rollUp(dataType, {
      range: { startTime: start.toISOString(), endTime: end.toISOString() },
      windowSize: `${intervalMinutes * 60}s`,
      pageSize: 10_000,
      ...this.#family(),
    });
    return response.rollupDataPoints ?? [];
  }

  #family(): { dataSourceFamily?: string } {
    return this.#init.dataSourceFamily
      ? { dataSourceFamily: dataSourceFamilyName(this.#init.dataSourceFamily) }
      : {};
  }
}

const NOT_AUTHORIZED = Symbol("not_authorized");

function available<T>(value: T): MetricResult<T> {
  return { status: "available", value };
}

function noData<T>(): MetricResult<T> {
  return { status: "no_data", value: null };
}

function notAuthorized<T>(): MetricResult<T> {
  return { status: "not_authorized", value: null };
}

function fromMap<T>(
  values: Map<CivilDate, T> | typeof NOT_AUTHORIZED,
  date: CivilDate,
): MetricResult<T> {
  if (values === NOT_AUTHORIZED) return notAuthorized();
  return values.has(date) ? available(values.get(date) as T) : noData();
}

/**
 * Google's daily rollup omits Active Zone Minutes for days on which none were earned (observed
 * against the live API on 2026-12-08), so a missing day is zero when the same day has step data,
 * which shows the device recorded activity. Without step data it stays "no data".
 */
function activeZoneMinutesFor(
  values: Map<CivilDate, ActiveZoneMinutes> | typeof NOT_AUTHORIZED,
  steps: Map<CivilDate, number> | typeof NOT_AUTHORIZED,
  date: CivilDate,
): MetricResult<ActiveZoneMinutes> {
  const result = fromMap(values, date);
  if (result.status === "no_data" && steps !== NOT_AUTHORIZED && steps.has(date)) {
    return available({ total: 0, fatBurn: 0, cardio: 0, peak: 0 });
  }
  return result;
}

function sleepForDate(
  sessions: SleepSession[] | typeof NOT_AUTHORIZED,
  date: CivilDate,
): MetricResult<SleepSession> {
  if (sessions === NOT_AUTHORIZED) return notAuthorized();
  const main = pickMainSleep(sessions.filter((session) => session.date === date));
  return main ? available(main) : noData();
}

function pointName(point: GoogleDataPoint): string | undefined {
  const name = point.name ?? point.dataPointName;
  return typeof name === "string" && name !== "" ? name : undefined;
}

function toInstant(value: Date | string, name: string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new WearKitError("INVALID_ARGUMENT", `${name} must be a Date or an RFC 3339 timestamp.`);
  }
  return date;
}
