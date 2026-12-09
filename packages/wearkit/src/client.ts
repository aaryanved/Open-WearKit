import { WearKitError, type WearKitErrorCode } from "./errors.js";
import type { MetricName } from "./metrics.js";
import type { Insights } from "./insights/index.js";
import type { DailySummary, ExerciseSession, SleepSession } from "./types.js";

export interface WearKitClientOptions {
  /** A personal API key from your WearKit Cloud dashboard. Defaults to `WEARKIT_API_KEY`. */
  apiKey?: string;
  /** The WearKit Cloud address, such as `https://wearkit.example`. Defaults to `WEARKIT_API_URL`. */
  baseUrl?: string;
  /**
   * IANA time zone that decides what "today" is, such as `America/New_York`. Defaults to this
   * machine's time zone. On servers that run in UTC, pass the user's time zone.
   */
  timeZone?: string;
  /** Custom fetch implementation, for tests or proxies. */
  fetch?: typeof fetch;
}

export interface CloudRange {
  /** First date, `YYYY-MM-DD`, inclusive. */
  start: string;
  /** Last date, `YYYY-MM-DD`, inclusive. */
  end: string;
}

export interface KeyInfo {
  /** Metrics this key may read. */
  metrics: MetricName[];
  /** Whether the account's Google connection is active. */
  connected: boolean;
  /** Metrics the account granted at Google. */
  grantedMetrics: MetricName[];
  connectedAt: string | null;
}

/**
 * Reads your own wearable data from WearKit Cloud with a personal API key. No Google Cloud setup
 * is needed: you sign in to WearKit Cloud with Google once, create a key there, and use it here.
 *
 * ```ts
 * const wearkit = createWearKitClient({ apiKey: process.env.WEARKIT_API_KEY });
 * const today = await wearkit.getDailySummary();
 * ```
 *
 * Keys are secret: use this on servers, in scripts, and in build steps, never in browser code.
 */
export class WearKitClient {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #timeZone: string;
  readonly #fetch: typeof fetch;

  constructor(options: WearKitClientOptions = {}) {
    const apiKey = options.apiKey ?? process.env.WEARKIT_API_KEY;
    const baseUrl = options.baseUrl ?? process.env.WEARKIT_API_URL;
    if (!apiKey) {
      throw new WearKitError("CONFIG_INVALID", "No API key. Pass apiKey or set WEARKIT_API_KEY.");
    }
    if (!baseUrl) {
      throw new WearKitError(
        "CONFIG_INVALID",
        "No WearKit Cloud address. Pass baseUrl or set WEARKIT_API_URL.",
      );
    }
    this.#apiKey = apiKey;
    this.#baseUrl = baseUrl.replace(/\/+$/, "");
    this.#timeZone = options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  /** What this key can read, and whether the account is connected. */
  me(): Promise<KeyInfo> {
    return this.#get<KeyInfo>("me");
  }

  /** One day's summary. Defaults to today in the configured time zone. */
  getDailySummary(date?: string): Promise<DailySummary> {
    return this.#get<DailySummary>("summary", { date });
  }

  /** Summaries from `start` to `end` (inclusive), oldest first. At most 31 days. */
  getDailySummaries(range: CloudRange): Promise<DailySummary[]> {
    return this.#get<DailySummary[]>("summaries", { start: range.start, end: range.end });
  }

  /** Sleep sessions that ended in the range. The key must include `sleep`. */
  getSleep(range: CloudRange): Promise<SleepSession[]> {
    return this.#get<SleepSession[]>("sleep", { start: range.start, end: range.end });
  }

  /** Exercise sessions that started in the range. The key must include `exercise`. */
  getExercises(range: CloudRange): Promise<ExerciseSession[]> {
    return this.#get<ExerciseSession[]>("exercises", { start: range.start, end: range.end });
  }

  /**
   * Derived insights for a day (defaults to today): recovery, training load, sleep regularity and
   * debt, the daily heart rate rhythm, and more. Each insight only uses metrics the key may read.
   */
  getInsights(date?: string): Promise<Insights> {
    return this.#get<Insights>("insights", { date });
  }

  async #get<T>(route: string, query: Record<string, string | undefined> = {}): Promise<T> {
    const url = new URL(`${this.#baseUrl}/api/v1/${route}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
    url.searchParams.set("tz", this.#timeZone);
    let response: Response;
    try {
      response = await this.#fetch(url, {
        headers: { authorization: `Bearer ${this.#apiKey}`, accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (cause) {
      throw new WearKitError(
        "NETWORK_ERROR",
        `Could not reach WearKit Cloud at ${this.#baseUrl}.`,
        {
          cause,
        },
      );
    }
    const body = (await response.json().catch(() => null)) as
      T | { error?: { code?: string; message?: string } } | null;
    if (response.ok) return body as T;
    const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new WearKitError(
      cloudCode(error?.code, response.status),
      error?.message ?? `WearKit Cloud returned HTTP ${response.status}.`,
      { details: { httpStatus: response.status } },
    );
  }
}

/** Creates a {@link WearKitClient} for WearKit Cloud. */
export function createWearKitClient(options: WearKitClientOptions = {}): WearKitClient {
  return new WearKitClient(options);
}

const KNOWN: ReadonlySet<string> = new Set<WearKitErrorCode>([
  "CONFIG_INVALID",
  "NOT_CONNECTED",
  "REAUTHORIZATION_REQUIRED",
  "ACCOUNT_NOT_LINKED",
  "INSUFFICIENT_SCOPE",
  "RATE_LIMITED",
  "INVALID_ARGUMENT",
  "PROVIDER_ERROR",
  "NETWORK_ERROR",
]);

function cloudCode(code: string | undefined, status: number): WearKitErrorCode {
  if (code && KNOWN.has(code)) return code as WearKitErrorCode;
  if (status === 401) return "CONFIG_INVALID"; // invalid or revoked API key
  if (status === 403) return "INSUFFICIENT_SCOPE";
  if (status === 429) return "RATE_LIMITED";
  if (status === 400) return "INVALID_ARGUMENT";
  return "PROVIDER_ERROR";
}
