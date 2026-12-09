# WearKit: guide for AI coding agents

WearKit reads a user's wearable health data (Fitbit devices, Pixel Watch) from the **Google Health
API** and returns typed, normalized values. Use this guide to integrate it into an existing project.
Everything below describes the current release; don't assume features that aren't listed.

## 1. Set up the project

Run from the project root. The flags make the command non-interactive:

```bash
npx wearkit init --yes                 # all metrics, mock data if no credentials are set
npx wearkit init --yes --metrics steps,sleep,heartRate,restingHeartRate
npx wearkit doctor --json              # verify; exit code 1 if anything fails
```

`init` detects Next.js (App Router), Express, or plain Node.js, installs `wearkit`, writes the files
below, adds `WEARKIT_*` variables to `.env.local` (Next.js) or `.env` with a generated encryption key,
and git-ignores secrets. It never overwrites existing files or env values (`--force` overwrites files).

| Framework | Generated files                                                                                                             |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| Next.js   | `lib/wearkit.ts` (server client + `getUserId`), `app/api/wearkit/[...wearkit]/route.ts`, `app/wearkit/page.tsx` (dashboard) |
| Express   | `wearkit.ts`, `wearkit-routes.ts` (mount with `app.use("/api/wearkit", wearkitRoutes)`)                                     |
| Node.js   | `wearkit.ts`, `wearkit-example.ts`                                                                                          |

Paths are under `src/` when the project uses it. JavaScript projects get `.js`/`.mjs` files.

**Mock mode.** `WEARKIT_MOCK=true` serves deterministic synthetic data through the same code paths,
with no Google account or network access. Use it to build and test UI before credentials exist.
Clearly label mock data in anything a user sees.

## 2. Required follow-ups

1. **Replace `getUserId()`** in the generated server module with the app's real session lookup
   (NextAuth `auth()`, Clerk `auth()`, etc.). It must return the signed-in user's stable ID or `null`.
   As generated it returns `"local-user"` for everyone and throws in production unless
   `WEARKIT_ALLOW_SINGLE_USER=true`.
2. **Production token storage.** The default store writes to `.wearkit/` on disk, which doesn't work
   on serverless hosts. Pass a database-backed `tokenStore` (see section 5).
3. **Credentials** come from the project owner: `WEARKIT_GOOGLE_CLIENT_ID`,
   `WEARKIT_GOOGLE_CLIENT_SECRET`, `WEARKIT_GOOGLE_REDIRECT_URI`. Never invent or hard-code them. The
   redirect URI must be registered on the OAuth client in Google Cloud.

## 3. Read data

```ts
import { getUserId, getWearKit } from "@/lib/wearkit"; // the generated server module

const user = getWearKit().user(userId);

const today = await user.getDailySummary(); // today in WEARKIT_TIME_ZONE / server zone
const day = await user.getDailySummary("2026-12-07"); // YYYY-MM-DD, the user's local date
const week = await user.getDailySummaries({ start: "2026-12-01", end: "2026-12-07" }); // ≤ 90 days
const nights = await user.getSleep({ start: "2026-12-01", end: "2026-12-07" });
const workouts = await user.getExercises({ start: "2026-12-01", end: "2026-12-07" });
const hr = await user.getHeartRateSeries({
  start: "2026-12-07T00:00:00Z",
  end: "2026-12-08T00:00:00Z",
  intervalMinutes: 15,
}); // ≤ 14 days
const steps = await user.getTimeSeries("steps", { start, end, intervalMinutes: 60 }); // steps | distance | activeCalories, ≤ 90 days
const insights = await user.getInsights({ date, age }); // derived insights; ~15 requests, cache it
```

### Insights

`getInsights()` returns derived insights that compare the user with their own last 60 days:
`readiness` (`state`: `"low" | "normal" | "high"`, with HRV, resting heart rate, and sleep parts),
`restingHeartRateAlert` (`level`: `"none" | "watch" | "alert"`), `trainingLoad` (`acuteLoad`,
`chronicLoad`, `form`, `status`), `cardioFitness`, `sleepRegularity` (`index`, -100 to 100),
`sleepTiming`, `sleepDebt`, `heartRateRhythm`, `cadence`, and `steps` (only with `age`). Each is an
`InsightResult`: `available`, `calibrating` (with `daysAvailable` and `daysRequired`), `no_data`, or
`not_authorized`. Show `calibrating` as "learning your normal", not as an error. Present insights as
wellness information, never as a diagnosis. `computeInsights({ days, ... })` computes them from
data you already fetched. Methods: https://github.com/aaryanved/Open-WearKit/blob/main/docs/insights.md

### Every metric has a status

```ts
type MetricResult<T> =
  | { status: "available"; value: T }
  | { status: "no_data"; value: null } // granted, but nothing recorded/synced for that day
  | { status: "not_authorized"; value: null }; // the user didn't grant this permission
```

Render all three states. Never show `no_data` as `0`.

### `DailySummary` fields

| Field                  | Value type                                           | Unit                    |
| ---------------------- | ---------------------------------------------------- | ----------------------- |
| `date`                 | `string`                                             | `YYYY-MM-DD`            |
| `steps`                | `number`                                             | steps                   |
| `distanceMeters`       | `number`                                             | meters                  |
| `activeCaloriesKcal`   | `number`                                             | kcal, excluding basal   |
| `totalCaloriesKcal`    | `number`                                             | kcal, including basal   |
| `activeZoneMinutes`    | `{ total, fatBurn, cardio, peak }`                   | minutes                 |
| `heartRate`            | `{ averageBpm, minBpm, maxBpm }`                     | bpm                     |
| `restingHeartRateBpm`  | `number`                                             | bpm                     |
| `heartRateVariability` | `{ averageMs, deepSleepMs \| null }`                 | ms (RMSSD during sleep) |
| `sleep`                | `SleepSession` (the main sleep that ended on `date`) | see below               |
| `exercises`            | `ExerciseSession[]` that started on `date`           | see below               |
| `vo2Max`               | `{ mlPerKgPerMin, fitnessLevel \| null, estimated }` | Google's VO2 max        |

`SleepSession`: `start`, `end` (RFC 3339), `date`, `type` (`"stages"` \| `"classic"` \| `"unknown"`),
`isMainSleep`, `isNap`, `isProcessed`, `minutesAsleep`, `minutesAwake`, `minutesInBed`,
`minutesToFallAsleep`, `stageMinutes` (`{ awake?, light?, deep?, rem?, asleep?, restless? }`),
`stages` (`{ stage, start, end }[]`). Numeric summary fields can be `null`.

`ExerciseSession`: `type` (Google enum such as `"RUNNING"`), `name`, `start`, `end`, `date`,
`durationSeconds`, and nullable `activeDurationSeconds`, `caloriesKcal`, `distanceMeters`, `steps`,
`averageHeartRateBpm`, `activeZoneMinutes`.

Other Google data types: `user.raw` is an authenticated client (`listDataPoints`,
`reconcileDataPoints`, `rollUp`, `dailyRollUp`, `request`). Check the Google Health API docs before
using a data type: https://developers.google.com/health/data-types

## 4. Patterns

**Next.js server component** (preferred: data never passes through the browser as tokens):

```tsx
export const dynamic = "force-dynamic"; // per-user data must not be cached

export default async function Page() {
  const userId = getUserId();
  if (!userId) redirect("/login");
  const wearkit = getWearKit();
  if (!(await wearkit.getConnection(userId))) return <a href="/api/wearkit/connect">Connect</a>;
  const today = await wearkit.user(userId).getDailySummary();
  return <Steps value={today.steps.value} status={today.steps.status} />;
}
```

**Client components** must not import `wearkit` or the server module. Pass plain data as props, or
fetch the built-in JSON route: `fetch("/api/wearkit/summary?date=2026-12-07")` (same-origin,
cookie-authenticated by your app's session). `GET /api/wearkit/status` returns
`{ connected, connection, mock }` with no tokens.

**Routes** (from `createRouteHandlers`): `GET /api/wearkit/connect[?metrics=steps,sleep&returnTo=/path]`
redirects to Google; after consent the user returns to `returnTo` (default: `afterConnectUrl`) with
`?wearkit=connected` or `?wearkit_error=<CODE>`. `POST /api/wearkit/disconnect` revokes and deletes.
Link to connect with a plain `<a href>`, not `fetch`: it's a full-page redirect.

**Scripts and quick checks** (no web app needed):

```bash
npx wearkit connect          # loopback OAuth on http://localhost:8787/callback (must be registered)
npx wearkit summary --date 2026-12-07
npx wearkit summary --mock   # synthetic data
```

## 5. Production token store

```ts
import { createWearKitFromEnv, type TokenStore } from "wearkit";

const tokenStore: TokenStore = {
  // Values are already encrypted by WearKit. Store them as opaque text keyed by your user ID.
  get: async (userId) =>
    (await db.wearkitConnection.findUnique({ where: { userId } }))?.value ?? null,
  set: async (userId, value) => {
    await db.wearkitConnection.upsert({
      where: { userId },
      create: { userId, value },
      update: { value },
    });
  },
  delete: async (userId) => {
    await db.wearkitConnection.deleteMany({ where: { userId } });
  },
};

export const getWearKit = () => (instance ??= createWearKitFromEnv({ tokenStore }));
```

## 6. Errors

All intentional errors are `WearKitError` with a stable `code`. Use `isWearKitError(error, ...codes)`.

| Code                                  | Meaning                                                                                            | What to do                                                                     |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `NOT_CONNECTED`                       | User never connected                                                                               | Show a connect link                                                            |
| `REAUTHORIZATION_REQUIRED`            | Access revoked, refresh token expired (7 days in Google "Testing" mode), or encryption key changed | Show a reconnect link                                                          |
| `ACCOUNT_NOT_LINKED`                  | Google account has no Google Health profile                                                        | Ask the user to sign in to the Google Health app; `details.signupUrl` may help |
| `INSUFFICIENT_SCOPE`                  | Permission not granted                                                                             | Reconnect requesting the metric                                                |
| `OAUTH_DENIED`, `OAUTH_STATE_INVALID` | Consent declined, or callback failed validation                                                    | Let the user retry                                                             |
| `RATE_LIMITED`                        | Over 300 requests/minute for a user (after automatic retries)                                      | Back off; cache results                                                        |
| `INVALID_ARGUMENT`                    | Bad date, range too long                                                                           | Fix the call                                                                   |
| `CONFIG_INVALID`                      | Missing or malformed configuration                                                                 | Run `npx wearkit doctor`                                                       |
| `PROVIDER_ERROR`, `NETWORK_ERROR`     | Google or network failure                                                                          | Retry later                                                                    |

## 7. Rules

- Use WearKit only on the server: server components, route handlers, server actions, API servers.
- Never log, return, or store tokens yourself; WearKit encrypts them in the token store.
- Never put `WEARKIT_*` values in `NEXT_PUBLIC_*` (or any client-exposed) variables.
- Don't cache per-user health data in shared caches; use `dynamic = "force-dynamic"` in Next.js.
- Don't describe data as real-time. Devices sync to Google periodically; webhooks are best effort.
- Request only the metrics the app uses (`WEARKIT_METRICS` or `?metrics=`).
- Health data is sensitive: don't send it to third parties or analytics without the user's consent.

## 8. Limits to know

- Google Health API scopes are "Restricted": unverified apps are limited to 100 users; more requires
  Google's verification and a security assessment.
- In Google's "Testing" publishing status, refresh tokens expire after 7 days.
- Daily summaries: at most 90 days per call. Heart rate series: at most 14 days.
- Supported devices: Fitbit trackers and Pixel Watch (not Fitbit Ace). The legacy Fitbit Web API was
  turned off on 2026-11-02; WearKit uses only the Google Health API v4.
