import type { CivilDate } from "../dates.js";
import type {
  ActiveZoneMinutes,
  CardioFitnessLevel,
  ExerciseSession,
  HeartRateSummary,
  HeartRateVariability,
  SleepSession,
  SleepStageName,
  Vo2Max,
} from "../types.js";
import type {
  GoogleCivilDateTime,
  GoogleDailyHeartRateVariability,
  GoogleDailyRestingHeartRate,
  GoogleDailyVo2Max,
  GoogleDate,
  GoogleExercise,
  GoogleRollupValues,
  GoogleSleep,
  GoogleSleepStageType,
} from "./types.js";

/** Parses an int64-as-string or number; returns `null` for absent or malformed values. */
export function toNumber(value: string | number | undefined | null): number | null {
  if (value === undefined || value === null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Parses a protobuf duration string such as "1830s" or "12.5s" into seconds. */
export function durationToSeconds(value: string | undefined): number | null {
  if (!value) return null;
  const match = /^(-?\d+(?:\.\d+)?)s$/.exec(value);
  return match ? Number(match[1]) : null;
}

export function googleDateToCivil(date: GoogleDate | undefined): CivilDate | null {
  if (!date?.year || !date.month || !date.day) return null;
  return `${String(date.year).padStart(4, "0")}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}

export function civilDateTimeToDate(value: GoogleCivilDateTime | undefined): CivilDate | null {
  return googleDateToCivil(value?.date);
}

export function civilToGoogleDate(
  date: CivilDate,
): Required<Pick<GoogleDate, "year" | "month" | "day">> {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return { year, month, day };
}

/** Local date of an RFC 3339 instant shifted by a protobuf UTC offset such as "-18000s". */
function localDateFromInstant(
  instant: string | undefined,
  utcOffset: string | undefined,
): CivilDate | null {
  if (!instant) return null;
  const ms = Date.parse(instant);
  if (Number.isNaN(ms)) return null;
  const offsetSeconds = durationToSeconds(utcOffset) ?? 0;
  return new Date(ms + offsetSeconds * 1000).toISOString().slice(0, 10);
}

// Rollups ---------------------------------------------------------------------------------------

export function stepsFromRollup(values: GoogleRollupValues): number | null {
  return toNumber(values.steps?.countSum);
}

export function distanceMetersFromRollup(values: GoogleRollupValues): number | null {
  const millimeters = toNumber(values.distance?.millimetersSum);
  return millimeters === null ? null : millimeters / 1000;
}

export function activeCaloriesFromRollup(values: GoogleRollupValues): number | null {
  return toNumber(values.activeEnergyBurned?.kcalSum);
}

export function totalCaloriesFromRollup(values: GoogleRollupValues): number | null {
  return toNumber(values.totalCalories?.kcalSum);
}

export function activeZoneMinutesFromRollup(values: GoogleRollupValues): ActiveZoneMinutes | null {
  const raw = values.activeZoneMinutes;
  if (!raw) return null;
  const fatBurn = toNumber(raw.sumInFatBurnHeartZone) ?? 0;
  const cardio = toNumber(raw.sumInCardioHeartZone) ?? 0;
  const peak = toNumber(raw.sumInPeakHeartZone) ?? 0;
  return { total: fatBurn + cardio + peak, fatBurn, cardio, peak };
}

export function heartRateFromRollup(values: GoogleRollupValues): HeartRateSummary | null {
  const raw = values.heartRate;
  const averageBpm = toNumber(raw?.beatsPerMinuteAvg);
  const minBpm = toNumber(raw?.beatsPerMinuteMin);
  const maxBpm = toNumber(raw?.beatsPerMinuteMax);
  if (averageBpm === null || minBpm === null || maxBpm === null) return null;
  return { averageBpm, minBpm, maxBpm };
}

// Daily data types ------------------------------------------------------------------------------

export function restingHeartRate(value: GoogleDailyRestingHeartRate | undefined): {
  date: CivilDate;
  bpm: number;
} | null {
  const date = googleDateToCivil(value?.date);
  const bpm = toNumber(value?.beatsPerMinute);
  return date && bpm !== null ? { date, bpm } : null;
}

const FITNESS_LEVELS: Readonly<Record<string, CardioFitnessLevel>> = {
  POOR: "poor",
  FAIR: "fair",
  AVERAGE: "average",
  GOOD: "good",
  VERY_GOOD: "very_good",
  EXCELLENT: "excellent",
};

export function vo2Max(value: GoogleDailyVo2Max | undefined): {
  date: CivilDate;
  value: Vo2Max;
} | null {
  const date = googleDateToCivil(value?.date);
  const ml = toNumber(value?.vo2Max);
  if (!date || ml === null) return null;
  return {
    date,
    value: {
      mlPerKgPerMin: ml,
      fitnessLevel: FITNESS_LEVELS[value?.cardioFitnessLevel ?? ""] ?? null,
      estimated: value?.estimated === true,
    },
  };
}

export function heartRateVariability(value: GoogleDailyHeartRateVariability | undefined): {
  date: CivilDate;
  value: HeartRateVariability;
} | null {
  const date = googleDateToCivil(value?.date);
  const averageMs = toNumber(value?.averageHeartRateVariabilityMilliseconds);
  if (!date || averageMs === null) return null;
  return {
    date,
    value: {
      averageMs,
      deepSleepMs: toNumber(value?.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds),
    },
  };
}

// Sessions --------------------------------------------------------------------------------------

const STAGE_NAMES: Partial<Record<GoogleSleepStageType, SleepStageName>> = {
  AWAKE: "awake",
  LIGHT: "light",
  DEEP: "deep",
  REM: "rem",
  ASLEEP: "asleep",
  RESTLESS: "restless",
};

export function sleepSession(
  sleep: GoogleSleep | undefined,
  name: string | undefined,
): SleepSession | null {
  const interval = sleep?.interval;
  if (!sleep || !interval?.startTime || !interval.endTime) return null;
  const date =
    civilDateTimeToDate(interval.civilEndTime) ??
    localDateFromInstant(interval.endTime, interval.endUtcOffset);
  if (!date) return null;

  const stageMinutes: Partial<Record<SleepStageName, number>> = {};
  for (const entry of sleep.summary?.stagesSummary ?? []) {
    const stage = entry.type ? STAGE_NAMES[entry.type] : undefined;
    const minutes = toNumber(entry.minutes);
    if (stage && minutes !== null) stageMinutes[stage] = (stageMinutes[stage] ?? 0) + minutes;
  }

  const stages = (sleep.stages ?? []).flatMap((segment) => {
    const stage = segment.type ? STAGE_NAMES[segment.type] : undefined;
    return stage && segment.startTime && segment.endTime
      ? [{ stage, start: segment.startTime, end: segment.endTime }]
      : [];
  });
  stages.sort((a, b) => a.start.localeCompare(b.start));

  return {
    id: name ?? null,
    date,
    start: interval.startTime,
    end: interval.endTime,
    type: sleep.type === "STAGES" ? "stages" : sleep.type === "CLASSIC" ? "classic" : "unknown",
    isMainSleep: sleep.metadata?.mainSleep ?? false,
    isNap: sleep.metadata?.nap ?? false,
    isProcessed: sleep.metadata?.processed ?? true,
    minutesAsleep: toNumber(sleep.summary?.minutesAsleep),
    minutesAwake: toNumber(sleep.summary?.minutesAwake),
    minutesInBed: toNumber(sleep.summary?.minutesInSleepPeriod),
    minutesToFallAsleep: toNumber(sleep.summary?.minutesToFallAsleep),
    stageMinutes,
    stages,
  };
}

/**
 * Picks the session that represents a night: the provider's main sleep if marked, otherwise the
 * longest non-nap session, otherwise the longest session.
 */
export function pickMainSleep(sessions: readonly SleepSession[]): SleepSession | null {
  const marked = sessions.find((session) => session.isMainSleep);
  if (marked) return marked;
  const longest = (candidates: readonly SleepSession[]): SleepSession | null =>
    candidates.reduce<SleepSession | null>(
      (best, session) =>
        best === null || sessionLength(session) > sessionLength(best) ? session : best,
      null,
    );
  return longest(sessions.filter((session) => !session.isNap)) ?? longest(sessions);
}

function sessionLength(session: SleepSession): number {
  return Date.parse(session.end) - Date.parse(session.start);
}

export function exerciseSession(
  exercise: GoogleExercise | undefined,
  name: string | undefined,
): ExerciseSession | null {
  const interval = exercise?.interval;
  if (!exercise || !interval?.startTime || !interval.endTime) return null;
  const date =
    civilDateTimeToDate(interval.civilStartTime) ??
    localDateFromInstant(interval.startTime, interval.startUtcOffset);
  if (!date) return null;
  const summary = exercise.metricsSummary;
  const distanceMm = toNumber(summary?.distanceMillimeters);
  return {
    id: name ?? null,
    date,
    type: exercise.exerciseType ?? "EXERCISE_TYPE_UNSPECIFIED",
    name: exercise.displayName ?? exercise.exerciseType ?? "Exercise",
    start: interval.startTime,
    end: interval.endTime,
    durationSeconds: Math.max(
      0,
      (Date.parse(interval.endTime) - Date.parse(interval.startTime)) / 1000,
    ),
    activeDurationSeconds: durationToSeconds(exercise.activeDuration),
    caloriesKcal: toNumber(summary?.caloriesKcal),
    distanceMeters: distanceMm === null ? null : distanceMm / 1000,
    steps: toNumber(summary?.steps),
    averageHeartRateBpm: toNumber(summary?.averageHeartRateBeatsPerMinute),
    activeZoneMinutes: toNumber(summary?.activeZoneMinutes),
  };
}
