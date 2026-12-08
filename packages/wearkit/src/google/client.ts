import { WearKitError } from "../errors.js";
import type {
  GoogleDailyRollUpRequest,
  GoogleDailyRollUpResponse,
  GoogleDataPoint,
  GoogleErrorBody,
  GoogleIdentity,
  GoogleListDataPointsResponse,
  GoogleRollUpRequest,
  GoogleRollUpResponse,
} from "./types.js";

export const GOOGLE_HEALTH_API_BASE_URL = "https://health.googleapis.com/v4";

/** Data source families accepted by the Google Health API. */
export type DataSourceFamily =
  "all-sources" | "google-wearables" | "google-sources" | "self-sources";

export interface RetryOptions {
  /** Retries after the first attempt for 429, 5xx, and network errors. Default 3. */
  maxRetries?: number;
  /** Base delay for exponential backoff, in milliseconds. Default 500. */
  baseDelayMs?: number;
  /** Maximum delay between attempts, in milliseconds. Default 8000. */
  maxDelayMs?: number;
}

export interface GoogleHealthClientOptions {
  fetch: typeof fetch;
  /**
   * Returns a valid access token. Called with `forceRefresh: true` once after a 401, so the caller
   * can refresh a token that Google rejected before its recorded expiry.
   */
  getAccessToken: (forceRefresh: boolean) => Promise<string>;
  baseUrl?: string;
  retry?: RetryOptions;
  /** Per-attempt timeout in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** Replaces the delay between retries; used by tests. */
  sleep?: (ms: number) => Promise<void>;
}

export interface ListDataPointsOptions {
  filter?: string;
  pageSize?: number;
  pageToken?: string;
  dataSourceFamily?: DataSourceFamily;
}

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

/**
 * A thin, typed client for the Google Health API v4 REST endpoints, scoped to the authenticated
 * user (`users/me`). Use it through `wearkit.user(id).raw` to read data types that WearKit does not
 * normalize yet.
 */
export class GoogleHealthClient {
  readonly #options: GoogleHealthClientOptions;
  readonly #baseUrl: string;

  constructor(options: GoogleHealthClientOptions) {
    this.#options = options;
    this.#baseUrl = (options.baseUrl ?? GOOGLE_HEALTH_API_BASE_URL).replace(/\/$/, "");
  }

  /** `GET users/me/identity`: the user's Google Health user ID. */
  getIdentity(): Promise<GoogleIdentity> {
    return this.request<GoogleIdentity>("GET", "/users/me/identity");
  }

  /** `GET users/me/dataTypes/{dataType}/dataPoints`: one page of raw data points. */
  async listDataPoints(
    dataType: string,
    options: ListDataPointsOptions = {},
  ): Promise<GoogleListDataPointsResponse> {
    return this.request<GoogleListDataPointsResponse>(
      "GET",
      `/users/me/dataTypes/${encodeDataType(dataType)}/dataPoints`,
      { query: listQuery(options) },
    );
  }

  /** Every data point matching the options, following `nextPageToken` until the last page. */
  async listAllDataPoints(
    dataType: string,
    options: Omit<ListDataPointsOptions, "pageToken"> = {},
  ): Promise<GoogleDataPoint[]> {
    const all: GoogleDataPoint[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.listDataPoints(dataType, {
        ...options,
        ...(pageToken ? { pageToken } : {}),
      });
      all.push(...(page.dataPoints ?? []));
      pageToken = page.nextPageToken || undefined;
    } while (pageToken);
    return all;
  }

  /** `GET .../dataPoints:reconcile`: one page of data points de-duplicated across sources. */
  async reconcileDataPoints(
    dataType: string,
    options: ListDataPointsOptions = {},
  ): Promise<GoogleListDataPointsResponse> {
    return this.request<GoogleListDataPointsResponse>(
      "GET",
      `/users/me/dataTypes/${encodeDataType(dataType)}/dataPoints:reconcile`,
      { query: listQuery(options) },
    );
  }

  /** `POST .../dataPoints:rollUp`: aggregates over physical-time windows, following every page. */
  async rollUp(
    dataType: string,
    request: Omit<GoogleRollUpRequest, "pageToken">,
  ): Promise<GoogleRollUpResponse> {
    const rollupDataPoints: NonNullable<GoogleRollUpResponse["rollupDataPoints"]> = [];
    let pageToken: string | undefined;
    do {
      const page = await this.request<GoogleRollUpResponse>(
        "POST",
        `/users/me/dataTypes/${encodeDataType(dataType)}/dataPoints:rollUp`,
        { body: { ...request, ...(pageToken ? { pageToken } : {}) } },
      );
      rollupDataPoints.push(...(page.rollupDataPoints ?? []));
      pageToken = page.nextPageToken || undefined;
    } while (pageToken);
    return { rollupDataPoints };
  }

  /** `POST .../dataPoints:dailyRollUp`: aggregates over civil days, following every page. */
  async dailyRollUp(
    dataType: string,
    request: Omit<GoogleDailyRollUpRequest, "pageToken">,
  ): Promise<GoogleDailyRollUpResponse> {
    const rollupDataPoints: NonNullable<GoogleDailyRollUpResponse["rollupDataPoints"]> = [];
    let pageToken: string | undefined;
    do {
      const page = await this.request<GoogleDailyRollUpResponse>(
        "POST",
        `/users/me/dataTypes/${encodeDataType(dataType)}/dataPoints:dailyRollUp`,
        { body: { ...request, ...(pageToken ? { pageToken } : {}) } },
      );
      rollupDataPoints.push(...(page.rollupDataPoints ?? []));
      pageToken = page.nextPageToken || undefined;
    } while (pageToken);
    return { rollupDataPoints };
  }

  /**
   * Sends an authenticated request to any Google Health API path relative to the v4 base URL, such
   * as `/users/me/pairedDevices`. Handles retries, token refresh, and error mapping.
   */
  async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    options: { query?: URLSearchParams; body?: unknown } = {},
  ): Promise<T> {
    const url = `${this.#baseUrl}${path}${options.query?.size ? `?${options.query.toString()}` : ""}`;
    const maxRetries = this.#options.retry?.maxRetries ?? 3;
    let refreshed = false;

    for (let attempt = 0; ; attempt++) {
      const accessToken = await this.#options.getAccessToken(false);
      let response: Response;
      try {
        response = await this.#send(method, url, accessToken, options.body);
      } catch (cause) {
        if (attempt < maxRetries) {
          await this.#delay(attempt);
          continue;
        }
        throw new WearKitError(
          "NETWORK_ERROR",
          `Could not reach the Google Health API (${method} ${path}).`,
          {
            cause,
          },
        );
      }

      if (response.ok) {
        const text = await response.text();
        return (text ? JSON.parse(text) : {}) as T;
      }

      if (response.status === 401 && !refreshed) {
        refreshed = true;
        await this.#options.getAccessToken(true);
        attempt--;
        continue;
      }

      if (RETRYABLE_STATUS.has(response.status) && attempt < maxRetries) {
        await response.body?.cancel();
        await this.#delay(attempt, retryAfterSeconds(response));
        continue;
      }

      throw await toWearKitError(response, method, path);
    }
  }

  async #send(method: string, url: string, accessToken: string, body: unknown): Promise<Response> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
    };
    const init: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(this.#options.timeoutMs ?? 30_000),
    };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return this.#options.fetch(url, init);
  }

  async #delay(attempt: number, retryAfter?: number): Promise<void> {
    const base = this.#options.retry?.baseDelayMs ?? 500;
    const max = this.#options.retry?.maxDelayMs ?? 8_000;
    const backoff = Math.min(max, base * 2 ** attempt);
    // Full jitter, but never shorter than Google's Retry-After hint (capped at 30 seconds).
    const jittered = Math.random() * backoff;
    const ms =
      retryAfter === undefined ? jittered : Math.max(jittered, Math.min(retryAfter, 30) * 1000);
    await (this.#options.sleep ?? sleep)(ms);
  }
}

function encodeDataType(dataType: string): string {
  if (!/^[a-z0-9-]+$/.test(dataType)) {
    throw new WearKitError(
      "INVALID_ARGUMENT",
      `"${dataType}" is not a valid Google Health data type identifier.`,
    );
  }
  return dataType;
}

function listQuery(options: ListDataPointsOptions): URLSearchParams {
  const query = new URLSearchParams();
  if (options.filter) query.set("filter", options.filter);
  if (options.pageSize !== undefined) query.set("pageSize", String(options.pageSize));
  if (options.pageToken) query.set("pageToken", options.pageToken);
  if (options.dataSourceFamily) {
    query.set("dataSourceFamily", dataSourceFamilyName(options.dataSourceFamily));
  }
  return query;
}

/** The full resource name the API expects; short forms such as "google-wearables" are rejected. */
export function dataSourceFamilyName(family: DataSourceFamily): string {
  return `users/me/dataSourceFamilies/${family}`;
}

function retryAfterSeconds(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, (date - Date.now()) / 1000);
}

async function toWearKitError(
  response: Response,
  method: string,
  path: string,
): Promise<WearKitError> {
  const body = (await response.json().catch(() => ({}))) as GoogleErrorBody;
  const status = body.error?.status;
  const errorInfo = body.error?.details?.find((detail) =>
    detail["@type"]?.endsWith("google.rpc.ErrorInfo"),
  );
  const reason = errorInfo?.reason;
  const providerMessage = body.error?.message;
  const details = {
    httpStatus: response.status,
    ...(status ? { providerStatus: status } : {}),
    ...(reason ? { providerReason: reason } : {}),
  };
  const where = `${method} ${path}`;

  if (reason === "ACCOUNT_NOT_LINKED") {
    const signupUrl = errorInfo?.metadata?.redirect_uri;
    return new WearKitError(
      "ACCOUNT_NOT_LINKED",
      "This Google account has no Google Health profile yet. The user must sign in to the Google Health app on their phone (and pair their device) before connecting.",
      { details: { ...details, ...(signupUrl ? { signupUrl } : {}) } },
    );
  }
  if (reason === "SERVICE_DISABLED" || reason === "API_DISABLED") {
    return new WearKitError(
      "CONFIG_INVALID",
      "The Google Health API is not enabled for this Google Cloud project. Enable health.googleapis.com in the Cloud console.",
      { details },
    );
  }
  if (response.status === 401) {
    return new WearKitError(
      "REAUTHORIZATION_REQUIRED",
      "Google rejected the access token even after a refresh. The user needs to connect again.",
      { details },
    );
  }
  if (response.status === 403) {
    return new WearKitError(
      "INSUFFICIENT_SCOPE",
      `The user hasn't granted the permission needed for ${where}.`,
      { details },
    );
  }
  if (response.status === 429) {
    const retryAfter = retryAfterSeconds(response);
    return new WearKitError(
      "RATE_LIMITED",
      "The Google Health API rate limit was exceeded (300 requests per minute per user).",
      {
        details: {
          ...details,
          ...(retryAfter === undefined ? {} : { retryAfterSeconds: retryAfter }),
        },
      },
    );
  }
  if (response.status === 400) {
    return new WearKitError(
      "INVALID_ARGUMENT",
      `The Google Health API rejected ${where}${providerMessage ? `: ${providerMessage}` : "."}`,
      { details },
    );
  }
  return new WearKitError(
    "PROVIDER_ERROR",
    `The Google Health API returned HTTP ${response.status} for ${where}.`,
    { details },
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
