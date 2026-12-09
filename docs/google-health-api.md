# Google Health API notes

What WearKit relies on from the Google Health API, and where each fact comes from. Verified on
2026-12-08 against the official documentation at https://developers.google.com/health/ and the API's
discovery document (`https://health.googleapis.com/$discovery/rest?version=v4`, revision 20261204;
`daily-vo2-max` against revision 20261207 and https://developers.google.com/health/data-types).
Re-verify when changing provider code.

## The API

- **Google Health API v4**, base URL `https://health.googleapis.com/v4`. Google also runs a `v4beta`
  channel that "may change without notice"; WearKit uses only v4.
- It replaces the legacy **Fitbit Web API**, whose support ended on 2026-09-30 and which was turned
  off on 2026-11-02 (requests return `410 Gone`). Fitbit OAuth tokens can't be migrated; users must
  consent again.
- Data from Fitbit trackers and Pixel Watch is available, including Fitbit Air, which Google lists as
  a compatible device for steps, heart rate, sleep, and exercise. Fitbit Ace devices aren't supported.

## OAuth

- Google OAuth 2.0 web-server flow: `https://accounts.google.com/o/oauth2/v2/auth`, token endpoint
  `https://oauth2.googleapis.com/token`, revocation `https://oauth2.googleapis.com/revoke`.
- WearKit requests `access_type=offline` and `prompt=consent` (to receive a refresh token), and uses
  PKCE (`S256`).
- Scopes WearKit requests (all read-only), and the metrics they unlock:

  | Scope (prefix `https://www.googleapis.com/auth/googlehealth.`) | WearKit metrics                                                                     |
  | -------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
  | `activity_and_fitness.readonly`                                | steps, distance, activeCalories, totalCalories, activeZoneMinutes, exercise, vo2Max |
  | `health_metrics_and_measurements.readonly`                     | heartRate, restingHeartRate, heartRateVariability                                   |
  | `sleep.readonly`                                               | sleep                                                                               |

- Users can grant a subset of the requested scopes. The token response lists what was granted.
- **All Google Health API scopes are classified as Restricted.** Unverified apps are capped at 100
  users; beyond that, Google requires app verification and a third-party security assessment.
- In the consent screen's **Testing** status, refresh tokens expire after **7 days**.
- After consent, `GET /v4/users/me/identity` returns the user's `healthUserId`. If the Google account
  has no Google Health profile, it fails with `FAILED_PRECONDITION` and reason `ACCOUNT_NOT_LINKED`;
  the user must sign in to the Google Health mobile app first.

## Data types used

| WearKit metric       | Data type                      | Read with                                             |
| -------------------- | ------------------------------ | ----------------------------------------------------- |
| steps                | `steps`                        | `dailyRollUp` (`countSum`), `rollUp`                  |
| distance             | `distance`                     | `dailyRollUp` (`millimetersSum`), `rollUp`            |
| activeCalories       | `active-energy-burned`         | `dailyRollUp` (`kcalSum`), `rollUp`                   |
| totalCalories        | `total-calories`               | `dailyRollUp` (`kcalSum`); rollup only                |
| activeZoneMinutes    | `active-zone-minutes`          | `dailyRollUp` (per-zone sums)                         |
| heartRate            | `heart-rate`                   | `dailyRollUp`, `rollUp` (`beatsPerMinuteAvg/Min/Max`) |
| restingHeartRate     | `daily-resting-heart-rate`     | `reconcile`, filter on `date`                         |
| heartRateVariability | `daily-heart-rate-variability` | `reconcile`, filter on `date`                         |
| sleep                | `sleep`                        | `reconcile`, filter on `civil_end_time`               |
| exercise             | `exercise`                     | `reconcile`, filter on `civil_start_time`             |
| vo2Max               | `daily-vo2-max`                | `reconcile`, filter on `date`                         |

`daily-vo2-max` points carry `vo2Max` (ml/kg/min, 0 to 100), an optional `cardioFitnessLevel`
(`POOR` to `EXCELLENT`), and `estimated`, which Google sets when its confidence has dropped enough to
call the value an estimate.

Other data types (SpO2, respiratory rate, weight, nutrition, and more) are readable through
`user.raw`, but WearKit doesn't normalize them yet.

## Request limits

- Daily rollups: at most 14 days per request for `heart-rate` and `total-calories`, 90 days for other
  types; at most 90 windows per page.
- Physical-time rollups: same range limits; windows of at least 1 second; up to 10,000 per page.
- List and reconcile: up to 10,000 data points per page, but 25 for `sleep` and `exercise`.
- Rate limits: 300 requests per minute per user; per-project limits are much higher. Errors `429`,
  `503`, and `504` should be retried with backoff (WearKit does this automatically).
- Integers (`int64`) are returned as strings; WearKit converts them to numbers.

## Freshness and webhooks

- Data appears after the device syncs to Google, so it lags real time. Google publishes no latency
  guarantee.
- Webhooks notify a subscriber endpoint that data of a type changed for a user, without the data. The
  docs describe delivery as best effort: notifications may be delayed, duplicated, or dropped.
- Each notification carries the subscriber's secret in `Authorization` and an ECDSA P-256 signature
  (Tink format) of the body in `GOOGLE-HEALTH-API-SIGNATURE`. Public keys:
  `https://www.gstatic.com/googlehealthapi/webhooks/webhooks_public_keyset.json`, rotated every 30
  days. WearKit verifies both.
- Responses: `2xx` acknowledges; `408`, `429`, and `5xx` are retried; other `4xx` discard the batch.
- Subscribers are created per Google Cloud project with project-level credentials (not user tokens),
  so WearKit doesn't create them. See https://developers.google.com/health/webhooks.

## Observed behavior (live API, 2026-12-08)

Verified with a Fitbit Air on a Google account in Testing mode:

- All ten WearKit metrics return data; sleep sessions are `STAGES` type with awake, light, deep, and
  REM stages, and the stage minutes add up to `minutesAsleep`.
- `dailyRollUp` omits a day entirely when it has nothing to aggregate. For `active-zone-minutes`
  this happens on days when no minutes were earned, so WearKit reports zero minutes for a missing
  day that has step data.
- Daily rollup windows are returned newest first; WearKit sorts by date.
- With the default `all-sources` family, steps also arrive from the phone (`HEALTH_KIT` platform,
  Apple Inc. phone) next to the Fitbit Air (`FITBIT` platform). Rollups de-duplicate them.
- Some exercise types report no distance or steps (for example `TREADMILL`); those fields are
  `null`.
- The token response includes `refresh_token_expires_in` in Testing mode.

## Not available

- No sandbox or sample data: test with mock mode or a real device.
