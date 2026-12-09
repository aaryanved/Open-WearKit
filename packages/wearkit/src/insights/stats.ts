import { addDays, type CivilDate } from "../dates.js";
import type { DailySummary, MetricResult } from "../types.js";

/** The result of an insight. Insights compare a person with their own history, so they need some. */
export type InsightResult<T> =
  | { status: "available"; value: T }
  /** Not enough history yet. `daysAvailable` of `daysRequired` days with data so far. */
  | { status: "calibrating"; value: null; daysAvailable: number; daysRequired: number }
  /** The data this insight needs wasn't recorded. */
  | { status: "no_data"; value: null }
  /** The data this insight needs wasn't granted. */
  | { status: "not_authorized"; value: null };

/** Where a value sits relative to the person's own normal range. */
export type Relative = "below" | "within" | "above";

export function available<T>(value: T): InsightResult<T> {
  return { status: "available", value };
}

export function calibrating<T>(daysAvailable: number, daysRequired: number): InsightResult<T> {
  return { status: "calibrating", value: null, daysAvailable, daysRequired };
}

export function noData<T>(): InsightResult<T> {
  return { status: "no_data", value: null };
}

export function notAuthorized<T>(): InsightResult<T> {
  return { status: "not_authorized", value: null };
}

export function mean(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

/** Sample standard deviation. */
export function standardDeviation(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const average = mean(values);
  let sum = 0;
  for (const value of values) sum += (value - average) ** 2;
  return Math.sqrt(sum / (values.length - 1));
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/**
 * Median absolute deviation, scaled by 1.4826 so it estimates the standard deviation of normally
 * distributed data. Unlike the standard deviation, a few sick or sleepless days barely move it.
 */
export function robustStandardDeviation(values: readonly number[]): number {
  const center = median(values);
  return 1.4826 * median(values.map((value) => Math.abs(value - center)));
}

export function relative(value: number, low: number, high: number): Relative {
  return value < low ? "below" : value > high ? "above" : "within";
}

export function round(value: number, digits = 0): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** The values of one metric on the dates `from` to `to` (inclusive), skipping days without data. */
export function valuesBetween<T>(
  days: readonly DailySummary[],
  pick: (day: DailySummary) => MetricResult<T>,
  from: CivilDate,
  to: CivilDate,
): T[] {
  const values: T[] = [];
  for (const day of days) {
    if (day.date < from || day.date > to) continue;
    const result = pick(day);
    if (result.status === "available") values.push(result.value);
  }
  return values;
}

/** Whether every day reports the metric as not granted. */
export function allNotAuthorized<T>(
  days: readonly DailySummary[],
  pick: (day: DailySummary) => MetricResult<T>,
): boolean {
  return days.length > 0 && days.every((day) => pick(day).status === "not_authorized");
}

/** The date `days` days before `date`. */
export function daysBefore(date: CivilDate, days: number): CivilDate {
  return addDays(date, -days);
}

const clockFormats = new Map<string, Intl.DateTimeFormat>();

/** Minutes after local midnight of an instant in a time zone. */
export function clockMinutes(instant: string | number, timeZone: string | undefined): number {
  const key = timeZone ?? "";
  let format = clockFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    clockFormats.set(key, format);
  }
  let hour = 0;
  let minute = 0;
  for (const part of format.formatToParts(new Date(instant))) {
    if (part.type === "hour") hour = Number(part.value);
    if (part.type === "minute") minute = Number(part.value);
  }
  return hour * 60 + minute;
}

/** Formats minutes after midnight as "HH:MM", wrapping past midnight. */
export function clockTime(minutes: number): string {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(wrapped / 60);
  return `${String(hours).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}
