<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
  <img src="docs/images/hero-light.png" alt="An ASCII-art heart above the word WEARKIT" width="560">
</picture>

### Wearable health data for your app.

Steps, sleep, heart rate, HRV, and workouts from Fitbit and Pixel Watch, through the Google Health
API, in a few lines of TypeScript. Plus insights that turn those numbers into meaning.

[![npm](https://img.shields.io/npm/v/wearkit?color=c42338&label=npm)](https://www.npmjs.com/package/wearkit)
[![CI](https://github.com/aaryanved/Open-WearKit/actions/workflows/ci.yml/badge.svg)](https://github.com/aaryanved/Open-WearKit/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-1b2340)](LICENSE)
[![Node.js >= 22.12](https://img.shields.io/badge/node-%3E%3D22.12-1b2340)](https://nodejs.org)

[Quick start](#quick-start) · [Reading data](#reading-data) · [Insights](#insights) ·
[WearKit Cloud](#wearkit-cloud) · [CLI](#cli-reference) · [wearkit.bhalla.info](https://wearkit.bhalla.info)

</div>

```bash
npx wearkit init
```

```ts
import { createWearKitFromEnv } from "wearkit";

const user = createWearKitFromEnv().user(userId);

const today = await user.getDailySummary();
today.steps.value; // 9050
today.sleep.value?.minutesAsleep; // 413

const insights = await user.getInsights();
insights.readiness.value?.state; // "normal"
insights.sleepRegularity.value?.index; // 85
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.png">
  <img src="docs/images/dashboard-light.png" alt="The WearKit dashboard: daily metrics, seven-day charts, and nine insight tiles, showing sample data">
</picture>

## Two ways to use it

|                    | **The SDK** (`npm install wearkit`)                              | **[WearKit Cloud](#wearkit-cloud)** (hosted)                  |
| ------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------- |
| Best for           | Apps where many users connect their own wearables                | Your own data on your own site, scripts, or dashboards        |
| Google Cloud setup | Yours: a project and an OAuth client (app review past 100 users) | None: sign in with Google once                                |
| Where tokens live  | Your server, encrypted                                           | WearKit Cloud, encrypted                                      |
| How you read data  | `wearkit.user(id).getDailySummary()`                             | An API key: `createWearKitClient().getDailySummary()` or REST |
| Extras             | Route handlers, webhooks, mock mode, CLI                         | Dashboard, embeddable badges                                  |

Both give you the same normalized data and the same insights.

## Contents

- [Why WearKit](#why-wearkit)
- [Features](#features)
- [Quick start](#quick-start)
- [Reading data](#reading-data)
- [Insights](#insights)
- [Supported data](#supported-data)
- [WearKit Cloud](#wearkit-cloud)
- [Authentication](#authentication)
- [Framework integration](#framework-integration)
- [CLI reference](#cli-reference)
- [Configuration](#configuration)
- [Webhooks](#webhooks)
- [AI coding agents](#ai-coding-agents)
- [Security and privacy](#security-and-privacy)
- [Architecture](#architecture)
- [Development](#development) · [Roadmap](#roadmap) · [Contributing](#contributing) ·
  [License](#license)

## Why WearKit

People want apps that respond to how they slept, how active they were, and how their heart is doing.
The data already sits in their Google account, but getting it out properly takes far more than one
API call:

- **OAuth with restricted scopes.** Offline access, PKCE, CSRF-safe state, refresh tokens that
  expire after 7 days while your Google app is in testing, revocation, and users who grant only some
  permissions.
- **Secure token storage.** Long-lived credentials to health data must be encrypted and must never
  reach a browser.
- **Awkward data.** 64-bit integers as strings, physical versus local "civil" time, several data
  sources to de-duplicate, rollup range limits of 14 or 90 days, sleep stages, pagination.
- **Missing data everywhere.** A device that wasn't worn or hasn't synced must not look like zero.
- **Raw numbers aren't answers.** "HRV 42 ms" means nothing until you know the person's normal.

WearKit does this work once, in an open, tested library, and adds insights grounded in published
research.

## Features

- **Google Health API v4**, the successor to the Fitbit Web API, checked against Google's official
  documentation and discovery document.
- **The whole OAuth flow.** PKCE, encrypted expiring state, login-CSRF protection, consent only for
  the metrics you need, automatic token refresh, and revocation on disconnect.
- **Encrypted connections.** AES-256-GCM bound to each user, behind a three-method `TokenStore`
  that works with any database.
- **Eleven normalized metrics**, each with an explicit `available` / `no_data` / `not_authorized`
  status: steps, distance, active and total calories, Active Zone Minutes, heart rate, resting heart
  rate, HRV, sleep with stages, exercise, and VO2 max.
- **Ten insights.** Recovery, resting heart rate trend, training load, cardio fitness, sleep
  regularity, sleep schedule, sleep debt, daily heart rhythm, walking cadence, and step targets.
- **Ranges and time series.** Daily summaries for up to 90 days; heart rate, steps, distance, and
  calories at any interval.
- **Resilient requests.** Retries with backoff for rate limits and server errors, one refresh after
  a `401`, and stable error codes.
- **Ready-made routes** for Next.js and any Fetch API server, plus an adapter for Express and
  `node:http`.
- **Webhooks.** Google's handshake, secret check, and ECDSA signature verification.
- **Mock mode.** A Google-compatible fake backend with realistic synthetic data. No account needed.
- **`npx wearkit`.** `init` sets up your project, `doctor` diagnoses it, and `connect` and `summary`
  work from the terminal.
- **Built for AI coding agents**, with a guide and a skill shipped in the package.

The SDK has no runtime dependencies (the CLI uses one, `@clack/prompts`). Everything above is
covered by tests that need no network.

## Quick start

In an existing project:

```bash
npx wearkit init
```

`init` detects your framework and package manager, then:

1. installs `wearkit`;
2. generates a server module, API routes, and (for Next.js) a dashboard page;
3. adds `WEARKIT_*` variables to `.env.local` (or `.env`) with a fresh encryption key;
4. makes sure your env file and `.wearkit/` are git-ignored;
5. prints what's left to do.

It never overwrites existing files or env values. Without Google credentials it starts in **mock
mode**, so in a Next.js app you can open `http://localhost:3000/wearkit` and see a working dashboard
straight away.

**To use real data:**

1. Create a Google Cloud project with the Google Health API and an OAuth client
   ([Google's guide](https://developers.google.com/health/setup)). Register your callback URL, such
   as `http://localhost:3000/api/wearkit/callback`, as an authorized redirect URI.
2. Put the client ID and secret in your env file and set `WEARKIT_MOCK=false`.
3. Replace the placeholder `getUserId()` in the generated server module with your own auth.
4. Run `npx wearkit doctor`.

Prefer not to set up Google Cloud? Use [WearKit Cloud](#wearkit-cloud).

## Reading data

```ts
import { createWearKitFromEnv, isWearKitError } from "wearkit";

const wearkit = createWearKitFromEnv(); // reads WEARKIT_* variables
const user = wearkit.user(userId); // your app's ID for the signed-in user

// One day: today by default, or any YYYY-MM-DD date in the user's local time.
const today = await user.getDailySummary();
const day = await user.getDailySummary("2026-12-07");

// Up to 90 days, oldest first.
const week = await user.getDailySummaries({ start: "2026-12-01", end: "2026-12-07" });

// Sessions.
const nights = await user.getSleep({ start: "2026-12-01", end: "2026-12-07" });
const workouts = await user.getExercises({ start: "2026-12-01", end: "2026-12-07" });

// Time series, in windows of any size.
const heartRate = await user.getHeartRateSeries({
  start: "2026-12-07T00:00:00Z",
  end: "2026-12-08T00:00:00Z",
  intervalMinutes: 15,
}); // [{ start, end, averageBpm, minBpm, maxBpm }, ...]
const hourlySteps = await user.getTimeSeries("steps", { start, end, intervalMinutes: 60 });
```

### Every value says why it might be missing

```ts
switch (today.sleep.status) {
  case "available":
    console.log(`${today.sleep.value.minutesAsleep} minutes asleep`);
    break;
  case "no_data":
    console.log("No sleep recorded yet. The watch may not have synced.");
    break;
  case "not_authorized":
    console.log("The user didn't share sleep data.");
}
```

### Errors have stable codes

```ts
try {
  await user.getDailySummary();
} catch (error) {
  if (isWearKitError(error, "NOT_CONNECTED", "REAUTHORIZATION_REQUIRED")) {
    return redirect("/api/wearkit/connect");
  }
  throw error;
}
```

<details>
<summary>All error codes</summary>

| Code                                  | Meaning                                                                                        |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `NOT_CONNECTED`                       | The user hasn't connected an account                                                           |
| `REAUTHORIZATION_REQUIRED`            | Access was revoked or expired, or the encryption key changed                                   |
| `ACCOUNT_NOT_LINKED`                  | The Google account has no Google Health profile yet (the user must open the Google Health app) |
| `INSUFFICIENT_SCOPE`                  | A required permission wasn't granted                                                           |
| `OAUTH_DENIED`, `OAUTH_STATE_INVALID` | Consent was declined, or the callback failed validation                                        |
| `RATE_LIMITED`                        | Google's limit of 300 requests per minute per user, after retries                              |
| `INVALID_ARGUMENT`                    | A malformed date or a range that's too long                                                    |
| `CONFIG_INVALID`                      | Missing or malformed configuration                                                             |
| `PROVIDER_ERROR`, `NETWORK_ERROR`     | Google or the network failed                                                                   |

</details>

For data types WearKit doesn't normalize yet, `user.raw` is an authenticated Google Health API
client with the same retries and error handling.

## Insights

Raw numbers say what happened. Insights say what it means, by comparing a person with their own
last 60 days rather than with a population average.

```ts
const insights = await user.getInsights(); // or getInsights({ date, age, maxHeartRate })

const { readiness, sleepDebt } = insights;
if (readiness.status === "available") {
  readiness.value.state; // "low" | "normal" | "high"
  readiness.value.heartRateVariability?.state; // "below" | "within" | "above"
}
if (sleepDebt.status === "calibrating") {
  console.log(`Learning your normal: ${sleepDebt.daysAvailable} of ${sleepDebt.daysRequired} days`);
}
```

| Insight                 | What it tells you                                                       | Based on                                |
| ----------------------- | ----------------------------------------------------------------------- | --------------------------------------- |
| `readiness`             | Recovery: HRV, resting heart rate, and sleep against your normal ranges | HRV-guided training (Plews et al.; AIS) |
| `restingHeartRateAlert` | A sustained rise in resting heart rate, not just one noisy day          | CUSUM; smartwatch illness studies       |
| `trainingLoad`          | Fatigue, fitness, and form from your workouts' heart rate               | Banister's fitness-fatigue model, TRIMP |
| `cardioFitness`         | Google's VO2 max and how it changed over a month                        | Google's estimate                       |
| `sleepRegularity`       | How consistent your sleep and wake times are, from -100 to 100          | Sleep Regularity Index (Phillips 2017)  |
| `sleepTiming`           | Average bedtime and wake time, how much they vary, and social jetlag    | Wittmann et al. 2006                    |
| `sleepDebt`             | Sleep owed over the last 14 nights, against your own need               | Need estimated from free nights         |
| `heartRateRhythm`       | Your daily heart rate curve: average, swing, and when it peaks          | 24-hour cosinor fit                     |
| `cadence`               | Steps per minute, and minutes at a moderate or vigorous walking pace    | Tudor-Locke cadence thresholds          |
| `steps`                 | Daily steps against the evidence for your age (pass `age`)              | Paluch et al. 2022                      |

Each insight is `available`, `calibrating` (not enough history yet, with how many days it has and
needs), `no_data`, or `not_authorized`. `getInsights` reads about 60 days, so cache the result, or
call `computeInsights()` on data you already have, with no requests at all.

Insights are wellness information, not medical advice. **How each one is calculated, with sources:
[docs/insights.md](docs/insights.md).**

## Supported data

| Metric                 | `DailySummary` field   | Value                                        | Google data type               | Scope                             |
| ---------------------- | ---------------------- | -------------------------------------------- | ------------------------------ | --------------------------------- |
| Steps                  | `steps`                | count                                        | `steps`                        | `activity_and_fitness`            |
| Distance               | `distanceMeters`       | meters                                       | `distance`                     | `activity_and_fitness`            |
| Active calories        | `activeCaloriesKcal`   | kcal, excluding basal                        | `active-energy-burned`         | `activity_and_fitness`            |
| Total calories         | `totalCaloriesKcal`    | kcal, including basal                        | `total-calories`               | `activity_and_fitness`            |
| Active Zone Minutes    | `activeZoneMinutes`    | `{ total, fatBurn, cardio, peak }`           | `active-zone-minutes`          | `activity_and_fitness`            |
| Heart rate             | `heartRate`            | `{ averageBpm, minBpm, maxBpm }`             | `heart-rate`                   | `health_metrics_and_measurements` |
| Resting heart rate     | `restingHeartRateBpm`  | bpm                                          | `daily-resting-heart-rate`     | `health_metrics_and_measurements` |
| Heart rate variability | `heartRateVariability` | `{ averageMs, deepSleepMs }` (RMSSD)         | `daily-heart-rate-variability` | `health_metrics_and_measurements` |
| Sleep and stages       | `sleep`                | `SleepSession`                               | `sleep`                        | `sleep`                           |
| Exercise               | `exercises`            | `ExerciseSession[]`                          | `exercise`                     | `activity_and_fitness`            |
| Cardio fitness         | `vo2Max`               | `{ mlPerKgPerMin, fitnessLevel, estimated }` | `daily-vo2-max`                | `activity_and_fitness`            |

All scopes are read-only (`https://www.googleapis.com/auth/googlehealth.<scope>.readonly`), and
WearKit requests only the ones your metrics need.

- **Devices.** The Google Health API returns data from Fitbit trackers and Pixel Watch. Which metrics
  a device records depends on its sensors; Google lists Fitbit Air as compatible for steps, heart
  rate, sleep, and exercise. Fitbit Ace isn't supported by the API.
- **Freshness.** Data appears after the device syncs with the phone and Google, and Google publishes
  no latency guarantee. Today's values are partial and grow during the day. Sleep stages can arrive
  after the session itself (`isProcessed: false`).
- **Dates.** Daily values use the user's local calendar date. Sleep belongs to the day you wake up.
- **Sources.** By default WearKit reads Google's reconciled data from all sources, which can include
  a phone's step counts, and Google de-duplicates them. To read only wearable data, pass
  `dataSourceFamily: "google-wearables"`.

More detail, with sources: [docs/google-health-api.md](docs/google-health-api.md).

## WearKit Cloud

**Sign in with Google once, then use your own wearable data anywhere, with no Google Cloud setup.**
WearKit Cloud ([wearkit.bhalla.info](https://wearkit.bhalla.info), source in
[apps/cloud](apps/cloud)) holds your Google connection, shows your data and insights on a dashboard,
and gives you API keys and embeddable badges.

It's in early access. Google limits apps that haven't finished its verification to 100 people, so
accounts are by invitation for now: join the list on the site.

```ts
import { createWearKitClient } from "wearkit";

const wearkit = createWearKitClient({
  apiKey: process.env.WEARKIT_API_KEY, // create one on your dashboard
  baseUrl: "https://wearkit.bhalla.info",
});

const today = await wearkit.getDailySummary();
const insights = await wearkit.getInsights();
```

Or call the REST API from anything:

```bash
curl -H "Authorization: Bearer $WEARKIT_API_KEY" https://wearkit.bhalla.info/api/v1/summary
```

| Route                                              | Returns                                           |
| -------------------------------------------------- | ------------------------------------------------- |
| `GET /api/v1/me`                                   | The key's metrics and whether Google is connected |
| `GET /api/v1/summary?date=YYYY-MM-DD&tz=Area/City` | One day's summary (default: today in `tz`)        |
| `GET /api/v1/summaries?start=&end=`                | Daily summaries for up to 31 days                 |
| `GET /api/v1/sleep?start=&end=`                    | Sleep sessions (key needs `sleep`)                |
| `GET /api/v1/exercises?start=&end=`                | Workouts (key needs `exercise`)                   |
| `GET /api/v1/insights?date=&tz=`                   | Insights from the key's metrics                   |

Each key reads only the metrics you pick, can be revoked any time, and is limited to 60 requests a
minute. Keys are secret: use them on servers, in scripts, and in build steps. For public pages, use a
badge instead:

```html
<img src="https://wearkit.bhalla.info/b/pub_.../steps.svg" alt="Steps today" />
```

Want to host your own? [apps/cloud/README.md](apps/cloud/README.md) covers configuration and
deployment.

## Authentication

```
Browser                      Your server (WearKit routes)                  Google
   │  GET /api/wearkit/connect   │                                          │
   │────────────────────────────▶│ create encrypted state + PKCE           │
   │◀──── 302 + state cookie ────│                                          │
   │──────────────────────── consent screen ───────────────────────────────▶│
   │◀──────────── 302 /api/wearkit/callback?code&state ─────────────────────│
   │────────────────────────────▶│ check state, cookie, and signed-in user  │
   │                             │──── exchange code (PKCE) ───────────────▶│
   │                             │──── GET /v4/users/me/identity ──────────▶│
   │                             │ encrypt tokens → TokenStore              │
   │◀── 302 /your-page?wearkit=connected                                    │
```

- Users can decline some of the metrics you ask for; those report `not_authorized`.
- Access tokens refresh automatically. If Google rejects a refresh (access revoked, or a 7-day
  testing-mode token expired), WearKit deletes the connection and throws `REAUTHORIZATION_REQUIRED`.
- `wearkit.disconnect(userId)` revokes the grant at Google and deletes the stored tokens.
- Google Health API scopes are **restricted**: an unverified Google app can connect at most 100
  users, and serving more requires Google's app verification and a security assessment. This applies
  to any app, whatever library it uses.

## Framework integration

### Next.js (App Router)

`npx wearkit init` generates these files:

```ts
// app/api/wearkit/[...wearkit]/route.ts
import { createRouteHandlers } from "wearkit";
import { getUserId, getWearKit } from "@/lib/wearkit";

export const { GET, POST } = createRouteHandlers(getWearKit, {
  getUserId: () => getUserId(), // your session lookup
  afterConnectUrl: "/wearkit",
});
```

```tsx
// app/wearkit/page.tsx (server component)
export const dynamic = "force-dynamic";

export default async function Page() {
  const userId = getUserId();
  if (!userId) redirect("/login");
  if (!(await getWearKit().getConnection(userId))) {
    return <a href="/api/wearkit/connect">Connect Google Health</a>;
  }
  const today = await getWearKit().user(userId).getDailySummary();
  return <p>{today.steps.value ?? "No data yet"} steps</p>;
}
```

| Route                                                         | Purpose                                              |
| ------------------------------------------------------------- | ---------------------------------------------------- |
| `GET /api/wearkit/connect?metrics=steps,sleep&returnTo=/path` | Start the consent flow                               |
| `GET /api/wearkit/callback`                                   | OAuth redirect URI                                   |
| `GET /api/wearkit/status`                                     | `{ connected, connection, mock }`, never tokens      |
| `GET /api/wearkit/summary?date=YYYY-MM-DD`                    | Daily summary as JSON, for client-side rendering     |
| `POST /api/wearkit/disconnect`                                | Revoke and delete; same-origin only                  |
| `POST /api/wearkit/webhook`                                   | Google Health webhooks, when [configured](#webhooks) |

A complete app is in [examples/nextjs-dashboard](examples/nextjs-dashboard).

### Express and Node.js

```ts
import express from "express";
import { createRouteHandlers, getNodeRequest, toNodeHandler } from "wearkit";

const app = express();
// app.use strips the mount path from req.url; WearKit reads req.originalUrl.
app.use(
  "/api/wearkit",
  toNodeHandler(
    createRouteHandlers(getWearKit, {
      // getNodeRequest returns Express's req, with whatever your auth middleware attached.
      getUserId: (request) => (getNodeRequest(request) as express.Request).user?.id ?? null,
    }),
  ),
);
```

`toNodeHandler` also works with `node:http`. Behind a reverse proxy, pass `{ trustProxy: true }` so
redirect URLs use the public host.

### Other Fetch API frameworks

Hono, Remix, Bun, and Deno use the same `Request` and `Response` types, so the handlers mount
directly:

```ts
const { GET, POST } = createRouteHandlers(getWearKit, { getUserId });
app.on(["GET", "POST"], "/api/wearkit/*", (c) => (c.req.method === "POST" ? POST : GET)(c.req.raw));
```

### Scripts and the terminal

```bash
npx wearkit connect     # browser consent via a loopback redirect, http://localhost:8787/callback
npx wearkit summary --date 2026-12-07
```

## CLI reference

```
npx wearkit <command> [options]
```

| Command      | What it does                                                                     |
| ------------ | -------------------------------------------------------------------------------- |
| `init`       | Add WearKit to the current project: install, configure env, generate code        |
| `doctor`     | Check configuration: credentials, redirect URI, key, git-ignore, secret exposure |
| `connect`    | Connect a Google account from the terminal (stored encrypted in `.wearkit/`)     |
| `status`     | Show the terminal user's connection                                              |
| `summary`    | Print a daily summary (or a range) as JSON                                       |
| `disconnect` | Revoke access and delete the terminal user's tokens                              |
| `keygen`     | Print a new `WEARKIT_ENCRYPTION_KEY`                                             |

<details>
<summary>All options</summary>

| Option                       | Commands                                     | Description                                                           |
| ---------------------------- | -------------------------------------------- | --------------------------------------------------------------------- |
| `-y, --yes`                  | `init`                                       | Accept defaults, never prompt (automatic without a terminal or in CI) |
| `--metrics <list>`           | `init`                                       | Metrics to request, such as `steps,sleep,heartRate`                   |
| `--mock`, `--no-mock`        | all                                          | Use synthetic data, or real Google data                               |
| `--no-install`               | `init`                                       | Skip installing the package                                           |
| `--no-agents`                | `init`                                       | Don't update `AGENTS.md`/`CLAUDE.md` or install the skill             |
| `--force`                    | `init`                                       | Overwrite generated files                                             |
| `--json`                     | `init`, `doctor`                             | Machine-readable output                                               |
| `--user <id>`                | `connect`, `status`, `summary`, `disconnect` | User ID for terminal connections (default `local-user`)               |
| `--port <port>`, `--no-open` | `connect`                                    | Loopback port (default 8787); don't open a browser                    |
| `--date`, `--start`, `--end` | `summary`                                    | Day or range (`YYYY-MM-DD`)                                           |
| `--cwd <path>`               | all                                          | Run in another folder                                                 |

Exit codes: `0` success, `1` failure (including `doctor` findings), `2` usage error.

</details>

## Configuration

| Variable                       | Required     | Description                                                                       |
| ------------------------------ | ------------ | --------------------------------------------------------------------------------- |
| `WEARKIT_GOOGLE_CLIENT_ID`     | yes          | OAuth client ID (type "Web application")                                          |
| `WEARKIT_GOOGLE_CLIENT_SECRET` | yes          | OAuth client secret; server-side only                                             |
| `WEARKIT_GOOGLE_REDIRECT_URI`  | yes          | Callback URL registered on the OAuth client; `https` unless `localhost`           |
| `WEARKIT_ENCRYPTION_KEY`       | yes          | 32-byte key from `npx wearkit keygen`; changing it disconnects every user         |
| `WEARKIT_MOCK`                 | no           | `true` serves synthetic data; the variables above become optional                 |
| `WEARKIT_METRICS`              | no           | Comma-separated metrics to request (default: all)                                 |
| `WEARKIT_TIME_ZONE`            | no           | IANA time zone that defines "today" (default: the server's)                       |
| `WEARKIT_TOKEN_DIR`            | no           | Directory for the development file token store                                    |
| `WEARKIT_WEBHOOK_SECRET`       | for webhooks | Secret registered for your Google Health webhook subscriber                       |
| `WEARKIT_ALLOW_SINGLE_USER`    | no           | Lets the generated placeholder `getUserId()` run in production (single-user apps) |

Or configure in code:

```ts
import { createWearKit } from "wearkit";

const wearkit = createWearKit({
  google: { clientId, clientSecret, redirectUri },
  encryptionKey,
  tokenStore, // required in production
  metrics: ["steps", "sleep", "heartRate", "restingHeartRate"],
  timeZone: "America/New_York",
});
```

### Token storage

In development, connections are stored encrypted in `.wearkit/connections/`. In production, pass a
`TokenStore` backed by your database. It only ever receives encrypted strings:

<details>
<summary>A token store in a few lines (Prisma)</summary>

```ts
const tokenStore: TokenStore = {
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
```

</details>

## Webhooks

The Google Health API can notify your server when a user's data changes. Notifications say what
changed (user, data type, time range), not the data itself, and Google delivers them on a best-effort
basis.

```ts
createRouteHandlers(getWearKit, {
  getUserId,
  webhook: {
    secret: process.env.WEARKIT_WEBHOOK_SECRET!, // registered as "Bearer <secret>"
    onNotifications: async (notifications) => {
      for (const n of notifications)
        await queue.add({ healthUserId: n.healthUserId, dataType: n.dataType });
    },
  },
});
```

WearKit answers Google's verification handshake, checks the `Authorization` secret, verifies the
ECDSA P-256 signature against Google's published keys, and responds `204`. Match `healthUserId` to
`Connection.healthUserId` to find your user. Subscribers are created per Google Cloud project; see
[Google's webhook guide](https://developers.google.com/health/webhooks).

## AI coding agents

WearKit is built so an agent can integrate it correctly on the first try:

- `npx wearkit init --yes` and `npx wearkit doctor --json` run unattended with machine-readable
  output.
- The package ships [AGENTS.md](packages/wearkit/AGENTS.md), a self-contained guide to setup, the
  data API, insights, errors, and security rules, at `node_modules/wearkit/AGENTS.md`.
- `init` points your `AGENTS.md` or `CLAUDE.md` at that guide, and installs a
  [Claude Code skill](packages/wearkit/skills/wearkit/SKILL.md) when your project has a `.claude/`
  folder.
- Mock mode lets an agent build and test a feature before any credentials exist.

Try: _"Integrate my Fitbit data into this Next.js app and build a dashboard with my steps, sleep,
heart rate, and recovery."_

## Security and privacy

- **Server-side only.** Client secrets and tokens never reach a browser, and the routes return no
  tokens. `doctor` flags `NEXT_PUBLIC_*` variables that would expose secrets, and client components
  that import WearKit.
- **Encrypted at rest.** Connections are sealed with AES-256-GCM, using a key derived from
  `WEARKIT_ENCRYPTION_KEY` and bound to the user ID.
- **OAuth hardening.** PKCE, encrypted expiring state, a state cookie scoped to the routes, a check
  that the signed-in user started the flow, same-site-only return paths, and same-origin checks on
  disconnect.
- **Least privilege.** Read-only scopes, only for the metrics you configure.
- **No data retention.** The SDK stores tokens, not health data, and has no telemetry. Insights are
  computed in your process.
- **Safe defaults.** Generated code refuses to run in production with the placeholder user lookup.

Details: [docs/privacy.md](docs/privacy.md). To report a vulnerability, see
[SECURITY.md](SECURITY.md). You remain responsible for your app's privacy policy, Google's
[API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
and the health-data laws that apply to you.

## Architecture

```
packages/wearkit/            the npm package: SDK and CLI
  src/wearkit.ts             client, OAuth flow, connections, token refresh
  src/user.ts                normalized data access
  src/insights/              insights: recovery, load, sleep, heart rhythm, activity
  src/google/                Google Health API v4: OAuth, REST client, types, normalization
  src/client.ts              WearKit Cloud client (API keys)
  src/routes.ts, node.ts     Fetch API route handlers and the Node adapter
  src/webhooks.ts            webhook verification
  src/mock/                  Google-compatible mock backend
  src/cli/                   npx wearkit
apps/cloud/                  WearKit Cloud (Next.js)
examples/nextjs-dashboard/   the app `init` generates, built in CI
docs/                        architecture, Google Health API notes, insights, privacy
```

The design decisions and the reasons behind them: [docs/architecture.md](docs/architecture.md).

## Development

Requires Node.js 22.12+ and pnpm 10 (`corepack enable`).

```bash
git clone https://github.com/aaryanved/Open-WearKit.git
cd Open-WearKit
pnpm install
pnpm check   # format, build, lint, type check, tests
```

The tests need no network or Google account. See [CONTRIBUTING.md](CONTRIBUTING.md) for the full
workflow.

## Roadmap

**Done**

- Published on npm
- Google Health API v4: OAuth, token refresh, revocation, identity and account-linking checks
- Eleven normalized metrics, sessions, and time series; the ten a Fitbit Air records are verified
  against a live Google account
- Ten insights grounded in published research
- Encrypted token storage with a pluggable store
- Route handlers for Next.js and Fetch API servers, and a Node.js adapter
- Webhook verification and mock mode
- CLI: `init`, `doctor`, `connect`, `status`, `summary`, `disconnect`, `keygen`
- WearKit Cloud: Google sign-in, dashboard, API keys, badges
- Agent guide and skill, and a Next.js example app

**Next**

- Ready-made token stores for common databases
- More metrics already in the API: SpO2, respiratory rate, weight
- Google app verification, so WearKit Cloud can open to everyone

**Exploring.** Ideas, not commitments: more frameworks in `init`, a Python SDK, an MCP server, and
other providers such as Apple Health, Garmin, Oura, and WHOOP.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md) first.

## License

WearKit is licensed under the [Apache License 2.0](LICENSE). You can use, modify, and distribute it,
including commercially, as long as you keep the license and notices. Contributors grant a patent
license for their contributions.

## Acknowledgements

- Health data comes from the [Google Health API](https://developers.google.com/health/). Google,
  Fitbit, and Pixel are trademarks of Google LLC. WearKit is an independent project, not affiliated
  with or endorsed by Google.
- The CLI's interactive prompts use [@clack/prompts](https://github.com/bombshell-dev/clack).
- The Code of Conduct is adapted from the [Contributor Covenant](https://www.contributor-covenant.org/).
