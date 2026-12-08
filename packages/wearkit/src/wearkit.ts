import { createHash } from "node:crypto";
import { parseEncryptionKey, pkceChallenge, randomToken, Sealer } from "./crypto.js";
import { WearKitError } from "./errors.js";
import { GoogleHealthClient, type DataSourceFamily, type RetryOptions } from "./google/client.js";
import {
  buildAuthorizationUrl,
  exchangeAuthorizationCode,
  refreshAccessToken,
  revokeToken,
  type GoogleOAuthConfig,
} from "./google/oauth.js";
import {
  ALL_METRICS,
  isMetricName,
  metricsForScopes,
  scopesForMetrics,
  type MetricName,
} from "./metrics.js";
import { createMockFetch, MOCK_AUTHORIZATION_CODE_PREFIX } from "./mock/mock-fetch.js";
import { FileTokenStore, MemoryTokenStore, type TokenStore } from "./token-store.js";
import type { Connection } from "./types.js";
import { WearKitUser } from "./user.js";

export interface GoogleCredentials {
  /** OAuth 2.0 client ID of type "Web application", ending in `.apps.googleusercontent.com`. */
  clientId: string;
  /** OAuth 2.0 client secret. Server-side only: never expose it to a browser. */
  clientSecret: string;
  /**
   * Where Google redirects after consent. Must exactly match an "Authorized redirect URI" of the
   * OAuth client, for example `http://localhost:3000/api/wearkit/callback`.
   */
  redirectUri: string;
}

export interface WearKitConfig {
  /** Google OAuth client settings. Optional in mock mode. */
  google?: GoogleCredentials;
  /**
   * 32-byte key used to encrypt stored tokens and OAuth state, as base64, base64url, or hex.
   * Generate one with `npx wearkit keygen`. Optional in mock mode.
   */
  encryptionKey?: string;
  /**
   * Where encrypted connections are stored. Defaults to a {@link FileTokenStore} in
   * `.wearkit/connections` during development. Production deployments must pass a store backed by
   * a database, because serverless file systems are temporary.
   */
  tokenStore?: TokenStore;
  /** Metrics to request permission for when users connect. Defaults to every supported metric. */
  metrics?: readonly MetricName[];
  /**
   * Serve deterministic synthetic data instead of calling Google. No credentials are needed and
   * no network requests are made. Use it for development, demos, and tests.
   */
  mock?: boolean;
  /** IANA time zone used to decide what "today" is. Defaults to the server's time zone. */
  timeZone?: string;
  /** Which sources to read from. Defaults to `"all-sources"`, the API's default. */
  dataSourceFamily?: DataSourceFamily;
  /** Retry behavior for rate limits and transient errors. */
  retry?: RetryOptions;
  /** Custom fetch implementation, for proxies or tests. */
  fetch?: typeof fetch;
  /** Returns the current time in epoch milliseconds. For tests. */
  now?: () => number;
}

/** OAuth state lives for 10 minutes: long enough to finish consent, short enough to limit replay. */
const STATE_TTL_MS = 10 * 60 * 1000;
/** Refresh access tokens that expire within this margin, to avoid using a token that dies mid-request. */
const REFRESH_MARGIN_MS = 60 * 1000;
const MOCK_ENCRYPTION_KEY = createHash("sha256").update("wearkit-mock-mode").digest("base64url");
const MOCK_REDIRECT_URI = "http://localhost:3000/api/wearkit/callback";

interface StoredConnection {
  v: 1;
  provider: "google";
  healthUserId: string;
  accessToken: string;
  accessTokenExpiresAt: number;
  refreshToken: string;
  refreshTokenExpiresAt?: number;
  scopes: string[];
  connectedAt: number;
  updatedAt: number;
}

interface OAuthState {
  /** App user ID; absent in sign-in flows, where it is resolved from the Google Health identity. */
  u?: string;
  /** PKCE code verifier. */
  v: string;
  /** Expiry, epoch milliseconds. */
  e: number;
}

export interface CreateAuthorizationOptions {
  /**
   * Your application's ID for the signed-in user who is connecting. Omit it to use the consent
   * flow as sign-in ("Sign in with Google Health"): {@link WearKit.completeAuthorization} then
   * needs `resolveUserId` to map the verified Google Health identity to your user ID.
   */
  userId?: string;
  /** Metrics to request. Defaults to the metrics in the WearKit config. */
  metrics?: readonly MetricName[];
  /** Email address to pre-select on Google's account chooser. */
  loginHint?: string;
}

export interface Authorization {
  /** Redirect the user's browser here. */
  url: string;
  /**
   * The OAuth state. Store it in an HttpOnly cookie and pass it back to
   * {@link WearKit.completeAuthorization} together with the `state` query parameter, so a callback
   * can only be completed by the browser that started it.
   */
  state: string;
  /** RFC 3339 time after which the state is rejected. */
  expiresAt: string;
}

export interface CompleteAuthorizationOptions {
  /** The `code` query parameter of the callback request. */
  code: string;
  /** The `state` query parameter of the callback request. */
  state: string;
  /**
   * The state saved when the flow started, typically from a cookie. Strongly recommended: when
   * set, it must equal `state`, which blocks login CSRF.
   */
  expectedState?: string;
  /**
   * The currently signed-in user. When set, it must equal the user who started the flow, so a
   * callback URL can't attach an account to a different user.
   */
  userId?: string;
  /**
   * Required when the flow was started without a `userId` (sign-in). Called after Google confirms
   * the account, with its Google Health user ID; returns the user ID to store the connection under,
   * typically by finding or creating an account for that Google Health user.
   */
  resolveUserId?: (identity: { healthUserId: string }) => string | Promise<string>;
}

/**
 * The WearKit client. Create one per process with {@link createWearKit} or
 * {@link createWearKitFromEnv} and reuse it.
 */
export class WearKit {
  /** Whether this instance serves synthetic data. */
  readonly isMock: boolean;
  /** Metrics requested when users connect. */
  readonly metrics: readonly MetricName[];
  /** Time zone used for "today". `undefined` means the server's time zone. */
  readonly timeZone: string | undefined;

  readonly #oauth: GoogleOAuthConfig;
  readonly #sealer: Sealer;
  readonly #store: TokenStore;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #config: WearKitConfig;
  readonly #refreshes = new Map<string, Promise<StoredConnection>>();

  constructor(config: WearKitConfig) {
    this.#config = config;
    this.isMock = config.mock === true;
    this.metrics = validateMetrics(config.metrics ?? ALL_METRICS);
    this.timeZone = config.timeZone;
    this.#now = config.now ?? Date.now;

    if (this.isMock) {
      this.#oauth = {
        clientId: config.google?.clientId ?? "wearkit-mock.apps.googleusercontent.com",
        clientSecret: config.google?.clientSecret ?? "wearkit-mock-secret",
        redirectUri: config.google?.redirectUri ?? MOCK_REDIRECT_URI,
      };
      this.#fetch = createMockFetch({ now: this.#now });
    } else {
      this.#oauth = validateGoogleCredentials(config.google);
      this.#fetch = config.fetch ?? globalThis.fetch.bind(globalThis);
    }

    this.#sealer = new Sealer(
      parseEncryptionKey(config.encryptionKey ?? (this.isMock ? MOCK_ENCRYPTION_KEY : undefined)),
    );
    this.#store = config.tokenStore ?? defaultTokenStore(this.isMock);
  }

  /**
   * Starts the connection flow for a signed-in user. Redirect the browser to `url`, and keep
   * `state` in an HttpOnly cookie until the callback.
   */
  createAuthorization(options: CreateAuthorizationOptions): Authorization {
    const metrics = validateMetrics(options.metrics ?? this.metrics);
    const verifier = randomToken(48);
    const expiresAt = this.#now() + STATE_TTL_MS;
    const payload: OAuthState = { v: verifier, e: expiresAt };
    if (options.userId !== undefined) payload.u = validateUserId(options.userId);
    const state = this.#sealer.seal("oauth-state", "", JSON.stringify(payload));
    const scopes = scopesForMetrics(metrics);

    const url = this.isMock
      ? mockConsentUrl(this.#oauth.redirectUri, state, scopes)
      : buildAuthorizationUrl(this.#oauth, {
          scopes,
          state,
          codeChallenge: pkceChallenge(verifier),
          ...(options.loginHint ? { loginHint: options.loginHint } : {}),
        });

    return { url, state, expiresAt: new Date(expiresAt).toISOString() };
  }

  /**
   * Completes the connection flow from the OAuth callback: validates the state, exchanges the code
   * for tokens, confirms the user has a Google Health profile, and stores the encrypted tokens.
   */
  async completeAuthorization(options: CompleteAuthorizationOptions): Promise<Connection> {
    if (options.expectedState !== undefined && options.expectedState !== options.state) {
      throw new WearKitError(
        "OAUTH_STATE_INVALID",
        "The OAuth state doesn't match the one stored in this browser. Start the connection again.",
      );
    }
    const opened = this.#sealer.open("oauth-state", "", options.state);
    const state = opened === null ? null : (JSON.parse(opened) as OAuthState);
    if (!state) {
      throw new WearKitError(
        "OAUTH_STATE_INVALID",
        "The OAuth state is invalid. Start the connection again.",
      );
    }
    if (state.e < this.#now()) {
      throw new WearKitError(
        "OAUTH_STATE_INVALID",
        "The OAuth state has expired. Start the connection again.",
      );
    }
    if (state.u !== undefined && options.userId !== undefined && options.userId !== state.u) {
      throw new WearKitError(
        "OAUTH_STATE_INVALID",
        "The signed-in user is not the user who started this connection.",
      );
    }
    // Check before exchanging the code: an authorization code can only be used once.
    if (state.u === undefined && !options.resolveUserId) {
      throw new WearKitError(
        "INVALID_ARGUMENT",
        "This flow was started without a userId (sign-in), so completeAuthorization needs resolveUserId.",
      );
    }

    const tokens = await exchangeAuthorizationCode(
      this.#oauth,
      this.#fetch,
      options.code,
      state.v,
      this.#now(),
    );
    const refreshToken = tokens.refreshToken as string;

    if (metricsForScopes(tokens.scopes).length === 0) {
      await revokeToken(this.#fetch, refreshToken).catch(() => false);
      throw new WearKitError(
        "INSUFFICIENT_SCOPE",
        "The user didn't grant any of the health data permissions WearKit needs.",
        { details: { scopes: tokens.scopes } },
      );
    }

    const client = this.#client(() => Promise.resolve(tokens.accessToken));
    let healthUserId: string;
    let userId: string;
    try {
      const identity = await client.getIdentity();
      if (!identity.healthUserId) {
        throw new WearKitError("PROVIDER_ERROR", "The Google Health API returned no user ID.");
      }
      healthUserId = identity.healthUserId;
      userId =
        state.u ??
        validateUserId(
          await (options.resolveUserId as NonNullable<typeof options.resolveUserId>)({
            healthUserId,
          }),
        );
    } catch (error) {
      // Don't leave a dangling grant behind if the connection can't be completed.
      await revokeToken(this.#fetch, refreshToken).catch(() => false);
      throw error;
    }

    const previous = await this.#load(userId).catch(() => null);
    const now = this.#now();
    const connection: StoredConnection = {
      v: 1,
      provider: "google",
      healthUserId,
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: tokens.accessTokenExpiresAt,
      refreshToken,
      scopes: tokens.scopes,
      connectedAt: previous?.healthUserId === healthUserId ? previous.connectedAt : now,
      updatedAt: now,
      ...(tokens.refreshTokenExpiresAt
        ? { refreshTokenExpiresAt: tokens.refreshTokenExpiresAt }
        : {}),
    };
    await this.#save(userId, connection);

    // Replacing a connection to a different Google account: release the old grant.
    if (previous && previous.healthUserId !== healthUserId) {
      await revokeToken(this.#fetch, previous.refreshToken).catch(() => false);
    }
    return toConnection(userId, connection);
  }

  /**
   * The user's connection, or `null` if they haven't connected, or if the stored connection can't
   * be read (for example after the encryption key changed). Contains no tokens.
   */
  async getConnection(userId: string): Promise<Connection | null> {
    const stored = await this.#load(validateUserId(userId)).catch((error: unknown) => {
      if (error instanceof WearKitError && error.code === "REAUTHORIZATION_REQUIRED") return null;
      throw error;
    });
    return stored ? toConnection(userId, stored) : null;
  }

  /**
   * Disconnects the user: revokes WearKit's access at Google and deletes the stored tokens. The
   * stored tokens are deleted even if Google can't be reached; `revoked` reports whether Google
   * confirmed the revocation.
   */
  async disconnect(userId: string): Promise<{ revoked: boolean }> {
    validateUserId(userId);
    const stored = await this.#load(userId).catch(() => null);
    let revoked = false;
    if (stored) {
      revoked = await revokeToken(this.#fetch, stored.refreshToken).catch(() => false);
    }
    await this.#store.delete(userId);
    return { revoked };
  }

  /** Data access for one connected user. Cheap to create: it holds no state of its own. */
  user(userId: string): WearKitUser {
    validateUserId(userId);
    return new WearKitUser({
      userId,
      client: this.#client((force) => this.#accessToken(userId, force)),
      getConnection: () => this.getConnection(userId),
      requireConnection: async () => {
        const stored = await this.#load(userId);
        if (!stored) {
          throw new WearKitError(
            "NOT_CONNECTED",
            "This user hasn't connected a Google Health account.",
          );
        }
        return toConnection(userId, stored);
      },
      disconnect: () => this.disconnect(userId),
      now: this.#now,
      dataSourceFamily: this.#config.dataSourceFamily,
      timeZone: this.timeZone,
    });
  }

  #client(getAccessToken: (forceRefresh: boolean) => Promise<string>): GoogleHealthClient {
    return new GoogleHealthClient({
      fetch: this.#fetch,
      getAccessToken,
      ...(this.#config.retry ? { retry: this.#config.retry } : {}),
    });
  }

  async #accessToken(userId: string, forceRefresh: boolean): Promise<string> {
    const stored = await this.#load(userId);
    if (!stored) {
      throw new WearKitError(
        "NOT_CONNECTED",
        "This user hasn't connected a Google Health account.",
      );
    }
    if (!forceRefresh && stored.accessTokenExpiresAt - REFRESH_MARGIN_MS > this.#now()) {
      return stored.accessToken;
    }
    return (await this.#refresh(userId, stored)).accessToken;
  }

  /** Refreshes once per user at a time; concurrent callers share the in-flight refresh. */
  #refresh(userId: string, stored: StoredConnection): Promise<StoredConnection> {
    const inFlight = this.#refreshes.get(userId);
    if (inFlight) return inFlight;
    const refresh = (async () => {
      try {
        const tokens = await refreshAccessToken(
          this.#oauth,
          this.#fetch,
          stored.refreshToken,
          this.#now(),
        );
        const updated: StoredConnection = {
          ...stored,
          accessToken: tokens.accessToken,
          accessTokenExpiresAt: tokens.accessTokenExpiresAt,
          refreshToken: tokens.refreshToken ?? stored.refreshToken,
          scopes: tokens.scopes.length > 0 ? tokens.scopes : stored.scopes,
          updatedAt: this.#now(),
        };
        if (tokens.refreshTokenExpiresAt)
          updated.refreshTokenExpiresAt = tokens.refreshTokenExpiresAt;
        await this.#save(userId, updated);
        return updated;
      } catch (error) {
        if (error instanceof WearKitError && error.code === "REAUTHORIZATION_REQUIRED") {
          // The grant is gone for good; keeping the tokens would only cause repeated failures.
          await this.#store.delete(userId);
        }
        throw error;
      } finally {
        this.#refreshes.delete(userId);
      }
    })();
    this.#refreshes.set(userId, refresh);
    return refresh;
  }

  async #load(userId: string): Promise<StoredConnection | null> {
    const sealed = await this.#store.get(userId);
    if (sealed === null) return null;
    const opened = this.#sealer.open("tokens", userId, sealed);
    if (opened === null) {
      throw new WearKitError(
        "REAUTHORIZATION_REQUIRED",
        "The stored connection can't be decrypted. This happens when WEARKIT_ENCRYPTION_KEY changes. The user needs to connect again.",
      );
    }
    return JSON.parse(opened) as StoredConnection;
  }

  async #save(userId: string, connection: StoredConnection): Promise<void> {
    await this.#store.set(userId, this.#sealer.seal("tokens", userId, JSON.stringify(connection)));
  }
}

/** Creates a WearKit client from explicit configuration. */
export function createWearKit(config: WearKitConfig): WearKit {
  return new WearKit(config);
}

/**
 * Creates a WearKit client from environment variables:
 *
 * | Variable | Purpose |
 * | --- | --- |
 * | `WEARKIT_GOOGLE_CLIENT_ID` | OAuth client ID |
 * | `WEARKIT_GOOGLE_CLIENT_SECRET` | OAuth client secret |
 * | `WEARKIT_GOOGLE_REDIRECT_URI` | OAuth redirect URI |
 * | `WEARKIT_ENCRYPTION_KEY` | 32-byte key from `npx wearkit keygen` |
 * | `WEARKIT_MOCK` | `true` or `1` to serve synthetic data without credentials |
 * | `WEARKIT_METRICS` | Optional comma-separated metrics to request, such as `steps,sleep` |
 * | `WEARKIT_TIME_ZONE` | Optional IANA time zone for "today" |
 * | `WEARKIT_TOKEN_DIR` | Optional directory for the development file token store |
 *
 * Values in `overrides` take precedence over the environment.
 */
export function createWearKitFromEnv(
  overrides: Partial<WearKitConfig> = {},
  env: Record<string, string | undefined> = process.env,
): WearKit {
  const read = (name: string) => env[name]?.trim() ?? "";
  const mock = overrides.mock ?? /^(1|true|yes)$/i.test(read("WEARKIT_MOCK"));
  const config: WearKitConfig = { mock };

  if (mock) {
    // Mock mode needs nothing, but honors a configured redirect URI.
    if (read("WEARKIT_GOOGLE_REDIRECT_URI")) {
      config.google = {
        clientId: read("WEARKIT_GOOGLE_CLIENT_ID") || "wearkit-mock.apps.googleusercontent.com",
        clientSecret: read("WEARKIT_GOOGLE_CLIENT_SECRET") || "wearkit-mock-secret",
        redirectUri: read("WEARKIT_GOOGLE_REDIRECT_URI"),
      };
    }
  } else if (!overrides.google) {
    const required = [
      "WEARKIT_GOOGLE_CLIENT_ID",
      "WEARKIT_GOOGLE_CLIENT_SECRET",
      "WEARKIT_GOOGLE_REDIRECT_URI",
      "WEARKIT_ENCRYPTION_KEY",
    ];
    const missing = required.filter((name) => !read(name));
    if (missing.length > 0) {
      throw new WearKitError(
        "CONFIG_INVALID",
        `Missing environment variables: ${missing.join(", ")}. Run \`npx wearkit doctor\` for help, or set WEARKIT_MOCK=true to use synthetic data.`,
      );
    }
    config.google = {
      clientId: read("WEARKIT_GOOGLE_CLIENT_ID"),
      clientSecret: read("WEARKIT_GOOGLE_CLIENT_SECRET"),
      redirectUri: read("WEARKIT_GOOGLE_REDIRECT_URI"),
    };
  }
  if (read("WEARKIT_ENCRYPTION_KEY")) config.encryptionKey = read("WEARKIT_ENCRYPTION_KEY");
  if (env.WEARKIT_METRICS?.trim()) {
    config.metrics = validateMetrics(
      env.WEARKIT_METRICS.split(",")
        .map((metric) => metric.trim())
        .filter(Boolean),
    );
  }
  if (env.WEARKIT_TIME_ZONE?.trim()) config.timeZone = env.WEARKIT_TIME_ZONE.trim();
  if (env.WEARKIT_TOKEN_DIR?.trim() && !overrides.tokenStore) {
    config.tokenStore = new FileTokenStore(env.WEARKIT_TOKEN_DIR.trim());
  }
  return new WearKit({ ...config, ...overrides });
}

function defaultTokenStore(mock: boolean): TokenStore {
  if (process.env.NODE_ENV === "production") {
    if (mock) return sharedMockStore();
    throw new WearKitError(
      "CONFIG_INVALID",
      "No tokenStore was configured. In production, pass a tokenStore backed by your database to createWearKit(); the default file store only suits local development.",
    );
  }
  return new FileTokenStore(mock ? ".wearkit/mock-connections" : ".wearkit/connections");
}

/** One mock store per process, so module reloads in development keep mock connections. */
function sharedMockStore(): TokenStore {
  const key = Symbol.for("wearkit.mockTokenStore");
  const holder = globalThis as unknown as Record<symbol, TokenStore | undefined>;
  return (holder[key] ??= new MemoryTokenStore());
}

function validateGoogleCredentials(google: GoogleCredentials | undefined): GoogleOAuthConfig {
  if (!google) {
    throw new WearKitError(
      "CONFIG_INVALID",
      "Google credentials are required unless mock mode is enabled. Pass `google: { clientId, clientSecret, redirectUri }`.",
    );
  }
  const problems: string[] = [];
  if (!google.clientId.trim()) problems.push("clientId is empty");
  if (!google.clientSecret.trim()) problems.push("clientSecret is empty");
  let redirect: URL | null = null;
  try {
    redirect = new URL(google.redirectUri);
  } catch {
    problems.push("redirectUri is not a valid absolute URL");
  }
  if (redirect && redirect.protocol !== "https:" && !isLoopback(redirect.hostname)) {
    problems.push("redirectUri must use https unless it points to localhost");
  }
  if (problems.length > 0) {
    throw new WearKitError("CONFIG_INVALID", `Invalid Google credentials: ${problems.join("; ")}.`);
  }
  return {
    clientId: google.clientId.trim(),
    clientSecret: google.clientSecret.trim(),
    redirectUri: google.redirectUri,
  };
}

export function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function validateMetrics(metrics: readonly string[]): MetricName[] {
  const invalid = metrics.filter((metric) => !isMetricName(metric));
  if (invalid.length > 0) {
    throw new WearKitError(
      "CONFIG_INVALID",
      `Unknown metrics: ${invalid.join(", ")}. Supported metrics: ${ALL_METRICS.join(", ")}.`,
    );
  }
  if (metrics.length === 0) {
    throw new WearKitError("CONFIG_INVALID", "At least one metric must be requested.");
  }
  return [...new Set(metrics as MetricName[])];
}

function validateUserId(userId: string): string {
  if (typeof userId !== "string" || userId.length === 0 || userId.length > 256) {
    throw new WearKitError(
      "INVALID_ARGUMENT",
      "userId must be a non-empty string of at most 256 characters.",
    );
  }
  return userId;
}

function toConnection(userId: string, stored: StoredConnection): Connection {
  return {
    userId,
    provider: "google",
    healthUserId: stored.healthUserId,
    scopes: [...stored.scopes],
    metrics: metricsForScopes(stored.scopes),
    connectedAt: new Date(stored.connectedAt).toISOString(),
    refreshTokenExpiresAt: stored.refreshTokenExpiresAt
      ? new Date(stored.refreshTokenExpiresAt).toISOString()
      : null,
  };
}

/** In mock mode, "consent" is instant: send the browser straight back to the callback. */
function mockConsentUrl(redirectUri: string, state: string, scopes: readonly string[]): string {
  const url = new URL(redirectUri);
  url.searchParams.set(
    "code",
    `${MOCK_AUTHORIZATION_CODE_PREFIX}${Buffer.from(scopes.join(" ")).toString("base64url")}`,
  );
  url.searchParams.set("state", state);
  return url.toString();
}
