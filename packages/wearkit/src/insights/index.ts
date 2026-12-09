import type { CivilDate } from "../dates.js";
import type {
  DailySummary,
  HeartRateSeriesPoint,
  SleepSession,
  TimeSeriesPoint,
} from "../types.js";
import {
  cadence,
  cardioFitness,
  stepsAgainstEvidence,
  trainingLoad,
  type Cadence,
  type CardioFitness,
  type StepsAgainstEvidence,
  type TrainingLoad,
} from "./activity.js";
import { heartRateRhythm, type HeartRateRhythm } from "./heart.js";
import {
  readiness,
  restingHeartRateAlert,
  type Readiness,
  type RestingHeartRateAlert,
} from "./recovery.js";
import {
  sleepDebt,
  sleepRegularity,
  sleepTiming,
  type SleepDebt,
  type SleepRegularity,
  type SleepTiming,
} from "./sleep.js";
import {
  allNotAuthorized,
  daysBefore,
  noData,
  notAuthorized,
  type InsightResult,
} from "./stats.js";

export interface InsightsInput {
  /** Daily summaries, ideally the 60 days up to and including `date`. */
  days: readonly DailySummary[];
  /** The day the insights are for. Defaults to the last day in `days`. */
  date?: CivilDate | undefined;
  /** All sleep sessions, including naps, for the regularity index. Defaults to each day's main sleep. */
  sleep?: readonly SleepSession[] | undefined;
  /** Windowed heart rate (hourly works well) for at least 3 days, for the daily rhythm. */
  heartRate?: readonly HeartRateSeriesPoint[] | undefined;
  /** One-minute step counts for `date`, for walking cadence. */
  steps?: readonly TimeSeriesPoint[] | undefined;
  /** IANA time zone for clock times. Defaults to the system time zone. */
  timeZone?: string | undefined;
  /** Age in years. Enables step targets and the age-based maximum heart rate. */
  age?: number | undefined;
  /** Maximum heart rate, if known. */
  maxHeartRate?: number | undefined;
  /** Sleep need in minutes, if known. Otherwise estimated from free nights. */
  sleepNeedMinutes?: number | undefined;
}

/**
 * Derived insights. Each compares the person with their own history and says how confident it can
 * be: `"calibrating"` means there isn't enough history yet. None of them are medical advice.
 */
export interface Insights {
  date: CivilDate;
  readiness: InsightResult<Readiness>;
  restingHeartRateAlert: InsightResult<RestingHeartRateAlert>;
  trainingLoad: InsightResult<TrainingLoad>;
  cardioFitness: InsightResult<CardioFitness>;
  sleepRegularity: InsightResult<SleepRegularity>;
  sleepTiming: InsightResult<SleepTiming>;
  sleepDebt: InsightResult<SleepDebt>;
  heartRateRhythm: InsightResult<HeartRateRhythm>;
  cadence: InsightResult<Cadence>;
  /** Only when `age` is given. */
  steps: InsightResult<StepsAgainstEvidence> | null;
}

/** Computes every insight from data you already have. Pure: no requests, no clock. */
export function computeInsights(input: InsightsInput): Insights {
  const days = [...input.days].sort((a, b) => a.date.localeCompare(b.date));
  const date = input.date ?? days.at(-1)?.date;
  if (!date) {
    throw new TypeError("computeInsights needs at least one day, or a date.");
  }
  const sleepDenied = allNotAuthorized(days, (day) => day.sleep);
  const mainSleep = days.flatMap((day) =>
    day.sleep.status === "available" && day.date <= date ? [day.sleep.value] : [],
  );
  const regularityFrom = daysBefore(date, 14);
  const allSleep = (input.sleep ?? mainSleep).filter(
    (session) => session.date > regularityFrom && session.date <= date,
  );
  const timingFrom = daysBefore(date, 28);
  const recentMain = mainSleep.filter((session) => session.date > timingFrom);
  const heartDenied = allNotAuthorized(days, (day) => day.heartRate);
  const stepsDenied = allNotAuthorized(days, (day) => day.steps);

  return {
    date,
    readiness: readiness(days, date),
    restingHeartRateAlert: restingHeartRateAlert(days, date),
    trainingLoad: trainingLoad(days, date, { maxHeartRate: input.maxHeartRate, age: input.age }),
    cardioFitness: cardioFitness(days, date),
    sleepRegularity: sleepDenied ? notAuthorized() : sleepRegularity(allSleep),
    sleepTiming: sleepDenied ? notAuthorized() : sleepTiming(recentMain, input.timeZone),
    sleepDebt: sleepDenied ? notAuthorized() : sleepDebt(mainSleep, date, input.sleepNeedMinutes),
    heartRateRhythm: heartDenied
      ? notAuthorized()
      : input.heartRate
        ? heartRateRhythm(input.heartRate, input.timeZone)
        : noData(),
    cadence: stepsDenied ? notAuthorized() : input.steps ? cadence(input.steps) : noData(),
    steps: input.age === undefined ? null : stepsAgainstEvidence(days, date, input.age),
  };
}

export { cadence, cardioFitness, stepsAgainstEvidence, trainingLoad, trimp } from "./activity.js";
export type { TrainingLoadDay, TrainingLoadOptions } from "./activity.js";
export { heartRateRhythm } from "./heart.js";
export { readiness, restingHeartRateAlert } from "./recovery.js";
export { sleepDebt, sleepRegularity, sleepTiming } from "./sleep.js";
export type { InsightResult, Relative } from "./stats.js";
export type {
  Cadence,
  CardioFitness,
  HeartRateRhythm,
  Readiness,
  RestingHeartRateAlert,
  SleepDebt,
  SleepRegularity,
  SleepTiming,
  StepsAgainstEvidence,
  TrainingLoad,
};
