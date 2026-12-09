import type { CivilDate } from "../dates.js";
import type {
  CardioFitnessLevel,
  DailySummary,
  ExerciseSession,
  TimeSeriesPoint,
} from "../types.js";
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
  round,
  valuesBetween,
  type InsightResult,
  type Relative,
} from "./stats.js";

export interface TrainingLoadDay {
  date: CivilDate;
  /** The day's training load: the sum of its workouts' TRIMP scores. */
  load: number;
  /** 7-day exponentially weighted average of load ("fatigue"). */
  acuteLoad: number;
  /** 28-day exponentially weighted average of load ("fitness"). */
  chronicLoad: number;
}

export interface TrainingLoad extends TrainingLoadDay {
  /** `chronicLoad - acuteLoad`. Negative after a hard block, positive when fresh. */
  form: number;
  /** `acuteLoad / chronicLoad`, or `null` without a training history. */
  ratio: number | null;
  /** Recent load against the usual: above 1.3 or below 0.8 times the 28-day average. */
  status: "below_usual" | "usual" | "above_usual";
  maxHeartRateBpm: number;
  restingHeartRateBpm: number;
  /** Where the maximum heart rate came from. */
  maxHeartRateSource: "option" | "age" | "observed";
  /** Workouts in the period without an average heart rate, which can't be scored. */
  unscoredSessions: number;
  /** The last 28 days, oldest first. */
  history: TrainingLoadDay[];
}

export interface TrainingLoadOptions {
  /** Maximum heart rate, if known. Otherwise from `age`, or the highest seen (at least 5 days). */
  maxHeartRate?: number | undefined;
  /** Age in years, used for the Tanaka estimate of maximum heart rate (208 - 0.7 × age). */
  age?: number | undefined;
}

const ACUTE_DAYS = 7;
const CHRONIC_DAYS = 28;

/**
 * Training load with Banister's fitness-fatigue model. Each workout scores TRIMP: active minutes ×
 * heart rate reserve used, (average - resting) / (maximum - resting). Daily loads are smoothed with
 * exponentially weighted moving averages over 7 days (fatigue) and 28 days (fitness), which model
 * the decay of training effects better than rolling sums.
 */
export function trainingLoad(
  days: readonly DailySummary[],
  date: CivilDate,
  options: TrainingLoadOptions = {},
): InsightResult<TrainingLoad> {
  if (allNotAuthorized(days, (day) => day.exercises)) return notAuthorized();
  const window = days.filter((day) => day.date <= date);
  const withData = window.filter(
    (day) => day.steps.status === "available" || day.heartRate.status === "available",
  ).length;
  if (withData === 0) return noData();
  if (withData < CHRONIC_DAYS) return calibrating(withData, CHRONIC_DAYS);

  const first = window[0]?.date ?? date;
  const resting = valuesBetween(window, (day) => day.restingHeartRateBpm, first, date);
  const minimums = valuesBetween(window, (day) => day.heartRate, first, date).map(
    (value) => value.minBpm,
  );
  const restingBpm =
    resting.length > 0 ? median(resting) : minimums.length > 0 ? median(minimums) : null;
  if (restingBpm === null) return noData();

  let maxBpm: number;
  let maxHeartRateSource: TrainingLoad["maxHeartRateSource"];
  if (options.maxHeartRate !== undefined) {
    maxBpm = options.maxHeartRate;
    maxHeartRateSource = "option";
  } else if (options.age !== undefined) {
    maxBpm = 208 - 0.7 * options.age;
    maxHeartRateSource = "age";
  } else {
    const maximums = valuesBetween(window, (day) => day.heartRate, first, date).map(
      (value) => value.maxBpm,
    );
    if (maximums.length < 5) return calibrating(maximums.length, 5);
    maxBpm = Math.max(...maximums);
    maxHeartRateSource = "observed";
  }
  if (maxBpm <= restingBpm + 10) return noData();

  const acuteWeight = 2 / (ACUTE_DAYS + 1);
  const chronicWeight = 2 / (CHRONIC_DAYS + 1);
  let acute = 0;
  let chronic = 0;
  let unscoredSessions = 0;
  const history: TrainingLoadDay[] = [];
  for (const day of window) {
    let load = 0;
    if (day.exercises.status === "available") {
      for (const session of day.exercises.value) {
        const score = trimp(session, restingBpm, maxBpm);
        if (score === null) unscoredSessions++;
        else load += score;
      }
    }
    acute += acuteWeight * (load - acute);
    chronic += chronicWeight * (load - chronic);
    history.push({
      date: day.date,
      load: round(load, 1),
      acuteLoad: round(acute, 1),
      chronicLoad: round(chronic, 1),
    });
  }

  const today = history.at(-1);
  if (!today || today.date !== date) return noData();
  const ratio = chronic >= 1 ? acute / chronic : null;
  const status =
    ratio === null
      ? acute >= 1
        ? "above_usual"
        : "usual"
      : ratio > 1.3
        ? "above_usual"
        : ratio < 0.8
          ? "below_usual"
          : "usual";
  return available({
    ...today,
    form: round(chronic - acute, 1),
    ratio: ratio === null ? null : round(ratio, 2),
    status,
    maxHeartRateBpm: Math.round(maxBpm),
    restingHeartRateBpm: round(restingBpm, 1),
    maxHeartRateSource,
    unscoredSessions,
    history: history.slice(-CHRONIC_DAYS),
  });
}

/** Banister's TRIMP without the sex-specific weighting: minutes × heart rate reserve used. */
export function trimp(session: ExerciseSession, restingBpm: number, maxBpm: number): number | null {
  if (session.averageHeartRateBpm === null) return null;
  const minutes = (session.activeDurationSeconds ?? session.durationSeconds) / 60;
  const reserve = (session.averageHeartRateBpm - restingBpm) / (maxBpm - restingBpm);
  return minutes * Math.min(1, Math.max(0, reserve));
}

export interface StepsAgainstEvidence {
  /** Average daily steps over the last 7 days with data. */
  averageSteps: number;
  daysCounted: number;
  /**
   * The range where the mortality benefit of more steps levels off (Paluch et al. 2022): 6,000 to
   * 8,000 steps a day at 60 and over, 8,000 to 10,000 under 60.
   */
  targetRange: [number, number];
  state: Relative;
}

/** Average daily steps against the evidence-based range for the person's age. */
export function stepsAgainstEvidence(
  days: readonly DailySummary[],
  date: CivilDate,
  age: number,
): InsightResult<StepsAgainstEvidence> {
  if (allNotAuthorized(days, (day) => day.steps)) return notAuthorized();
  const steps = valuesBetween(days, (day) => day.steps, daysBefore(date, 6), date);
  if (steps.length === 0) return noData();
  if (steps.length < 4) return calibrating(steps.length, 4);
  const targetRange: [number, number] = age >= 60 ? [6000, 8000] : [8000, 10000];
  const averageSteps = Math.round(mean(steps));
  return available({
    averageSteps,
    daysCounted: steps.length,
    targetRange,
    state: relative(averageSteps, targetRange[0], targetRange[1]),
  });
}

export interface Cadence {
  /** Highest steps in any single minute. */
  peakOneMinute: number;
  /** Average of the 30 highest minutes of the day, not necessarily in a row (Tudor-Locke). */
  peakThirtyMinutes: number;
  /** Minutes at 100 to 129 steps a minute, about moderate intensity for adults. */
  moderateMinutes: number;
  /** Minutes at 130 steps a minute or more, about vigorous intensity. */
  vigorousMinutes: number;
}

/**
 * Walking cadence from one day of one-minute step counts. 100 steps a minute is a well-supported
 * threshold for moderate intensity in adults, and about 130 for vigorous (Tudor-Locke et al. 2018).
 */
export function cadence(steps: readonly TimeSeriesPoint[]): InsightResult<Cadence> {
  const perMinute: number[] = [];
  for (const point of steps) {
    const minutes = (Date.parse(point.end) - Date.parse(point.start)) / 60_000;
    if (Math.abs(minutes - 1) < 0.01) perMinute.push(point.value);
  }
  const active = perMinute.filter((value) => value > 0);
  if (active.length === 0) return noData();
  const top = [...perMinute].sort((a, b) => b - a).slice(0, 30);
  while (top.length < 30) top.push(0);
  return available({
    peakOneMinute: Math.round(top[0] ?? 0),
    peakThirtyMinutes: Math.round(mean(top)),
    moderateMinutes: perMinute.filter((value) => value >= 100 && value < 130).length,
    vigorousMinutes: perMinute.filter((value) => value >= 130).length,
  });
}

export interface CardioFitness {
  /** The date of the latest VO2 max value. */
  date: CivilDate;
  mlPerKgPerMin: number;
  fitnessLevel: CardioFitnessLevel | null;
  estimated: boolean;
  /** Change since about 30 days earlier, or `null` without a value then. */
  changeSinceMonthAgo: number | null;
}

/** Google's VO2 max estimate and its trend over the last month. */
export function cardioFitness(
  days: readonly DailySummary[],
  date: CivilDate,
): InsightResult<CardioFitness> {
  if (allNotAuthorized(days, (day) => day.vo2Max)) return notAuthorized();
  let latest: { date: CivilDate; value: NonNullable<DailySummary["vo2Max"]["value"]> } | null =
    null;
  let monthAgo: number | null = null;
  const recentStart = daysBefore(date, 13);
  const monthStart = daysBefore(date, 37);
  const monthEnd = daysBefore(date, 23);
  for (const day of days) {
    if (day.vo2Max.status !== "available" || day.date > date) continue;
    if (day.date >= recentStart) latest = { date: day.date, value: day.vo2Max.value };
    if (day.date >= monthStart && day.date <= monthEnd && monthAgo === null) {
      monthAgo = day.vo2Max.value.mlPerKgPerMin;
    }
  }
  if (!latest) return noData();
  return available({
    date: latest.date,
    mlPerKgPerMin: latest.value.mlPerKgPerMin,
    fitnessLevel: latest.value.fitnessLevel,
    estimated: latest.value.estimated,
    changeSinceMonthAgo: monthAgo === null ? null : round(latest.value.mlPerKgPerMin - monthAgo, 1),
  });
}
