import type { CivilDate } from "../dates.js";
import type { DailySummary } from "../types.js";
import {
  allNotAuthorized,
  available,
  calibrating,
  daysBefore,
  mean,
  median,
  noData,
  notAuthorized,
  relative,
  robustStandardDeviation,
  round,
  standardDeviation,
  valuesBetween,
  type InsightResult,
  type Relative,
} from "./stats.js";

/** Days of history that baselines use. */
export const BASELINE_DAYS = 60;
/** Days with data a baseline needs before it is trusted. */
export const MIN_BASELINE_DAYS = 14;

export interface Readiness {
  date: CivilDate;
  /**
   * `"low"` when two or more signals are off (HRV below normal, resting heart rate above normal,
   * short sleep). `"high"` when HRV is above normal and nothing is off. Otherwise `"normal"`.
   */
  state: "low" | "normal" | "high";
  /** 7-day average of nightly HRV against the 60-day normal range. */
  heartRateVariability: {
    state: Relative;
    sevenDayAverageMs: number;
    baselineMs: number;
    normalRangeMs: [number, number];
  } | null;
  /** The day's resting heart rate against its normal range. Higher than normal is a strain signal. */
  restingHeartRate: {
    state: Relative;
    bpm: number;
    baselineBpm: number;
    normalRangeBpm: [number, number];
  } | null;
  /** The night's sleep against the person's usual sleep. */
  sleep: {
    state: Relative;
    minutesAsleep: number;
    usualMinutes: number;
  } | null;
}

/**
 * Recovery, in the style of HRV-guided training (Plews et al. 2012; AIS HRV guidelines): the 7-day
 * average of ln(RMSSD) is compared with a 60-day baseline, and changes smaller than 0.5 standard
 * deviations are treated as normal day-to-day noise. Resting heart rate and sleep are compared with
 * their own robust (median-based) normal ranges.
 */
export function readiness(
  days: readonly DailySummary[],
  date: CivilDate,
): InsightResult<Readiness> {
  const hrvPick = (day: DailySummary) => day.heartRateVariability;
  const rhrPick = (day: DailySummary) => day.restingHeartRateBpm;
  if (allNotAuthorized(days, hrvPick) && allNotAuthorized(days, rhrPick)) return notAuthorized();

  const baselineStart = daysBefore(date, BASELINE_DAYS);
  const yesterday = daysBefore(date, 1);

  const hrvBaseline = valuesBetween(days, hrvPick, baselineStart, yesterday).map((value) =>
    Math.log(value.averageMs),
  );
  const hrvWeek = valuesBetween(days, hrvPick, daysBefore(date, 6), date).map((value) =>
    Math.log(value.averageMs),
  );
  const rhrBaseline = valuesBetween(days, rhrPick, baselineStart, yesterday);
  const rhrToday = valuesBetween(days, rhrPick, date, date)[0];

  const history = Math.max(hrvBaseline.length, rhrBaseline.length);
  if (history < MIN_BASELINE_DAYS) {
    if (history === 0 && hrvWeek.length === 0 && rhrToday === undefined) return noData();
    return calibrating(history, MIN_BASELINE_DAYS);
  }

  let hrv: Readiness["heartRateVariability"] = null;
  if (hrvBaseline.length >= MIN_BASELINE_DAYS && hrvWeek.length >= 3) {
    const center = mean(hrvBaseline);
    const change = 0.5 * standardDeviation(hrvBaseline);
    const week = round(Math.exp(mean(hrvWeek)), 1);
    const range: [number, number] = [
      round(Math.exp(center - change), 1),
      round(Math.exp(center + change), 1),
    ];
    hrv = {
      state: relative(week, range[0], range[1]),
      sevenDayAverageMs: week,
      baselineMs: round(Math.exp(center), 1),
      normalRangeMs: range,
    };
  }

  let rhr: Readiness["restingHeartRate"] = null;
  if (rhrBaseline.length >= MIN_BASELINE_DAYS && rhrToday !== undefined) {
    const center = median(rhrBaseline);
    const spread = Math.max(1, robustStandardDeviation(rhrBaseline));
    const range: [number, number] = [round(center - spread, 1), round(center + spread, 1)];
    rhr = {
      state: relative(rhrToday, range[0], range[1]),
      bpm: rhrToday,
      baselineBpm: round(center, 1),
      normalRangeBpm: range,
    };
  }

  const sleepPick = (day: DailySummary) => day.sleep;
  const sleepBaseline = valuesBetween(days, sleepPick, baselineStart, yesterday).flatMap(
    (session) => (session.minutesAsleep === null ? [] : [session.minutesAsleep]),
  );
  const lastNight = valuesBetween(days, sleepPick, date, date)[0]?.minutesAsleep ?? null;
  let sleep: Readiness["sleep"] = null;
  if (sleepBaseline.length >= MIN_BASELINE_DAYS && lastNight !== null) {
    const usual = median(sleepBaseline);
    const spread = Math.max(20, robustStandardDeviation(sleepBaseline));
    sleep = {
      state: relative(lastNight, usual - spread, usual + spread),
      minutesAsleep: lastNight,
      usualMinutes: Math.round(usual),
    };
  }

  if (!hrv && !rhr) return noData();
  const strained =
    (hrv?.state === "below" ? 1 : 0) +
    (rhr?.state === "above" ? 1 : 0) +
    (sleep?.state === "below" ? 1 : 0);
  const state =
    strained >= 2 ? "low" : strained === 0 && hrv?.state === "above" ? "high" : "normal";
  return available({ date, state, heartRateVariability: hrv, restingHeartRate: rhr, sleep });
}

export interface RestingHeartRateAlert {
  /** The day of the latest resting heart rate: the requested date, or the day before it. */
  date: CivilDate;
  /**
   * `"alert"` when resting heart rate has stayed well above normal for several days (the cumulative
   * sum crossed 4), `"watch"` when it is rising or today is unusually high, otherwise `"none"`.
   * This is a wellness signal, not a diagnosis.
   */
  level: "none" | "watch" | "alert";
  bpm: number;
  baselineBpm: number;
  /** Standard deviations above the baseline. */
  zScore: number;
  /** Consecutive days, ending on `date`, at least one standard deviation above the baseline. */
  elevatedDays: number;
}

/** Days scanned for a sustained rise, after the baseline period. */
const ALERT_SCAN_DAYS = 14;
const CUSUM_SLACK = 0.5;
const CUSUM_ALERT = 4;

/**
 * A sustained rise in resting heart rate, detected with a one-sided cumulative sum (CUSUM) over the
 * last 14 days against a baseline from the 46 days before them. Smartwatch studies have used resting
 * heart rate rises like this as an early sign of infection (Mishra et al. 2020).
 */
export function restingHeartRateAlert(
  days: readonly DailySummary[],
  date: CivilDate,
): InsightResult<RestingHeartRateAlert> {
  const pick = (day: DailySummary) => day.restingHeartRateBpm;
  if (allNotAuthorized(days, pick)) return notAuthorized();
  const scanStart = daysBefore(date, ALERT_SCAN_DAYS - 1);
  const baseline = valuesBetween(
    days,
    pick,
    daysBefore(date, BASELINE_DAYS),
    daysBefore(scanStart, 1),
  );
  const required = 21;
  if (baseline.length < required) return calibrating(baseline.length, required);

  // Google reports a day's resting heart rate after the night's sleep, so early in the day the
  // latest value is yesterday's.
  const latestDate = [date, daysBefore(date, 1)].find(
    (candidate) => valuesBetween(days, pick, candidate, candidate).length > 0,
  );
  if (latestDate === undefined) return noData();
  const today = valuesBetween(days, pick, latestDate, latestDate)[0] as number;
  const center = median(baseline);
  const spread = Math.max(1, robustStandardDeviation(baseline));

  let cusum = 0;
  let elevatedDays = 0;
  for (const day of days) {
    if (day.date < scanStart || day.date > latestDate) continue;
    const value = pick(day);
    if (value.status !== "available") {
      elevatedDays = 0;
      continue;
    }
    const z = (value.value - center) / spread;
    cusum = Math.max(0, cusum + z - CUSUM_SLACK);
    elevatedDays = z >= 1 ? elevatedDays + 1 : 0;
  }
  const zScore = (today - center) / spread;
  const level =
    cusum >= CUSUM_ALERT && zScore >= 1
      ? "alert"
      : cusum >= CUSUM_ALERT / 2 || zScore >= 2
        ? "watch"
        : "none";
  return available({
    date: latestDate,
    level,
    bpm: today,
    baselineBpm: round(center, 1),
    zScore: round(zScore, 2),
    elevatedDays,
  });
}
