# wearkit

Wearable health data for your app. A TypeScript SDK and `npx` CLI that connect your users' Fitbit and
Pixel Watch data through the Google Health API, with OAuth, encrypted token storage, and normalized
metrics handled for you.

```bash
npx wearkit init
```

```ts
import { createWearKitFromEnv } from "wearkit";

const wearkit = createWearKitFromEnv();
const today = await wearkit.user(userId).getDailySummary();

today.steps; // { status: "available", value: 8412 }
today.sleep.value?.minutesAsleep; // 437
today.restingHeartRateBpm.value; // 58
```

- Steps, distance, calories, Active Zone Minutes, heart rate, resting heart rate, HRV, sleep with
  stages, and exercise, each with an explicit `available` / `no_data` / `not_authorized` status
- Complete OAuth flow with PKCE, automatic token refresh, and revocation
- AES-256-GCM encrypted token storage behind a three-method interface for any database
- Route handlers for Next.js and any Fetch API server, plus an Express/Node.js adapter
- Webhook signature verification
- Mock mode with deterministic synthetic data, no Google account needed
- `npx wearkit init`, `doctor`, `connect`, and `summary`
- A guide for AI coding agents at `node_modules/wearkit/AGENTS.md`

Requires Node.js 22.12 or later. Server-side only.

**Documentation:** https://github.com/aaryanved/Open-WearKit#readme

WearKit is an independent open-source project, not affiliated with Google. Licensed under
[Apache-2.0](https://github.com/aaryanved/Open-WearKit/blob/main/LICENSE).
