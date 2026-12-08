/**
 * Ready-made HTTP routes for connecting accounts and reading data, built on the standard `Request`
 * and `Response` types. They work in Next.js route handlers and any other Fetch API server
 * (Hono, Remix, Bun, Deno, and so on). Mount them on a catch-all route:
 *
 * ```ts
 * // app/api/wearkit/[...wearkit]/route.ts
 * import { createRouteHandlers } from "wearkit";
 * import { getWearKit, getUserId } from "@/lib/wearkit";
 *
 * export const { GET, POST } = createRouteHandlers(getWearKit, { getUserId });
 * ```
 *
 * | Route | Purpose |
 * | --- | --- |
 * | `GET  {basePath}/connect` | Starts the Google consent flow for the signed-in user |
 * | `GET  {basePath}/callback` | OAuth redirect URI; stores the connection |
 * | `GET  {basePath}/status` | The signed-in user's connection, as JSON (no tokens) |
 * | `GET  {basePath}/summary?date=YYYY-MM-DD` | A daily summary, as JSON |
 * | `POST {basePath}/disconnect` | Revokes access and deletes stored tokens |
 * | `POST {basePath}/webhook` | Google Health webhook endpoint, if configured |
 */
import { isWearKitError, WearKitError, type WearKitErrorCode } from "./errors.js";
import { isMetricName, type MetricName } from "./metrics.js";
import type { WearKit } from "./wearkit.js";
import { createWebhookHandler, type WebhookHandlerOptions } from "./webhooks.js";

export interface RouteHandlerOptions {
  /**
   * Returns your application's ID for the signed-in user, or `null` if nobody is signed in. Read it
   * from your own session or auth library. WearKit trusts this value: it decides whose account is
   * connected and whose data is returned.
   */
  getUserId: (request: Request) => string | null | Promise<string | null>;
  /** Path the routes are mounted under. Default `/api/wearkit`. */
  basePath?: string;
  /** Where to send the browser after connecting, unless `?returnTo=` was given. Default `/`. */
  afterConnectUrl?: string;
  /** Enables `POST {basePath}/webhook`. */
  webhook?: WebhookHandlerOptions;
}

export interface RouteHandlers {
  GET: (request: Request) => Promise<Response>;
  POST: (request: Request) => Promise<Response>;
}

const STATE_COOKIE = "wearkit_oauth";

/** Creates the WearKit route handlers. Pass a factory to create the client lazily on first request. */
export function createRouteHandlers(
  wearkit: WearKit | (() => WearKit),
  options: RouteHandlerOptions,
): RouteHandlers {
  const basePath = normalizeBasePath(options.basePath ?? "/api/wearkit");
  const afterConnect = safeReturnPath(options.afterConnectUrl) ?? "/";
  const client = typeof wearkit === "function" ? wearkit : () => wearkit;
  let webhook: ((request: Request) => Promise<Response>) | null = null;
  const webhookHandler = () =>
    (webhook ??= options.webhook ? createWebhookHandler(options.webhook) : null);

  const route = (request: Request) => {
    const path = new URL(request.url).pathname;
    return path.startsWith(`${basePath}/`)
      ? path.slice(basePath.length + 1).replace(/\/$/, "")
      : null;
  };

  return {
    GET: (request) =>
      handle(async () => {
        switch (route(request)) {
          case "connect":
            return connect(request, client(), options, basePath, afterConnect);
          case "callback":
            return callback(request, client(), options, basePath, afterConnect);
          case "status":
            return status(request, client(), options);
          case "summary":
            return summary(request, client(), options);
          default:
            return json(404, { error: { code: "NOT_FOUND", message: "Unknown WearKit route." } });
        }
      }),
    POST: (request) =>
      handle(async () => {
        switch (route(request)) {
          case "disconnect":
            return disconnect(request, client(), options);
          case "webhook": {
            const handler = webhookHandler();
            return handler
              ? handler(request)
              : json(404, {
                  error: { code: "NOT_FOUND", message: "Webhooks are not configured." },
                });
          }
          default:
            return json(404, { error: { code: "NOT_FOUND", message: "Unknown WearKit route." } });
        }
      }),
  };
}

async function connect(
  request: Request,
  wearkit: WearKit,
  options: RouteHandlerOptions,
  basePath: string,
  afterConnect: string,
): Promise<Response> {
  const userId = await options.getUserId(request);
  if (!userId)
    return json(401, {
      error: { code: "UNAUTHENTICATED", message: "Sign in before connecting a device." },
    });

  const url = new URL(request.url);
  const metricsParam = url.searchParams.get("metrics");
  let metrics: MetricName[] | undefined;
  if (metricsParam) {
    const requested = metricsParam.split(",").map((metric) => metric.trim());
    const unknown = requested.filter((metric) => !isMetricName(metric));
    if (unknown.length > 0) {
      throw new WearKitError("INVALID_ARGUMENT", `Unknown metrics: ${unknown.join(", ")}.`);
    }
    metrics = requested as MetricName[];
  }
  const returnTo = safeReturnPath(url.searchParams.get("returnTo")) ?? afterConnect;
  const authorization = wearkit.createAuthorization({ userId, ...(metrics ? { metrics } : {}) });

  const cookie = Buffer.from(JSON.stringify({ s: authorization.state, r: returnTo })).toString(
    "base64url",
  );
  // Mock consent is an immediate redirect to the callback. Send it to this app's own callback
  // route, so mock mode works on any host and port without configuring a redirect URI.
  const target = wearkit.isMock
    ? new URL(`${basePath}/callback${new URL(authorization.url).search}`, request.url).toString()
    : authorization.url;
  return redirect(target, [setCookie(request, basePath, cookie, 600)]);
}

async function callback(
  request: Request,
  wearkit: WearKit,
  options: RouteHandlerOptions,
  basePath: string,
  afterConnect: string,
): Promise<Response> {
  const url = new URL(request.url);
  const cookie = readCookie(request, STATE_COOKIE);
  const saved = cookie ? parseStateCookie(cookie) : null;
  const returnTo = saved?.r ?? afterConnect;
  const clear = setCookie(request, basePath, "", 0);
  const back = (params: Record<string, string>) => {
    const target = new URL(returnTo, url.origin);
    for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
    return redirect(target.pathname + target.search, [clear]);
  };

  const providerError = url.searchParams.get("error");
  if (providerError)
    return back({
      wearkit_error: providerError === "access_denied" ? "OAUTH_DENIED" : "OAUTH_FAILED",
    });

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !saved) return back({ wearkit_error: "OAUTH_STATE_INVALID" });

  const userId = await options.getUserId(request);
  if (!userId) return back({ wearkit_error: "UNAUTHENTICATED" });

  try {
    await wearkit.completeAuthorization({ code, state, expectedState: saved.s, userId });
  } catch (error) {
    if (isWearKitError(error)) return back({ wearkit_error: error.code });
    throw error;
  }
  return back({ wearkit: "connected" });
}

async function status(
  request: Request,
  wearkit: WearKit,
  options: RouteHandlerOptions,
): Promise<Response> {
  const userId = await options.getUserId(request);
  if (!userId) return json(401, { error: { code: "UNAUTHENTICATED", message: "Not signed in." } });
  const connection = await wearkit.getConnection(userId);
  return json(200, { connected: connection !== null, connection, mock: wearkit.isMock });
}

async function summary(
  request: Request,
  wearkit: WearKit,
  options: RouteHandlerOptions,
): Promise<Response> {
  const userId = await options.getUserId(request);
  if (!userId) return json(401, { error: { code: "UNAUTHENTICATED", message: "Not signed in." } });
  const date = new URL(request.url).searchParams.get("date") ?? undefined;
  return json(200, await wearkit.user(userId).getDailySummary(date));
}

async function disconnect(
  request: Request,
  wearkit: WearKit,
  options: RouteHandlerOptions,
): Promise<Response> {
  if (!isSameOrigin(request)) {
    return json(403, {
      error: { code: "FORBIDDEN", message: "Cross-site requests are not allowed." },
    });
  }
  const userId = await options.getUserId(request);
  if (!userId) return json(401, { error: { code: "UNAUTHENTICATED", message: "Not signed in." } });
  return json(200, await wearkit.disconnect(userId));
}

const ERROR_STATUS: Partial<Record<WearKitErrorCode, number>> = {
  INVALID_ARGUMENT: 400,
  NOT_CONNECTED: 409,
  REAUTHORIZATION_REQUIRED: 409,
  ACCOUNT_NOT_LINKED: 409,
  INSUFFICIENT_SCOPE: 403,
  OAUTH_STATE_INVALID: 400,
  RATE_LIMITED: 429,
  CONFIG_INVALID: 500,
};

async function handle(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (isWearKitError(error)) {
      return json(ERROR_STATUS[error.code] ?? 502, { error: error.toJSON() });
    }
    // Unknown errors may carry sensitive context; don't echo them to the client.
    console.error("[wearkit] Unexpected error in route handler:", error);
    return json(500, { error: { code: "INTERNAL", message: "Internal error." } });
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function redirect(location: string, cookies: string[]): Response {
  const headers = new Headers({ location, "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
}

function setCookie(request: Request, path: string, value: string, maxAge: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${STATE_COOKIE}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function parseStateCookie(value: string): { s: string; r: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      s?: unknown;
      r?: unknown;
    };
    if (typeof parsed.s !== "string") return null;
    return {
      s: parsed.s,
      r: safeReturnPath(typeof parsed.r === "string" ? parsed.r : null) ?? "/",
    };
  } catch {
    return null;
  }
}

/** Only same-site relative paths are allowed, which prevents open redirects. */
function safeReturnPath(value: string | null | undefined): string | null {
  if (!value?.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  // Browsers strip tabs and newlines from URLs, so "/\t/evil.example" would become "//evil.example".
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

/** Blocks cross-site POSTs from browsers, which always send Origin or Sec-Fetch-Site on POST. */
function isSameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const origin = request.headers.get("origin");
  return origin === null || origin === new URL(request.url).origin;
}

function normalizeBasePath(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}
