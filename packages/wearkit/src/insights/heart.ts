import type { HeartRateSeriesPoint } from "../types.js";
import {
  available,
  calibrating,
  clockMinutes,
  clockTime,
  noData,
  round,
  type InsightResult,
} from "./stats.js";

export interface HeartRateRhythm {
  /** The rhythm-adjusted daily average heart rate (MESOR). */
  averageBpm: number;
  /** Half the swing between the daily high and low. A larger swing means a stronger rhythm. */
  amplitudeBpm: number;
  /** Local time of the fitted daily high (acrophase) and low, as "HH:MM". */
  peakTime: string;
  lowTime: string;
  /** Share of heart rate variation the 24-hour curve explains, 0 to 1. */
  fit: number;
  /** Days of data used. */
  days: number;
}

/** Days of heart rate the rhythm needs. */
export const MIN_RHYTHM_DAYS = 3;

/**
 * The daily heart rate rhythm, from a 24-hour cosinor fit (least squares on
 * `bpm = M + b·cos(ωt) + c·sin(ωt)`, with t the local clock time) over windowed heart rate, such as
 * a week of hourly averages. Cosinor parameters from wrist heart rate have been used to study
 * circadian rhythm in large Fitbit cohorts.
 */
export function heartRateRhythm(
  points: readonly HeartRateSeriesPoint[],
  timeZone?: string,
): InsightResult<HeartRateRhythm> {
  if (points.length === 0) return noData();
  const omega = (2 * Math.PI) / 1440;
  const hours = new Set<number>();
  const days = new Set<string>();
  // Sums for the normal equations of y = m + b·x1 + c·x2.
  let n = 0;
  let s1 = 0;
  let s2 = 0;
  let s11 = 0;
  let s22 = 0;
  let s12 = 0;
  let sy = 0;
  let s1y = 0;
  let s2y = 0;
  let syy = 0;
  for (const point of points) {
    const middle = (Date.parse(point.start) + Date.parse(point.end)) / 2;
    if (!Number.isFinite(middle)) continue;
    const minutes = clockMinutes(middle, timeZone);
    const x1 = Math.cos(omega * minutes);
    const x2 = Math.sin(omega * minutes);
    const y = point.averageBpm;
    n++;
    s1 += x1;
    s2 += x2;
    s11 += x1 * x1;
    s22 += x2 * x2;
    s12 += x1 * x2;
    sy += y;
    s1y += x1 * y;
    s2y += x2 * y;
    syy += y * y;
    hours.add(Math.floor(minutes / 60));
    days.add(new Date(middle).toISOString().slice(0, 10));
  }
  if (days.size < MIN_RHYTHM_DAYS || hours.size < 18) {
    return calibrating(Math.min(days.size, MIN_RHYTHM_DAYS - 1), MIN_RHYTHM_DAYS);
  }

  const solution = solve3(
    [
      [n, s1, s2],
      [s1, s11, s12],
      [s2, s12, s22],
    ],
    [sy, s1y, s2y],
  );
  if (!solution) return noData();
  const [mesor, b, c] = solution;
  const amplitude = Math.hypot(b, c);
  const peakMinutes = (((Math.atan2(c, b) / omega) % 1440) + 1440) % 1440;

  const residual = syy - mesor * sy - b * s1y - c * s2y;
  const totalVariation = syy - (sy * sy) / n;
  const fit = totalVariation > 0 ? Math.max(0, Math.min(1, 1 - residual / totalVariation)) : 0;

  return available({
    averageBpm: round(mesor, 1),
    amplitudeBpm: round(amplitude, 1),
    peakTime: clockTime(peakMinutes),
    lowTime: clockTime(peakMinutes + 720),
    fit: round(fit, 2),
    days: days.size,
  });
}

/** Solves a 3×3 linear system with Cramer's rule; `null` when it is singular. */
function solve3(
  a: [[number, number, number], [number, number, number], [number, number, number]],
  y: [number, number, number],
): [number, number, number] | null {
  const det = (m: typeof a) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d = det(a);
  if (Math.abs(d) < 1e-9) return null;
  const column = (index: 0 | 1 | 2): typeof a =>
    a.map((row, r) => row.map((value, c) => (c === index ? y[r] : value))) as typeof a;
  return [det(column(0)) / d, det(column(1)) / d, det(column(2)) / d];
}
