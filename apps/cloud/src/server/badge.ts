/**
 * Embeddable badges: small SVG images that show one metric, for READMEs, personal sites, and
 * dashboards. Each embed token is public and covers only the metrics its owner chose.
 *
 *   <img src="https://<host>/b/pub_.../steps.svg?tz=America/New_York" alt="Steps today">
 */
import { isWearKitError, WearKitError, type DailySummary, type MetricName } from "wearkit";
import type { Cloud } from "./context";
import { findEmbed } from "./store";

const CACHE_SECONDS = 600;

interface BadgeMetric {
  label: string;
  read: (day: DailySummary) => string | null;
}

const minutes = (value: number) =>
  `${Math.floor(value / 60)}h ${String(Math.round(value % 60)).padStart(2, "0")}m`;

export const BADGES: Partial<Record<MetricName, BadgeMetric>> = {
  steps: { label: "steps today", read: (d) => d.steps.value?.toLocaleString("en-US") ?? null },
  distance: {
    label: "distance today",
    read: (d) =>
      d.distanceMeters.value === null ? null : `${(d.distanceMeters.value / 1000).toFixed(1)} km`,
  },
  activeCalories: {
    label: "active calories",
    read: (d) =>
      d.activeCaloriesKcal.value === null ? null : `${Math.round(d.activeCaloriesKcal.value)} kcal`,
  },
  activeZoneMinutes: {
    label: "zone minutes",
    read: (d) =>
      d.activeZoneMinutes.value === null ? null : String(d.activeZoneMinutes.value.total),
  },
  heartRate: {
    label: "avg heart rate",
    read: (d) =>
      d.heartRate.value === null ? null : `${Math.round(d.heartRate.value.averageBpm)} bpm`,
  },
  restingHeartRate: {
    label: "resting heart rate",
    read: (d) =>
      d.restingHeartRateBpm.value === null ? null : `${d.restingHeartRateBpm.value} bpm`,
  },
  heartRateVariability: {
    label: "HRV",
    read: (d) =>
      d.heartRateVariability.value === null
        ? null
        : `${Math.round(d.heartRateVariability.value.averageMs)} ms`,
  },
  sleep: {
    label: "sleep last night",
    read: (d) =>
      d.sleep.value?.minutesAsleep == null ? null : minutes(d.sleep.value.minutesAsleep),
  },
  exercise: {
    label: "workouts today",
    read: (d) => (d.exercises.value === null ? null : String(d.exercises.value.length)),
  },
};

export async function handleBadgeRequest(
  request: Request,
  cloud: Cloud,
  token: string,
  file: string,
  now = Date.now(),
): Promise<Response> {
  const metric = file.replace(/\.svg$/, "") as MetricName;
  const definition = BADGES[metric];
  const embed = await findEmbed(cloud.db, token);
  if (!definition || !embed || !embed.metrics.includes(metric)) {
    return svg(renderBadge("wearkit", "not found"), 404, 60);
  }

  const timeZone = new URL(request.url).searchParams.get("tz") ?? undefined;
  try {
    const day = await cloud.wearkit
      .user(embed.accountId)
      .getDailySummary(localDate(now, timeZone), { metrics: [metric] });
    return svg(
      renderBadge(definition.label, definition.read(day) ?? "no data yet"),
      200,
      CACHE_SECONDS,
    );
  } catch (cause) {
    if (isWearKitError(cause)) {
      const text = cause.code === "INVALID_ARGUMENT" ? "bad time zone" : "reconnect needed";
      return svg(renderBadge(definition.label, text), 200, 60);
    }
    throw cause;
  }
}

/** A flat badge in the familiar two-part style. Text is escaped. */
export function renderBadge(label: string, value: string): string {
  const width = (text: string) => Math.round(text.length * 6.6 + 14);
  const left = width(label);
  const right = width(value);
  const total = left + right;
  const esc = (text: string) =>
    text.replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
    );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img" aria-label="${esc(label)}: ${esc(value)}">
<title>${esc(label)}: ${esc(value)}</title>
<clipPath id="r"><rect width="${total}" height="20" rx="4"/></clipPath>
<g clip-path="url(#r)"><rect width="${left}" height="20" fill="#1b2340"/><rect x="${left}" width="${right}" height="20" fill="#d7263d"/></g>
<g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">
<text x="${left / 2}" y="14">${esc(label)}</text><text x="${left + right / 2}" y="14">${esc(value)}</text>
</g></svg>`;
}

/** The calendar date of an instant in a time zone (the server's zone when none is given). */
function localDate(now: number, timeZone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    throw new WearKitError("INVALID_ARGUMENT", "Unknown time zone.");
  }
}

function svg(body: string, status: number, maxAge: number): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": `public, max-age=${maxAge}, s-maxage=${maxAge}`,
      "x-content-type-options": "nosniff",
    },
  });
}
