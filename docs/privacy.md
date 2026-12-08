# Privacy and data handling

WearKit is a library that runs inside your application. It has no servers of its own, so WearKit (the
project) never receives your users' data. This page explains what the library does with data, and
what remains your responsibility as the developer of an app built on it.

## What WearKit stores

For each connected user, WearKit stores one encrypted record through your `TokenStore`:

- the OAuth access token and refresh token;
- the user's Google Health user ID;
- the scopes the user granted;
- when the connection was made, when it was last updated, and when the tokens expire.

The record is encrypted with AES-256-GCM using a key derived from `WEARKIT_ENCRYPTION_KEY`, and it is
bound to your user ID. WearKit **doesn't store health data**: every read goes to Google, and the
results are returned to your code without being cached or persisted by WearKit.

## Where data goes

WearKit sends requests only to Google (`accounts.google.com`, `oauth2.googleapis.com`,
`health.googleapis.com`, and, for webhook verification, `www.gstatic.com` to fetch public keys). It
has no telemetry, analytics, or other network calls. Mock mode makes no network requests at all.

## Permissions

WearKit requests only the read-only scopes needed for the metrics you configure (`WEARKIT_METRICS`
or the `metrics` option). Users can decline some permissions; affected metrics are then reported as
`not_authorized`.

## Disconnection

`wearkit.disconnect(userId)` (and `POST /api/wearkit/disconnect`) revokes the grant at Google and
deletes the stored record. The record is deleted even if Google can't be reached. When Google
reports a grant as revoked or expired, WearKit deletes the stored record automatically.

## Logs and errors

WearKit's error messages and logs never include tokens, secrets, or health values. The route
handlers return error codes, not internal details.

## Your responsibilities

Building on WearKit doesn't make an app compliant with any law or policy. As the developer, you
remain responsible for:

- publishing a privacy policy that explains what health data your app accesses and why;
- complying with the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
  including its requirements for restricted scopes, and completing Google's verification before
  serving more than 100 users;
- complying with health-data and privacy laws that apply to you and your users;
- protecting `WEARKIT_ENCRYPTION_KEY`, the OAuth client secret, and your token database;
- retaining any health data your app stores yourself only as long as necessary, and deleting it
  when a user disconnects or asks you to.
