# WearKit Cloud

The hosted side of WearKit: people sign in with Google once, connect their Fitbit or Pixel Watch,
and use their own data elsewhere through personal API keys and embeddable badges. It also runs the
landing page and its early-access list.

It's a Next.js app built on the `wearkit` package in this repository. It stores no health data;
Google tokens are encrypted by the SDK, and API keys and sessions are stored only as hashes.

## Pages and routes

| Path                                                          | What it is                                                               |
| ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `/`                                                           | Landing page: ASCII heart, early-access sign-up                          |
| `/signin`                                                     | Sign in with Google (one consent screen signs in and shares health data) |
| `/dashboard`                                                  | Today's metrics, a seven-day view, API keys, badges, account             |
| `/privacy`                                                    | What is stored and shared                                                |
| `POST /api/subscribe`                                         | Early-access sign-up (email only; rate limited; honeypot for bots)       |
| `GET /api/wearkit/signin`, `/api/wearkit/callback`            | Google OAuth                                                             |
| `GET /api/v1/{me,summary,summaries,sleep,exercises,insights}` | API for personal keys (`Authorization: Bearer wk_...`)                   |
| `GET /b/{token}/{metric}.svg`                                 | Public badge images, cached for 10 minutes                               |

## Run it locally

No Google account or database server is needed in mock mode. From the repository root:

```bash
pnpm install
pnpm build                                   # builds the wearkit package the app uses
cd apps/cloud
WEARKIT_MOCK=true pnpm dev                   # http://localhost:3000
```

The development database is [PGlite](https://pglite.dev) (Postgres running in-process), stored in
`.data/pglite`. In mock mode, "Sign in" connects a sample account with synthetic data.

## Configuration

| Variable                       | Required          | Description                                                                     |
| ------------------------------ | ----------------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL`                 | in production     | Postgres connection string. Locally, `pglite:<dir>` or unset for `.data/pglite` |
| `WEARKIT_GOOGLE_CLIENT_ID`     | yes (unless mock) | Google OAuth client ID (Web application)                                        |
| `WEARKIT_GOOGLE_CLIENT_SECRET` | yes (unless mock) | Google OAuth client secret                                                      |
| `WEARKIT_GOOGLE_REDIRECT_URI`  | yes (unless mock) | `https://<your-domain>/api/wearkit/callback`, registered on the OAuth client    |
| `WEARKIT_ENCRYPTION_KEY`       | yes               | From `npx wearkit keygen`. Changing it disconnects every account                |
| `WEARKIT_MOCK`                 | no                | `true` for synthetic data and no Google requests                                |
| `WEARKIT_PUBLIC_URL`           | no                | Public address for link previews (default `https://wearkit.bhalla.info`)        |

## Early-access list

```bash
DATABASE_URL=postgres://... pnpm --filter wearkit-cloud waitlist > waitlist.csv
```

To let someone in, add their Google account as a test user on the OAuth consent screen (up to 100
while the Google app is in Testing), then send them the `/signin` link.

## Deploying

Designed for Vercel:

1. Create a project from this repository with **Root Directory** `apps/cloud`. Vercel installs the
   whole pnpm workspace, and the app's `build` script compiles the local `wearkit` package before
   `next build`.
2. Add a Postgres database (for example Neon from the Vercel Marketplace) and set `DATABASE_URL`.
3. Set the variables above. Generate a new `WEARKIT_ENCRYPTION_KEY` for production.
4. Add the domain, and register `https://<domain>/api/wearkit/callback` as an authorized redirect URI
   on the Google OAuth client.

The schema is created automatically on first start.

## Tests

```bash
pnpm --filter wearkit-cloud test
```

They run against an in-memory PGlite database and WearKit's mock Google backend.

To check a running deployment end to end, create an API key in its dashboard and run the smoke test.
It calls every `/api/v1` route over HTTP through the SDK client, checks the error cases, and prints
pass or fail with counts, never health values:

```bash
WEARKIT_API_URL=https://wearkit.example WEARKIT_API_KEY=wk_... pnpm --filter wearkit-cloud smoke
```
