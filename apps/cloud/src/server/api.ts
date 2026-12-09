/**
 * The WearKit Cloud API, version 1. Every request carries a personal API key:
 *
 *   Authorization: Bearer wk_...
 *
 * | Route | Returns |
 * | --- | --- |
 * | GET /api/v1/me | The key's metrics and the account's connection status |
 * | GET /api/v1/summary?date=YYYY-MM-DD&tz=Area/City | One DailySummary (default: today in tz) |
 * | GET /api/v1/summaries?start=&end= | DailySummary[] for up to 31 days |
 * | GET /api/v1/sleep?start=&end= | SleepSession[] (key needs "sleep") |
 * | GET /api/v1/exercises?start=&end= | ExerciseSession[] (key needs "exercise") |
 * | GET /api/v1/insights?date=YYYY-MM-DD&tz=Area/City | Insights from the key's metrics (default: today) |
 *
 * Keys are secret: use them from servers, scripts, and build steps, never in browser code. For
 * public web pages, use embed badges instead.
 */
import {
  isWearKitError,
  today,
  WearKitError,
  type MetricName,
  type WearKitErrorCode,
} from "wearkit";
import type { Cloud } from "./context";
import { findApiKey } from "./store";

const CACHE_MS = 5 * 60 * 1000;
const RATE_LIMIT = 60;
const MAX_RANGE_DAYS = 31;

const STATUS: Partial<Record<WearKitErrorCode, number>> = {
  INVALID_ARGUMENT: 400,
  NOT_CONNECTED: 409,
  REAUTHORIZATION_REQUIRED: 409,
  ACCOUNT_NOT_LINKED: 409,
  INSUFFICIENT_SCOPE: 403,
  RATE_LIMITED: 429,
};

const cache = new Map<string, { expires: number; body: string }>();
const requests = new Map<string, number[]>();

export async function handleApiRequest(
  request: Request,
  cloud: Cloud,
  now = Date.now(),
): Promise<Response> {
  if (request.method !== "GET") return error(405, "METHOD_NOT_ALLOWED", "Use GET.");
  const url = new URL(request.url);
  const route = url.pathname.replace(/^\/api\/v1\//, "").replace(/\/$/, "");

  const header = request.headers.get("authorization") ?? "";
  const key = await findApiKey(cloud.db, header.replace(/^Bearer\s+/i, "").trim());
  if (!key) {
    return error(401, "UNAUTHENTICATED", "Pass a valid API key as `Authorization: Bearer wk_...`.");
  }
  if (!allow(key.id, now)) {
    return error(429, "RATE_LIMITED", `At most ${RATE_LIMIT} requests per minute per key.`);
  }

  const user = cloud.wearkit.user(key.accountId);
  const cacheKey = `${key.accountId}|${key.metrics.join(",")}|${route}|${url.searchParams.toString()}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expires > now) return json(200, cached.body);

  try {
    let body: unknown;
    switch (route) {
      case "me": {
        const connection = await cloud.wearkit.getConnection(key.accountId);
        body = {
          metrics: key.metrics,
          connected: connection !== null,
          grantedMetrics: connection?.metrics ?? [],
          connectedAt: connection?.connectedAt ?? null,
        };
        break;
      }
      case "summary": {
        const date = url.searchParams.get("date") ?? today(timeZone(url));
        body = await user.getDailySummary(date, { metrics: key.metrics });
        break;
      }
      case "summaries":
        body = await user.getDailySummaries(range(url), { metrics: key.metrics });
        break;
      case "sleep":
        requireMetric(key.metrics, "sleep");
        body = await user.getSleep(range(url));
        break;
      case "exercises":
        requireMetric(key.metrics, "exercise");
        body = await user.getExercises(range(url));
        break;
      case "insights": {
        const zone = timeZone(url);
        body = await user.getInsights({
          date: url.searchParams.get("date") ?? today(zone),
          metrics: key.metrics,
          ...(zone ? { timeZone: zone } : {}),
        });
        break;
      }
      default:
        return error(
          404,
          "NOT_FOUND",
          "Unknown endpoint. See /api/v1/me, summary, summaries, sleep, exercises, insights.",
        );
    }
    const text = JSON.stringify(body);
    remember(cacheKey, text, now);
    return json(200, text);
  } catch (cause) {
    if (isWearKitError(cause)) {
      const message =
        cause.code === "REAUTHORIZATION_REQUIRED" || cause.code === "NOT_CONNECTED"
          ? "The account's Google connection has expired or was removed. Sign in to WearKit again to reconnect."
          : cause.message;
      return error(STATUS[cause.code] ?? 502, cause.code, message);
    }
    if (cause instanceof ForbiddenMetric) return error(403, "FORBIDDEN", cause.message);
    console.error("[wearkit-cloud] API error:", cause);
    return error(500, "INTERNAL", "Internal error.");
  }
}

class ForbiddenMetric extends Error {}

function requireMetric(metrics: readonly MetricName[], metric: MetricName): void {
  if (!metrics.includes(metric)) throw new ForbiddenMetric(`This key doesn't include "${metric}".`);
}

function range(url: URL): { start: string; end: string } {
  const end = url.searchParams.get("end") ?? today(timeZone(url));
  const start = url.searchParams.get("start") ?? end;
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (Number.isFinite(days) && days > MAX_RANGE_DAYS) {
    throw new WearKitError("INVALID_ARGUMENT", `At most ${MAX_RANGE_DAYS} days per request.`);
  }
  return { start, end };
}

function timeZone(url: URL): string | undefined {
  return url.searchParams.get("tz") ?? undefined;
}

function allow(keyId: string, now: number): boolean {
  const recent = (requests.get(keyId) ?? []).filter((time) => time > now - 60_000);
  if (recent.length >= RATE_LIMIT) return false;
  recent.push(now);
  requests.set(keyId, recent);
  return true;
}

function remember(key: string, body: string, now: number): void {
  if (cache.size > 1000) cache.delete(cache.keys().next().value as string);
  cache.set(key, { expires: now + CACHE_MS, body });
}

function json(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "application/json", "cache-control": "private, max-age=60" },
  });
}

function error(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** For tests. */
export function resetApiState(): void {
  cache.clear();
  requests.clear();
}
