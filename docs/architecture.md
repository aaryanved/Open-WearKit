# Architecture

This document records WearKit's main design decisions and the reasons for them. Update it when a
decision changes.

## Overview

```
 Your app (server)                         WearKit                                Google
┌──────────────────────┐   ┌──────────────────────────────────────────┐   ┌───────────────────┐
│ server components,   │──▶│ WearKit client (createWearKit)           │   │ accounts.google   │
│ route handlers,      │   │  ├─ OAuth: PKCE, sealed state ───────────┼──▶│ OAuth 2.0         │
│ API servers, scripts │   │  ├─ connections: encrypt ─▶ TokenStore   │   │                   │
│                      │   │  ├─ token refresh (de-duplicated)        │   │                   │
│ createRouteHandlers ─┼──▶│  └─ user(id): summaries, sleep, series ──┼──▶│ health.googleapis │
│ (/api/wearkit/*)     │   │       └─ GoogleHealthClient (retries)    │   │ /v4               │
└──────────────────────┘   └──────────────────────────────────────────┘   └───────────────────┘
```

## Decisions

### One published package

`npx wearkit init` and `import … from "wearkit"` must resolve to the same npm package name, so the
SDK and the CLI ship together as `wearkit`. The SDK has no runtime dependencies; the CLI adds one
small prompt library. If the CLI ever grows heavy, it can move to its own package without changing
what users type.

### Server-side only, multi-user by design

Health data belongs to a specific person, and OAuth refresh tokens are long-lived credentials. Every
WearKit call is scoped to an application user ID (`wearkit.user(userId)`), and nothing in the SDK is
meant to run in a browser. Client code reads data through the app's own server routes.

### Encrypted connections behind a minimal store interface

A `TokenStore` has three methods (`get`, `set`, `delete`) and only ever receives ciphertext. WearKit
encrypts each connection with AES-256-GCM, using a key derived with HKDF from
`WEARKIT_ENCRYPTION_KEY`, and binds the ciphertext to the user ID through GCM's associated data. A
database leak exposes no tokens without the key, and a row copied between users fails to decrypt.
The interface is small enough to back with any database in a few lines.

### OAuth state without server-side sessions

The OAuth `state` is itself an encrypted, expiring payload holding the user ID and the PKCE verifier.
The route handlers also store it in an HttpOnly, `SameSite=Lax` cookie and require the callback's
`state` to match, which blocks login CSRF, and they check that the signed-in user is the one who
started the flow. No session table is needed.

### Fetch API route handlers

`createRouteHandlers` takes and returns standard `Request`/`Response` objects, which Next.js route
handlers, Hono, Remix, Bun, and Deno all use directly. `toNodeHandler` adapts them to Express and
`node:http`. One implementation serves every framework, and none is a dependency.

### Normalized metrics with explicit status

Every metric is `{ status: "available" | "no_data" | "not_authorized", value }`. Wearable data is
often missing (device not worn, not yet synced, permission not granted), and representing that as `0`
or `undefined` produces wrong dashboards. Metrics the user didn't grant are reported without calling
Google at all.

### Rollups and reconciled data

Daily totals come from Google's `dailyRollUp`, which aggregates reconciled data across sources and
excludes periods when a wearable wasn't worn. Sessions and daily records (sleep, exercise, resting
heart rate, HRV) come from `reconcile`, which de-duplicates across sources. WearKit splits ranges to
respect Google's per-request limits (14 days for heart rate and total calories, 90 days otherwise).

### Mock mode at the HTTP layer

Mock mode replaces `fetch` with a fake Google backend that implements the same endpoints, request
shapes, response shapes, paging, and scope checks as the real API. Development, demos, and the test
suite therefore run the production code paths, including OAuth, encryption, and normalization.

### Provider boundary

Google-specific code lives in `src/google/`. The public types in `src/types.ts` don't mention Google
field names. A future provider would add its own folder and map into the same types; the
abstraction will be generalized when a second provider is actually added, not before.

### Runtime and module format

ESM only, Node.js 22.12 or later (the oldest Node.js line still supported upstream; `require()` of
ES modules works from 22.12). The CLI uses only Node built-ins plus `@clack/prompts`.
