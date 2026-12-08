# Letting your users connect their Google accounts

WearKit is multi-user: every person who signs in to your app can connect their own Google account and
see their own data. This guide covers what your app needs for that, and what Google requires before
the general public can connect.

Facts about Google's rules were checked on 2026-12-08 against the pages listed under
[Sources](#sources). Google changes these rules; check the sources before you launch.

## How it works

Two separate steps happen in your app:

1. **Sign-in.** People sign in to _your_ app with whatever auth you use (Google sign-in, email, or
   anything else). WearKit doesn't do this part. Your `getUserId()` returns the signed-in user's ID.
2. **Connecting Google Health.** A signed-in user clicks "Connect", approves Google's consent screen
   for the health permissions, and WearKit stores their encrypted tokens under your user ID.

Each app built on WearKit uses **its own Google Cloud project and OAuth client**. WearKit can't
provide a shared one: the client secret would have to ship inside the package and become public, and
Google holds each app responsible for the health data it requests. WearKit has no servers and never
sees your users' data.

Every user also needs a Google Health profile: they must have signed in to the Google Health mobile
app with the same Google account (with their Fitbit or Pixel Watch paired). Otherwise connecting
fails with `ACCOUNT_NOT_LINKED`; show them that message.

## 1. Return the real user from `getUserId()`

Replace the placeholder in the server module that `npx wearkit init` generated:

```ts
// lib/wearkit.ts
export async function getUserId(): Promise<string | null> {
  const session = await getSession(); // your auth library's server-side session lookup
  return session?.user?.id ?? null; // a stable ID that never changes for this person
}
```

Use a stable ID (a database user ID), not an email address that people can change. Then remove
`WEARKIT_ALLOW_SINGLE_USER` from your environment if you set it.

For Express, read what your auth middleware attached to the request through `getNodeRequest`:

```ts
getUserId: (request) => (getNodeRequest(request) as express.Request).user?.id ?? null;
```

## 2. Store connections in your database

The default file store only works on one machine. Pass a database-backed `TokenStore`; WearKit hands
it encrypted strings only. See [Token storage](../README.md#token-storage) for a complete example.

## 3. Create production credentials

Google recommends separate Google Cloud projects for development and production.

1. In the production project, enable the Google Health API and configure the consent screen (Google
   Auth Platform) as in the [setup guide](https://developers.google.com/health/setup).
2. Create an OAuth client of type **Web application** with your production callback as an authorized
   redirect URI, for example `https://yourapp.com/api/wearkit/callback`. Production URIs must use
   HTTPS.
3. Set these in your host's environment settings (never in code or in `NEXT_PUBLIC_*` variables):
   `WEARKIT_GOOGLE_CLIENT_ID`, `WEARKIT_GOOGLE_CLIENT_SECRET`, `WEARKIT_GOOGLE_REDIRECT_URI`, and a
   new `WEARKIT_ENCRYPTION_KEY` from `npx wearkit keygen`. Use a different key per environment, and
   keep it stable: changing it disconnects everyone.
4. Request only what you use: set `WEARKIT_METRICS` (for example `steps,sleep,restingHeartRate`) so
   users see fewer permissions. Google also requires you to justify every scope during verification.

## 4. Add a connect button and handle the results

```tsx
<a href="/api/wearkit/connect">Connect Google Health</a>
```

After consent, the user returns to your `afterConnectUrl` with `?wearkit=connected`, or with
`?wearkit_error=<CODE>`. Show a clear message for `ACCOUNT_NOT_LINKED`, `OAUTH_DENIED`, and
`INSUFFICIENT_SCOPE`, and a reconnect link whenever a call throws `REAUTHORIZATION_REQUIRED`. Give
users a way to disconnect (`POST /api/wearkit/disconnect`).

## 5. Decide who can connect

### Testing: you and people you invite

While the consent screen's publishing status is **Testing**:

- Only Google accounts you add under **Audience > Test users** can connect.
- The app is limited to **100 users**, and Google counts that cap over the project's entire lifetime;
  it can't be reset.
- Refresh tokens **expire after 7 days**, so users must reconnect weekly. WearKit reports this as
  `REAUTHORIZATION_REQUIRED`.
- Users see a "Google hasn't verified this app" warning and choose **Continue**.

This suits personal projects, prototypes, and small closed betas. No verification is needed.

### Production: anyone with a Google account

Every Google Health API scope is classified as **Restricted**. Serving the public needs Google's OAuth
app verification, including a third-party security assessment:

1. **Brand verification.** A homepage on a domain you own and have verified in Google Search Console
   (not just a login page), a privacy policy on the same domain, linked from the homepage and the
   consent screen, and current project contact details.
2. **Scope justification.** Explain why each requested scope is needed and why narrower ones won't do.
3. **Demo video.** Show the complete flow, including the consent screen with the exact scopes and the
   features that use the data.
4. **Limited Use compliance** (see below), stated in your privacy policy.
5. **Security assessment (CASA).** Google's Trust and Safety team contacts you to start it. An
   authorized independent assessor tests your app against the App Defense Alliance's Cloud App
   Security Assessment framework; you fix critical and high findings and receive a Letter of
   Validation. Google charges nothing, but you pay the assessor. It must be **repeated every 12
   months**.

Google estimates about **6 weeks** for restricted-scope verification, plus the security assessment,
and doesn't guarantee the timing. Adding scopes later requires verifying them again. If you expect
more than 10,000 sign-ups or re-authorizations in 24 hours, request a higher quota in advance.

Until verification is approved, users see the unverified-app warning and the 100-user lifetime cap
applies; once it's exhausted, Google stops further sign-ins. After verification, refresh tokens no
longer expire weekly (they last until revoked or unused for about six months).

### Limited Use rules you must follow

Data from restricted scopes, including anything derived from it, may only:

- power or improve user-facing features that are prominent in your app;
- be transferred with the user's consent for those features, for security, to comply with law, or in
  a merger or acquisition with prior consent.

It may never be sold or given to advertisers or data brokers, used for ads or retargeting, used for
credit or lending decisions, read by people without the user's agreement (except for security, legal
compliance, or aggregated internal operations), or used to train general-purpose AI models.

## Launch checklist

- [ ] `getUserId()` returns your signed-in user's stable ID; `WEARKIT_ALLOW_SINGLE_USER` is unset
- [ ] A database-backed `tokenStore`
- [ ] Production Google Cloud project, HTTPS redirect URI, and env variables set on the host
- [ ] `WEARKIT_METRICS` lists only what you use
- [ ] Connect, disconnect, and error states (`ACCOUNT_NOT_LINKED`, `REAUTHORIZATION_REQUIRED`) in the UI
- [ ] `npx wearkit doctor` passes with production values
- [ ] Testing with invited users, or Google verification and security assessment completed
- [ ] Privacy policy published, covering health data and Limited Use

## Sources

- Google Health API setup: https://developers.google.com/health/setup
- Google Health API overview: https://developers.google.com/health/about
- Restricted scopes: https://support.google.com/cloud/answer/13464325
- Verification requirements: https://support.google.com/cloud/answer/13464321
- Security assessment: https://support.google.com/cloud/answer/13465431
- Annual recertification: https://support.google.com/cloud/answer/13463816
- Verification FAQ: https://support.google.com/cloud/answer/13463817
- Google API Services User Data Policy: https://developers.google.com/terms/api-services-user-data-policy
