#!/usr/bin/env node
// Checks a running WearKit Cloud over HTTP with a real API key: every /api/v1 route through the
// published SDK client, plus the error cases. Prints pass or fail and counts, never health values.
// Usage: WEARKIT_API_URL=https://... WEARKIT_API_KEY=wk_... pnpm --filter wearkit-cloud smoke
// Optional: WEARKIT_TIME_ZONE=Area/City (defaults to this machine's time zone).
import { createWearKitClient, isWearKitError, today } from "wearkit";

const baseUrl = process.env.WEARKIT_API_URL?.replace(/\/+$/, "");
const apiKey = process.env.WEARKIT_API_KEY;
if (!baseUrl || !apiKey) {
  process.stderr.write("Set WEARKIT_API_URL and WEARKIT_API_KEY.\n");
  process.exit(2);
}
const timeZone = process.env.WEARKIT_TIME_ZONE ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
const client = createWearKitClient({ apiKey, baseUrl, timeZone });
const SUMMARY_FIELDS = [
  "steps",
  "distanceMeters",
  "activeCaloriesKcal",
  "totalCaloriesKcal",
  "activeZoneMinutes",
  "heartRate",
  "restingHeartRateBpm",
  "heartRateVariability",
  "sleep",
  "exercises",
  "vo2Max",
];
const STATUSES = new Set(["available", "no_data", "not_authorized"]);

let failures = 0;
async function check(name, run) {
  try {
    const note = await run();
    process.stdout.write(`pass  ${name}${note ? `  (${note})` : ""}\n`);
  } catch (error) {
    failures++;
    process.stdout.write(`FAIL  ${name}: ${error instanceof Error ? error.message : error}\n`);
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
function addDays(date, days) {
  const time = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}
async function raw(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, init);
  const body = await response.json().catch(() => null);
  return { response, body };
}
async function expectError(run, code, status) {
  try {
    await run();
  } catch (error) {
    expect(isWearKitError(error), `expected a WearKitError, got ${error}`);
    expect(error.code === code, `expected ${code}, got ${error.code}`);
    const got = error.details?.httpStatus;
    expect(got === status, `expected HTTP ${status}, got ${got}`);
    return `${code}, HTTP ${status}`;
  }
  throw new Error(`expected ${code}, but the request succeeded`);
}
function checkSummary(summary, date) {
  expect(summary && summary.date === date, `expected date ${date}, got ${summary?.date}`);
  for (const field of SUMMARY_FIELDS) {
    expect(STATUSES.has(summary[field]?.status), `${field} has no valid status`);
  }
  return SUMMARY_FIELDS.filter((field) => summary[field].status === "available").length;
}

const auth = { authorization: `Bearer ${apiKey}` };
const end = today(timeZone);
const week = { start: addDays(end, -6), end };
let info;

process.stdout.write(`WearKit Cloud smoke test: ${baseUrl}, today is ${end} in ${timeZone}\n\n`);

await check("no key is rejected", async () => {
  const { response, body } = await raw("/api/v1/me");
  expect(response.status === 401, `HTTP ${response.status}`);
  expect(body?.error?.code === "UNAUTHENTICATED", `code ${body?.error?.code}`);
  expect(response.headers.get("cache-control") === "no-store", "errors must not be cached");
});
await check("an invalid key is rejected", () =>
  expectError(
    () => createWearKitClient({ apiKey: "wk_invalid", baseUrl }).me(),
    "CONFIG_INVALID",
    401,
  ),
);
await check("POST is refused", async () => {
  const { response } = await raw("/api/v1/me", { method: "POST", headers: auth });
  expect(response.status === 405, `HTTP ${response.status}`);
});
await check("unknown routes return 404", async () => {
  const { response, body } = await raw("/api/v1/nope", { headers: auth });
  expect(response.status === 404 && body?.error?.code === "NOT_FOUND", `HTTP ${response.status}`);
});

await check("me", async () => {
  info = await client.me();
  expect(Array.isArray(info.metrics) && info.metrics.length > 0, "the key has no metrics");
  expect(info.connected, "the account's Google connection is not active");
  return `${info.metrics.length} metrics, connected`;
});
await check("today's summary in the caller's time zone", async () => {
  const count = checkSummary(await client.getDailySummary(), end);
  return `${count} of ${SUMMARY_FIELDS.length} available`;
});
await check("a client without a time zone uses this machine's", async () => {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const summary = await createWearKitClient({ apiKey, baseUrl }).getDailySummary();
  expect(summary.date === today(local), `got ${summary.date}, expected ${today(local)} (${local})`);
});
await check("a summary for a given date", async () => {
  const date = addDays(end, -1);
  const count = checkSummary(await client.getDailySummary(date), date);
  return `${date}: ${count} of ${SUMMARY_FIELDS.length} available`;
});
await check("seven daily summaries, oldest first", async () => {
  const days = await client.getDailySummaries(week);
  expect(days.length === 7, `got ${days.length} days`);
  days.forEach((day, index) => checkSummary(day, addDays(week.start, index)));
  const withSteps = days.filter((day) => day.steps.status === "available").length;
  return `${withSteps} of 7 days have steps`;
});
await check("sleep for the week", async () => {
  if (!info?.metrics.includes("sleep")) {
    return expectError(() => client.getSleep(week), "INSUFFICIENT_SCOPE", 403);
  }
  const sessions = await client.getSleep(week);
  expect(Array.isArray(sessions), "not a list");
  for (const session of sessions) {
    expect(Date.parse(session.start) < Date.parse(session.end), "a session ends before it starts");
  }
  return `${sessions.length} sessions`;
});
await check("exercises for the week", async () => {
  if (!info?.metrics.includes("exercise")) {
    return expectError(() => client.getExercises(week), "INSUFFICIENT_SCOPE", 403);
  }
  const sessions = await client.getExercises(week);
  expect(Array.isArray(sessions), "not a list");
  return `${sessions.length} sessions`;
});
await check("insights for today", async () => {
  const insights = await client.getInsights();
  expect(insights.date === end, `expected date ${end}, got ${insights.date}`);
  const kinds = new Set(["available", "calibrating", "no_data", "not_authorized"]);
  const entries = Object.entries(insights).filter(([key, value]) => key !== "date" && value);
  for (const [key, value] of entries) {
    expect(kinds.has(value.status), `${key} has no valid status`);
  }
  const ready = entries.filter(([, value]) => value.status === "available").length;
  return `${ready} of ${entries.length} available`;
});
await check("more than 31 days is refused", () =>
  expectError(
    () => client.getDailySummaries({ start: addDays(end, -31), end }),
    "INVALID_ARGUMENT",
    400,
  ),
);
await check("an invalid date is refused", () =>
  expectError(() => client.getDailySummary("2026-13-45"), "INVALID_ARGUMENT", 400),
);
await check("a range that ends before it starts is refused", () =>
  expectError(
    () => client.getDailySummaries({ start: end, end: addDays(end, -3) }),
    "INVALID_ARGUMENT",
    400,
  ),
);
await check("successful responses are private and short-lived", async () => {
  const { response } = await raw("/api/v1/me", { headers: auth });
  const cacheControl = response.headers.get("cache-control") ?? "";
  expect(cacheControl.includes("private"), `cache-control is "${cacheControl}"`);
  expect(response.headers.get("content-type")?.includes("application/json"), "not JSON");
});

process.stdout.write(`\n${failures === 0 ? "All checks passed." : `${failures} failed.`}\n`);
process.exit(failures === 0 ? 0 : 1);
