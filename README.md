# WearKit

**Wearable health data for your app.** A TypeScript SDK and `npx` CLI that connect your users' Fitbit
and Pixel Watch data through the Google Health API, with OAuth, encrypted token storage, and
normalized metrics handled for you.

[![CI](https://github.com/aaryanved/Open-WearKit/actions/workflows/ci.yml/badge.svg)](https://github.com/aaryanved/Open-WearKit/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
![Node.js >= 22.12](https://img.shields.io/badge/node-%3E%3D22.12-339933)
![Status: pre-release](https://img.shields.io/badge/status-pre--release-orange)

```bash
npx wearkit init
```

```ts
const today = await wearkit.user(userId).getDailySummary();

today.steps.value; // 8412
today.sleep.value?.minutesAsleep; // 437
today.restingHeartRateBpm.value; // 58
```

> **Project status: pre-release.** WearKit is not on npm yet. The SDK, CLI, and example app are
> complete, and on 2026-12-08 all ten metrics were verified against a live Google account with a
> Fitbit Air. Until the first release, [use WearKit from source](#using-wearkit-from-source).

## WearKit Cloud (in development)

The goal: sign in with Google once, then use your own wearable data anywhere, with **no Google
Cloud setup of your own**. WearKit Cloud ([apps/cloud](apps/cloud)) holds the Google connection; you
get a personal API key and embeddable badges:

```ts
import { createWearKitClient } from "wearkit";

const wearkit = createWearKitClient({ apiKey: process.env.WEARKIT_API_KEY });
const today = await wearkit.getDailySummary();
const insights = await wearkit.getInsights(); // recovery, training load, sleep regularity, ...
```

```html
<img src="https://<wearkit-cloud>/b/pub_.../steps.svg" alt="Steps today" />
```

It runs and is tested locally, but isn't hosted publicly yet ([setup and deploy guide](apps/cloud/README.md)).
Until then, the SDK below works with your own Google credentials.

## Contents

- [Why WearKit](#why-wearkit)
- [Features](#features)
- [Quick start](#quick-start)
- [Reading data](#reading-data)
- [Supported data](#supported-data)
- [Insights](#insights)
- [Authentication](#authentication)
- [Framework integration](#framework-integration)
- [CLI reference](#cli-reference)
- [Configuration](#configuration)
- [Webhooks](#webhooks)
- [AI coding agents](#ai-coding-agents)
- [Architecture](#architecture)
- [Security and privacy](#security-and-privacy)
- [Development](#development)
- [Roadmap](#roadmap)
- [Contributing](#contributing) · [License](#license) · [Acknowledgements](#acknowledgements)

## Why WearKit

People want apps that respond to how they slept, how active they were, and how their heart is doing.
The data already sits in their Google account, but integrating it takes far more than one API call:

- **OAuth with restricted scopes**: offline access, PKCE, CSRF-safe state, refresh tokens that expire
  after 7 days while your Google app is in testing, revocation, and users who grant only some
  permissions.
- **Secure token storage**: long-lived credentials to health data must be encrypted and never reach a
  browser.
- **Awkward data**: 64-bit integers as strings, physical versus local "civil" time, multiple data
  sources to de-duplicate, rollup range limits of 14 or 90 days, sleep stages, pagination.
- **Missing data everywhere**: a device that wasn't worn or hasn't synced must not show up as zero.

WearKit does this work once, in an open, tested library.

**WearKit is** developer infrastructure: a server-side SDK, a setup CLI, and guidance for AI coding
agents.

**WearKit is not** a fitness app, a hosted service, or a data store. It doesn't keep health data, has
no servers, and sends nothing anywhere except Google.

## Features

Everything listed here is implemented and covered by tests.

- **Google Health API v4** integration (the successor of the Fitbit Web API), verified against the
  official documentation and discovery document.
- **Complete OAuth flow**: PKCE, encrypted expiring state, login-CSRF protection, consent for only
  the metrics you need, automatic token refresh, revocation on disconnect.
- **Encrypted connections**: AES-256-GCM, bound to each user, behind a three-method `TokenStore`
  interface that works with any database.
- **Normalized metrics**: steps, distance, active and total calories, Active Zone Minutes, heart
  rate, resting heart rate, HRV, sleep with stages, and exercise sessions, each with an explicit
  `available` / `no_data` / `not_authorized` status.
- **Daily summaries, ranges up to 90 days, and time series** (heart rate, steps, distance, active
  calories) at any interval.
- **Resilient requests**: retries with backoff for rate limits and server errors, one refresh after
  `401`, and clear error codes.
- **Ready-made routes** for connect, callback, status, summary, and disconnect, for Next.js and any
  Fetch API server, plus an adapter for Express and `node:http`.
- **Webhook verification**: Google's endpoint handshake, secret check, and ECDSA signature check.
- **Mock mode**: a Google-compatible fake backend with deterministic synthetic data, no account
  needed.
- **`npx wearkit` CLI**: `init` sets up a Next.js, Express, or Node.js project; `doctor` diagnoses
  configuration; `connect` and `summary` work from the terminal.
- **AI agent support**: an agent guide and skill shipped with the package.

## Quick start

In an existing project:

```bash
npx wearkit init
```

`init` detects your framework and package manager, then:

1. installs `wearkit`;
2. generates a server module, API routes, and (for Next.js) a dashboard page;
3. adds `WEARKIT_*` variables to `.env.local` (or `.env`) with a freshly generated encryption key;
4. makes sure your env file and `.wearkit/` are git-ignored;
5. prints the remaining steps.

It never overwrites existing files or env values. Without Google credentials it starts in **mock
mode**, so in a Next.js app you can open `http://localhost:3000/wearkit` and see a working
dashboard right away.

To use real data:

1. Set up a Google Cloud project with the Google Health API and an OAuth client
   ([guide](https://developers.google.com/health/setup)), and register your callback URL, such as
   `http://localhost:3000/api/wearkit/callback`, as an authorized redirect URI.
2. Put the client ID and secret in your env file and set `WEARKIT_MOCK=false`.
3. Replace the placeholder `getUserId()` in the generated server module with your auth.
4. Run `npx wearkit doctor`.

### Using WearKit from source

Until the first npm release:

```bash
git clone https://github.com/aaryanved/Open-WearKit.git
cd Open-WearKit && pnpm install && pnpm build

# in your project
WEARKIT_INSTALL_SPEC=file:/path/to/Open-WearKit/packages/wearkit \
  npx /path/to/Open-WearKit/packages/wearkit init
```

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
const totalSteps = week.reduce((sum, d) => sum + (d.steps.value ?? 0), 0);

// Sessions.
const nights = await user.getSleep({ start: "2026-12-01", end: "2026-12-07" });
const workouts = await user.getExercises({ start: "2026-12-01", end: "2026-12-07" });

// Time series, aggregated into windows.
const heartRate = await user.getHeartRateSeries({
  start: "2026-12-07T00:00:00Z",
  end: "2026-12-08T00:00:00Z",
  intervalMinutes: 15,
}); // [{ start, end, averageBpm, minBpm, maxBpm }, ...]
const hourlySteps = await user.getTimeSeries("steps", { start, end, intervalMinutes: 60 });
```

Every metric tells you why a value is missing:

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

Errors are `WearKitError`s with stable codes:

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

| Code                                  | Meaning                                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `NOT_CONNECTED`                       | The user hasn't connected an account                                                                       |
| `REAUTHORIZATION_REQUIRED`            | Access was revoked or expired, or the encryption key changed                                               |
| `ACCOUNT_NOT_LINKED`                  | The Google account has no Google Health profile yet (the user must sign in to the Google Health app first) |
| `INSUFFICIENT_SCOPE`                  | A required permission wasn't granted                                                                       |
| `OAUTH_DENIED`, `OAUTH_STATE_INVALID` | Consent was declined, or the callback failed validation                                                    |
| `RATE_LIMITED`                        | Google's limit of 300 requests per minute per user, after retries                                          |
| `INVALID_ARGUMENT`                    | A malformed date or a range that's too long                                                                |
| `CONFIG_INVALID`                      | Missing or malformed configuration                                                                         |
| `PROVIDER_ERROR`, `NETWORK_ERROR`     | Google or the network failed                                                                               |

For data types WearKit doesn't normalize yet, `user.raw` is an authenticated Google Health API client
with the same retries and error handling.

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
WearKit requests only those needed for the metrics you configure.

**Devices.** The Google Health API returns data from Fitbit trackers and Pixel Watch; Google lists
Fitbit Air as compatible for steps, heart rate, sleep, and exercise. Which metrics a given device
records depends on its sensors. Fitbit Ace isn't supported by the API.

**Freshness.** Data appears after the device syncs with the user's phone and Google. Google publishes
no latency guarantee, so WearKit doesn't describe data as real-time. Today's values are partial and
grow during the day. Sleep stages can arrive after the session itself (`isProcessed: false`).

**Dates.** Daily values use the user's local calendar date. Sleep belongs to the date you wake up.

**Sources.** By default, WearKit reads Google's reconciled data from all sources, which can include
a phone's step counts (for example from Apple Health through the Fitbit app) alongside the
wearable's. Google de-duplicates them in rollups. To read only wearable data, pass
`dataSourceFamily: "google-wearables"`.

More detail, with sources: [docs/google-health-api.md](docs/google-health-api.md).

## Insights

Insights turn the raw numbers into context by comparing a person with their own history:

```ts
const insights = await user.getInsights(); // or getInsights({ date, age, maxHeartRate })

if (insights.readiness.status === "available") {
  console.log(insights.readiness.value.state); // "low" | "normal" | "high"
}
```

| Insight                 | What it tells you                                                       | Based on                                |
| ----------------------- | ----------------------------------------------------------------------- | --------------------------------------- |
| `readiness`             | Recovery: HRV, resting heart rate, and sleep against your normal ranges | HRV-guided training (Plews, AIS)        |
| `restingHeartRateAlert` | A sustained rise in resting heart rate                                  | CUSUM; smartwatch illness studies       |
| `trainingLoad`          | Fatigue, fitness, and form from workout heart rate                      | Banister's fitness-fatigue model, TRIMP |
| `cardioFitness`         | Google's VO2 max and its change over a month                            | Google's estimate                       |
| `sleepRegularity`       | How consistent sleep and wake times are, -100 to 100                    | Sleep Regularity Index (Phillips 2017)  |
| `sleepTiming`           | Average bedtime and wake time, consistency, and social jetlag           | Wittmann 2006                           |
| `sleepDebt`             | Sleep owed over the last 14 nights                                      | Need from free nights                   |
| `heartRateRhythm`       | The daily heart rate curve: average, swing, and when it peaks           | 24-hour cosinor fit                     |
| `cadence`               | Steps per minute, and minutes at moderate and vigorous walking pace     | Tudor-Locke cadence thresholds          |
| `steps`                 | Daily steps against the evidence for your age (with `age`)              | Paluch 2022                             |

Each insight is `available`, `calibrating` (not enough history yet, with how many days it has and
needs), `no_data`, or `not_authorized`. `computeInsights` calculates them from data you already have,
without requests. Insights are wellness information, not medical advice. How each one works, with
sources: [docs/insights.md](docs/insights.md).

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

- The user grants access to the metrics you request. They can decline some; those metrics report
  `not_authorized`.
- Access tokens refresh automatically. If Google rejects a refresh (access revoked, or a 7-day
  testing-mode token expired), WearKit deletes the connection and throws
  `REAUTHORIZATION_REQUIRED`.
- `wearkit.disconnect(userId)` revokes the grant at Google and deletes the stored tokens.
- Google Health API scopes are **restricted**: an unverified Google app can connect at most 100
  users. Serving more requires Google's app verification and a security assessment. This applies to
  your app, whichever library you use.

## Framework integration

### Next.js (App Router)

`npx wearkit init` generates these files; this is what they contain.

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

The routes:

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
the redirect URLs use the public host.

### Other Fetch API frameworks

Hono, Remix, Bun, and Deno use the same `Request`/`Response` types, so the handlers mount directly:

```ts
const { GET, POST } = createRouteHandlers(getWearKit, { getUserId });
app.on(["GET", "POST"], "/api/wearkit/*", (c) => (c.req.method === "POST" ? POST : GET)(c.req.raw));
```

### Scripts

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
`TokenStore` backed by your database. It receives only encrypted strings:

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

## Webhooks

The Google Health API can notify your server when a user's data changes. Notifications say what
changed (user, data type, time range), not the data, and Google delivers them on a best-effort basis.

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

WearKit is designed so an agent can integrate it correctly:

- `npx wearkit init --yes` and `npx wearkit doctor --json` run unattended with machine-readable
  output.
- The package ships [AGENTS.md](packages/wearkit/AGENTS.md), a self-contained guide to setup, the
  data API, error handling, and security rules, at `node_modules/wearkit/AGENTS.md`.
- `init` adds a pointer to that guide in your `AGENTS.md` or `CLAUDE.md`, and installs a
  [Claude Code skill](packages/wearkit/skills/wearkit/SKILL.md) if your project has a `.claude/`
  folder.
- Mock mode lets an agent build and test a feature before credentials exist.

Try: _"Integrate my Fitbit data into this Next.js app and build a dashboard with my steps, sleep, and
heart rate."_

## Architecture

```
packages/wearkit/
  src/wearkit.ts         client, OAuth flow, connections, token refresh
  src/user.ts            normalized data access
  src/google/            Google Health API v4: OAuth, REST client, types, normalization
  src/routes.ts          Fetch API route handlers;  src/node.ts: Node adapter
  src/webhooks.ts        webhook verification
  src/mock/              Google-compatible mock backend
  src/cli/               npx wearkit
examples/nextjs-dashboard/
docs/
```

The design decisions and their reasons are in [docs/architecture.md](docs/architecture.md).

## Security and privacy

- **Server-side only.** Client secrets and tokens never reach a browser; the routes return no
  tokens. `doctor` flags `NEXT_PUBLIC_*` variables that would expose secrets, and client components
  that import WearKit.
- **Encrypted at rest.** Connections are sealed with AES-256-GCM using a key derived from
  `WEARKIT_ENCRYPTION_KEY` and bound to the user ID.
- **OAuth hardening.** PKCE, encrypted expiring state, a state cookie scoped to the routes, a check
  that the signed-in user started the flow, same-site-only return paths, and same-origin checks on
  disconnect.
- **Least privilege.** Read-only scopes, only for the metrics you configure.
- **No data retention.** WearKit stores tokens, not health data, and has no telemetry.
- **Safe defaults.** Generated code refuses to run in production with the placeholder user lookup.

Details: [docs/privacy.md](docs/privacy.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).
You remain responsible for your app's privacy policy, for following Google's
[API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
and for health-data laws that apply to you.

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

- First npm release (0.1.0)
- Insights: recovery, resting heart rate trend, training load, sleep regularity, timing and debt,
  daily heart rhythm, walking cadence, and step targets
- Cardio fitness (VO2 max) from Google
- Verified against a live Google account with a Fitbit Air (all ten metrics, sleep stages, time
  series)
- Google Health API v4 provider: OAuth, token refresh, revocation, identity and account-linking checks
- Normalized daily summaries, sleep, exercise, and time series for ten metrics
- Encrypted token storage with a pluggable store
- Route handlers for Next.js and Fetch API servers, Node.js adapter
- Webhook verification
- Mock mode
- CLI: `init`, `doctor`, `connect`, `status`, `summary`, `disconnect`, `keygen`
- Agent guide and skill
- Next.js example app

**Next**

- Ready-made token stores for common databases
- More normalized metrics already in the API: SpO2, respiratory rate, weight

**Exploring**

These are ideas, not commitments: additional frameworks in `init`, a Python SDK, an MCP server, and
other providers such as Apple Health, Garmin, Oura, and WHOOP.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md) first.

## License

WearKit is licensed under the [Apache License 2.0](LICENSE). You can use, modify, and distribute it,
including commercially, provided you keep the license and notices. Contributors grant a patent
license for their contributions.

## Acknowledgements

- Health data is provided by the [Google Health API](https://developers.google.com/health/). Google,
  Fitbit, and Pixel are trademarks of Google LLC. WearKit is an independent project, not affiliated
  with or endorsed by Google.
- The CLI's interactive prompts use [@clack/prompts](https://github.com/bombshell-dev/clack).
- The Code of Conduct is adapted from the [Contributor Covenant](https://www.contributor-covenant.org/).
