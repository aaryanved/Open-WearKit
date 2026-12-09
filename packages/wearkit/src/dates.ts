import { WearKitError } from "./errors.js";

/**
 * A calendar date in `YYYY-MM-DD` form, interpreted in the user's local time zone. Google Health
 * attributes daily data (steps per day, resting heart rate, and so on) to the user's civil date.
 */
export type CivilDate = string;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

/** Validates a `YYYY-MM-DD` string and returns it. */
export function assertCivilDate(value: string, name = "date"): CivilDate {
  const match = DATE_PATTERN.exec(value);
  if (match) {
    const [, year, month, day] = match.map(Number) as [number, number, number, number];
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day
    ) {
      return value;
    }
  }
  throw new WearKitError(
    "INVALID_ARGUMENT",
    `${name} must be a valid calendar date in YYYY-MM-DD form, such as "2026-12-07".`,
  );
}

/** Adds (or, with a negative number, subtracts) whole days. */
export function addDays(date: CivilDate, days: number): CivilDate {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Number of days from `start` to `end` (negative when `end` is earlier). */
export function daysBetween(start: CivilDate, end: CivilDate): number {
  return Math.round((toUtcMs(end) - toUtcMs(start)) / DAY_MS);
}

/** Every date from `start` to `end`, both inclusive. */
export function eachDate(start: CivilDate, end: CivilDate): CivilDate[] {
  const dates: CivilDate[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) dates.push(date);
  return dates;
}

/** Today's date in the given IANA time zone, such as `America/New_York`. Defaults to the system zone. */
export function today(timeZone?: string): CivilDate {
  return civilDateOf(new Date(), timeZone);
}

/** The calendar date of an instant in the given IANA time zone. */
export function civilDateOf(instant: Date, timeZone?: string): CivilDate {
  try {
    // The en-CA locale formats dates as YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(instant);
  } catch (cause) {
    throw new WearKitError("INVALID_ARGUMENT", `Unknown time zone "${String(timeZone)}".`, {
      cause,
    });
  }
}

/** The instant local midnight starts `date` in a time zone, in epoch milliseconds. */
export function startOfDay(date: CivilDate, timeZone?: string): number {
  const guess = toUtcMs(date);
  let instant = guess - zoneOffsetMs(guess, timeZone);
  // A second pass settles dates where the offset changes (daylight saving).
  instant = guess - zoneOffsetMs(instant, timeZone);
  return instant;
}

/** How far local time is ahead of UTC at an instant, in milliseconds. */
function zoneOffsetMs(instant: number, timeZone?: string): number {
  const parts: Record<string, number> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  const local = Date.UTC(
    parts.year ?? 1970,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
  return local - Math.floor(instant / 1000) * 1000;
}

/** Splits an inclusive date range into consecutive inclusive chunks of at most `maxDays` days. */
export function chunkDateRange(
  start: CivilDate,
  end: CivilDate,
  maxDays: number,
): Array<{ start: CivilDate; end: CivilDate }> {
  const chunks: Array<{ start: CivilDate; end: CivilDate }> = [];
  for (let chunkStart = start; chunkStart <= end; chunkStart = addDays(chunkStart, maxDays)) {
    const chunkEnd = addDays(chunkStart, maxDays - 1);
    chunks.push({ start: chunkStart, end: chunkEnd < end ? chunkEnd : end });
  }
  return chunks;
}

/** Validates an inclusive date range. */
export function assertDateRange(
  start: string,
  end: string,
  maxDays: number,
): { start: CivilDate; end: CivilDate } {
  assertCivilDate(start, "start");
  assertCivilDate(end, "end");
  if (end < start) {
    throw new WearKitError("INVALID_ARGUMENT", "end must be on or after start.");
  }
  const days = daysBetween(start, end) + 1;
  if (days > maxDays) {
    throw new WearKitError(
      "INVALID_ARGUMENT",
      `The date range covers ${days} days, but at most ${maxDays} days can be requested at once.`,
    );
  }
  return { start, end };
}

function toUtcMs(date: CivilDate): number {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day);
}
