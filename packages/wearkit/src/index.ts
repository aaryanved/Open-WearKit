/**
 * WearKit: integrate wearable health data from the Google Health API (Fitbit devices and Pixel
 * Watch) into your application.
 *
 * ```ts
 * import { createWearKitFromEnv } from "wearkit";
 *
 * const wearkit = createWearKitFromEnv();
 * const today = await wearkit.user(userId).getDailySummary();
 * console.log(today.steps.value, today.sleep.value?.minutesAsleep);
 * ```
 *
 * @packageDocumentation
 */

export { createWearKit, createWearKitFromEnv, WearKit } from "./wearkit.js";
export type {
  Authorization,
  CompleteAuthorizationOptions,
  CreateAuthorizationOptions,
  GoogleCredentials,
  WearKitConfig,
} from "./wearkit.js";
export { WearKitUser, MAX_RANGE_DAYS, INSIGHT_HISTORY_DAYS } from "./user.js";
export type {
  DailySummaryOptions,
  DateRange,
  InsightsOptions,
  SeriesMetric,
  TimeSeriesOptions,
} from "./user.js";
export * from "./insights/index.js";
export { WearKitError, isWearKitError } from "./errors.js";
export type { WearKitErrorCode, WearKitErrorDetails } from "./errors.js";
export { FileTokenStore, MemoryTokenStore } from "./token-store.js";
export type { TokenStore } from "./token-store.js";
export {
  ALL_METRICS,
  GOOGLE_HEALTH_SCOPES,
  METRICS,
  isMetricName,
  metricsForScopes,
  scopesForMetrics,
} from "./metrics.js";
export type { GoogleHealthScope, MetricDefinition, MetricName } from "./metrics.js";
export { generateEncryptionKey } from "./crypto.js";
export { today, addDays } from "./dates.js";
export type { CivilDate } from "./dates.js";
export { GoogleHealthClient, GOOGLE_HEALTH_API_BASE_URL } from "./google/client.js";
export type { DataSourceFamily, ListDataPointsOptions, RetryOptions } from "./google/client.js";
export type * from "./types.js";
export type * as GoogleHealth from "./google/types.js";

export { VERSION } from "./version.js";
export { createRouteHandlers } from "./routes.js";
export type { RouteHandlerOptions, RouteHandlers } from "./routes.js";
export {
  createWebhookHandler,
  parseWebhookNotifications,
  verifyWebhookSignature,
  GOOGLE_WEBHOOK_KEYSET_URL,
} from "./webhooks.js";
export type {
  TinkKeyset,
  WebhookHandlerOptions,
  WebhookInterval,
  WebhookNotification,
} from "./webhooks.js";
export { getNodeRequest, toNodeHandler } from "./node.js";
export type { NodeHandlerOptions } from "./node.js";
export { createWearKitClient, WearKitClient } from "./client.js";
export type { CloudRange, KeyInfo, WearKitClientOptions } from "./client.js";
