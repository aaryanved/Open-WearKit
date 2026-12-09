<p align="center">
  <img src="https://raw.githubusercontent.com/aaryanved/Open-WearKit/main/docs/images/hero-light.png" alt="An ASCII-art heart above the word WEARKIT" width="420">
</p>

<p align="center"><strong>Wearable health data for your app.</strong></p>

Steps, sleep, heart rate, HRV, and workouts from Fitbit and Pixel Watch, through the Google Health
API, in a few lines of TypeScript. Plus insights that turn those numbers into meaning.

```bash
npx wearkit init
```

```ts
import { createWearKitFromEnv } from "wearkit";

const user = createWearKitFromEnv().user(userId);

const today = await user.getDailySummary();
today.steps; // { status: "available", value: 9050 }
today.sleep.value?.minutesAsleep; // 413

const insights = await user.getInsights();
insights.readiness.value?.state; // "low" | "normal" | "high"
```

## What you get

- **Eleven normalized metrics**: steps, distance, active and total calories, Active Zone Minutes,
  heart rate, resting heart rate, HRV, sleep with stages, exercise, and VO2 max. Each has an explicit
  `available` / `no_data` / `not_authorized` status, so a device that didn't sync never looks like
  zero.
- **Ten insights** that compare a person with their own last 60 days: recovery, resting heart rate
  trend, training load, cardio fitness, sleep regularity, sleep schedule, sleep debt, daily heart
  rhythm, walking cadence, and step targets. Each is grounded in published research.
- **The whole OAuth flow**: PKCE, automatic token refresh, and revocation.
- **Encrypted token storage**: AES-256-GCM, behind a three-method interface for any database.
- **Route handlers** for Next.js and any Fetch API server, plus an Express and Node.js adapter.
- **Webhook verification**, and **mock mode** with synthetic data and no Google account.
- **A CLI**: `npx wearkit init`, `doctor`, `connect`, and `summary`.
- **A guide for AI coding agents** at `node_modules/wearkit/AGENTS.md`.

No Google Cloud project? [WearKit Cloud](https://wearkit.bhalla.info) holds the Google connection
for you, and `createWearKitClient({ apiKey })` reads your data with an API key.

Requires Node.js 22.12 or later. Server-side only.

## Documentation

- [README: setup, data, insights, frameworks, CLI, configuration](https://github.com/aaryanved/Open-WearKit#readme)
- [How each insight is calculated, with sources](https://github.com/aaryanved/Open-WearKit/blob/main/docs/insights.md)
- [Google Health API notes](https://github.com/aaryanved/Open-WearKit/blob/main/docs/google-health-api.md)
- [Changelog](https://github.com/aaryanved/Open-WearKit/blob/main/CHANGELOG.md)

Insights are wellness information, not medical advice. WearKit is an independent open-source project,
not affiliated with Google. Licensed under
[Apache-2.0](https://github.com/aaryanved/Open-WearKit/blob/main/LICENSE).
