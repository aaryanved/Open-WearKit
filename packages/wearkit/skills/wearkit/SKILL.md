---
name: wearkit
description: Integrate wearable health data (steps, sleep, sleep stages, heart rate, resting heart rate, HRV, calories, Active Zone Minutes, exercise) from Fitbit devices and Pixel Watch into an app through the Google Health API, using the WearKit TypeScript SDK and its npx CLI. Use when the user wants Fitbit, Google Health, or wearable data in a Next.js, Express, or Node.js project, or asks for a health or fitness dashboard backed by their own device data.
---

# WearKit

WearKit connects a user's Google account, stores encrypted OAuth tokens, and returns normalized
health metrics from the Google Health API v4. The complete API reference for agents is in
`node_modules/wearkit/AGENTS.md` once the package is installed; read it before writing code.

## Workflow

1. **Set up** from the project root, non-interactively:
   `npx wearkit init --yes` (add `--metrics steps,sleep,heartRate` to request less).
   It installs the package, generates a server module, routes, and (for Next.js) a dashboard page,
   and writes `WEARKIT_*` env variables. It never overwrites existing files or values.
2. **Verify** with `npx wearkit doctor --json`. Fix every `fail`. Expect a `user-id` warning until
   step 3 is done.
3. **Wire up auth**: replace the placeholder `getUserId()` in the generated server module with the
   project's real session lookup. Ask the user which auth library they use if it isn't obvious.
4. **Build the feature** with `getWearKit().user(userId).getDailySummary(date?)`,
   `getDailySummaries({ start, end })`, `getSleep`, `getExercises`, `getHeartRateSeries`,
   `getTimeSeries`, or `getInsights` (recovery, training load, sleep regularity, and more). Use it
   only in server code. Handle each metric's `status` (`available`, `no_data`, `not_authorized`), and
   treat `no_data` differently from zero. Insights can also be `calibrating`.
5. **Develop against mock data** (`WEARKIT_MOCK=true`) until the user provides Google credentials.
   Label mock data as such in the UI.
6. **Before production**: configure a database-backed `tokenStore`, and confirm the redirect URI is
   registered in Google Cloud. See `node_modules/wearkit/AGENTS.md` sections 2 and 5.

## Rules

- Never import `wearkit` or the generated server module into client components.
- Never invent OAuth credentials, Google Health API endpoints, scopes, or data types.
- Don't call the data real-time; devices sync periodically.
- Catch `WearKitError` and branch on `error.code` (`NOT_CONNECTED` and `REAUTHORIZATION_REQUIRED`
  mean "show a connect link").
