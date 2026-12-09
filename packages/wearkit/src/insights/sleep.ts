import type { CivilDate } from "../dates.js";
import type { SleepSession, SleepStageName } from "../types.js";
import {
  available,
  calibrating,
  clockMinutes,
  clockTime,
  daysBefore,
  mean,
  median,
  noData,
  round,
  standardDeviation,
  type InsightResult,
} from "./stats.js";

const MINUTE = 60_000;
const DAY_MINUTES = 1440;
const AWAKE: ReadonlySet<SleepStageName> = new Set(["awake"]);

export interface SleepRegularity {
  /**
   * The Sleep Regularity Index (Phillips et al. 2017): the chance of being in the same state, asleep
   * or awake, at any two moments 24 hours apart, scaled to -100..100. 100 means going to sleep and
   * waking at exactly the same times every day.
   */
  index: number;
  /** Days that had sleep data and were compared. */
  daysCompared: number;
}

/** Days of sleep the regularity index needs. */
export const MIN_REGULARITY_DAYS = 7;

/**
 * The Sleep Regularity Index from all sleep sessions, including naps. Each minute is asleep (any
 * stage but awake) or awake. Days without any sleep data are left out instead of counted as awake,
 * so a night without the tracker doesn't look like a sleepless one.
 */
export function sleepRegularity(sessions: readonly SleepSession[]): InsightResult<SleepRegularity> {
  if (sessions.length === 0) return noData();
  const sorted = [...sessions].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const origin = Math.floor(Date.parse((sorted[0] as SleepSession).start) / MINUTE) - 6 * 60;
  const last = Math.max(...sorted.map((session) => Date.parse(session.end) / MINUTE));
  const blocks = Math.ceil((last - origin) / DAY_MINUTES);
  const asleep = new Uint8Array(blocks * DAY_MINUTES);
  const observed = new Uint8Array(blocks);

  const mark = (startMs: number, endMs: number, value: number) => {
    const from = Math.max(0, Math.round(startMs / MINUTE) - origin);
    const to = Math.min(asleep.length, Math.round(endMs / MINUTE) - origin);
    for (let minute = from; minute < to; minute++) asleep[minute] = value;
  };
  for (const session of sorted) {
    const start = Date.parse(session.start);
    const end = Date.parse(session.end);
    const firstBlock = Math.floor((start / MINUTE - origin) / DAY_MINUTES);
    const lastBlock = Math.floor((end / MINUTE - origin - 1) / DAY_MINUTES);
    for (let block = firstBlock; block <= lastBlock && block < blocks; block++) observed[block] = 1;
    if (session.stages.length === 0) {
      mark(start, end, 1);
    } else {
      for (const stage of session.stages) {
        mark(Date.parse(stage.start), Date.parse(stage.end), AWAKE.has(stage.stage) ? 0 : 1);
      }
    }
  }

  const daysWithSleep = observed.reduce((count, value) => count + value, 0);
  if (daysWithSleep < MIN_REGULARITY_DAYS) return calibrating(daysWithSleep, MIN_REGULARITY_DAYS);

  let same = 0;
  let total = 0;
  let daysCompared = 0;
  for (let block = 0; block + 1 < blocks; block++) {
    if (!observed[block] || !observed[block + 1]) continue;
    daysCompared++;
    const offset = block * DAY_MINUTES;
    for (let minute = offset; minute < offset + DAY_MINUTES; minute++) {
      total++;
      if (asleep[minute] === asleep[minute + DAY_MINUTES]) same++;
    }
  }
  if (total === 0) return calibrating(daysWithSleep, MIN_REGULARITY_DAYS);
  return available({ index: round((200 * same) / total - 100, 1), daysCompared });
}

export interface SleepTiming {
  /** Average local times, as "HH:MM". */
  averageBedtime: string;
  averageWakeTime: string;
  averageMidpoint: string;
  /** Standard deviation of bedtime and wake time, in minutes. Lower is more consistent. */
  bedtimeVariabilityMinutes: number;
  wakeTimeVariabilityMinutes: number;
  /**
   * Social jetlag (Wittmann et al. 2006): how much later the middle of sleep falls on free days
   * (nights before Saturday and Sunday) than on work days, in minutes. `null` without at least two
   * free nights and three work nights.
   */
  socialJetlagMinutes: number | null;
  nights: number;
}

/**
 * Sleep timing from each night's main sleep. Times are minutes after noon of the previous day, so
 * averages work across midnight.
 */
export function sleepTiming(
  mainSleep: readonly SleepSession[],
  timeZone?: string,
): InsightResult<SleepTiming> {
  if (mainSleep.length === 0) return noData();
  if (mainSleep.length < 3) return calibrating(mainSleep.length, 3);
  const fromNoon = (instant: number) => (clockMinutes(instant, timeZone) + 720) % DAY_MINUTES;
  const bedtimes: number[] = [];
  const wakeTimes: number[] = [];
  const freeMidpoints: number[] = [];
  const workMidpoints: number[] = [];
  for (const session of mainSleep) {
    const start = Date.parse(session.start);
    const end = Date.parse(session.end);
    bedtimes.push(fromNoon(start));
    wakeTimes.push(fromNoon(end));
    const midpoint = fromNoon((start + end) / 2);
    const weekday = new Date(`${session.date}T12:00:00Z`).getUTCDay();
    (weekday === 0 || weekday === 6 ? freeMidpoints : workMidpoints).push(midpoint);
  }
  const midpoints = [...freeMidpoints, ...workMidpoints];
  return available({
    averageBedtime: clockTime(mean(bedtimes) + 720),
    averageWakeTime: clockTime(mean(wakeTimes) + 720),
    averageMidpoint: clockTime(mean(midpoints) + 720),
    bedtimeVariabilityMinutes: Math.round(standardDeviation(bedtimes)),
    wakeTimeVariabilityMinutes: Math.round(standardDeviation(wakeTimes)),
    socialJetlagMinutes:
      freeMidpoints.length >= 2 && workMidpoints.length >= 3
        ? Math.round(mean(freeMidpoints) - mean(workMidpoints))
        : null,
    nights: mainSleep.length,
  });
}

export interface SleepDebt {
  /** Sleep owed over the last 14 nights: need minus actual, where extra sleep pays debt back. */
  debtMinutes: number;
  needMinutes: number;
  /** Where the need came from: the option, the median of free nights, or the 8-hour default. */
  needSource: "option" | "free_nights" | "default";
  nights: number;
}

const DEBT_NIGHTS = 14;
const DEFAULT_NEED_MINUTES = 480;

/**
 * Sleep debt over the last 14 nights against the person's sleep need. Without a given need, it is
 * estimated as the median sleep on free nights (before Saturday and Sunday), when there are at least
 * four, since people tend to sleep to need when no alarm is set.
 */
export function sleepDebt(
  mainSleep: readonly SleepSession[],
  date: CivilDate,
  needMinutes?: number,
): InsightResult<SleepDebt> {
  const asleep = (session: SleepSession) => session.minutesAsleep;
  const recent = mainSleep.filter(
    (session) => session.date > daysBefore(date, DEBT_NIGHTS) && session.date <= date,
  );
  const minutes = recent.flatMap((session) => asleep(session) ?? []);
  if (minutes.length === 0) return noData();
  if (minutes.length < 5) return calibrating(minutes.length, 5);

  let need = needMinutes;
  let needSource: SleepDebt["needSource"] = "option";
  if (need === undefined) {
    const free = mainSleep.flatMap((session) => {
      const weekday = new Date(`${session.date}T12:00:00Z`).getUTCDay();
      return (weekday === 0 || weekday === 6) && session.minutesAsleep !== null
        ? [session.minutesAsleep]
        : [];
    });
    if (free.length >= 4) {
      need = Math.round(median(free));
      needSource = "free_nights";
    } else {
      need = DEFAULT_NEED_MINUTES;
      needSource = "default";
    }
  }
  const owed = minutes.reduce((sum, value) => sum + (need - value), 0);
  return available({
    debtMinutes: Math.max(0, Math.round(owed)),
    needMinutes: need,
    needSource,
    nights: minutes.length,
  });
}
