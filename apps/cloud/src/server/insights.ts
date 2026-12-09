import { isWearKitError, type Insights } from "wearkit";
import type { Cloud } from "./context";

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 500;
const cache = new Map<string, { expires: number; insights: Promise<Insights | null> }>();

/**
 * Insights for the dashboard, cached for 10 minutes per account, day, and time zone. They read 60
 * days from Google and take seconds, so concurrent requests share one computation. Returns `null`
 * when they can't be computed; the dashboard shows the day's numbers either way.
 */
export function dashboardInsights(
  cloud: Cloud,
  accountId: string,
  date: string,
  timeZone: string | undefined,
  now = Date.now(),
): Promise<Insights | null> {
  const key = `${accountId}|${date}|${timeZone ?? ""}`;
  const cached = cache.get(key);
  if (cached && cached.expires > now) return cached.insights;

  const insights = cloud.wearkit
    .user(accountId)
    .getInsights({ date, ...(timeZone ? { timeZone } : {}) })
    .catch((error: unknown) => {
      cache.delete(key);
      if (!isWearKitError(error, "REAUTHORIZATION_REQUIRED", "NOT_CONNECTED")) {
        console.error("[wearkit-cloud] insights failed:", error);
      }
      return null;
    });
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  cache.set(key, { expires: now + TTL_MS, insights });
  return insights;
}

/** Forgets an account's cached insights, for example after it disconnects. */
export function forgetInsights(accountId: string): void {
  for (const key of cache.keys()) if (key.startsWith(`${accountId}|`)) cache.delete(key);
}
