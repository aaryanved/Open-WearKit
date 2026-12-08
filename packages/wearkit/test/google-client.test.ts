import { describe, expect, it, vi } from "vitest";
import { GoogleHealthClient } from "../src/google/client.js";
import { buildAuthorizationUrl, refreshAccessToken, revokeToken } from "../src/google/oauth.js";

type Handler = (request: Request) => Response | Promise<Response>;

function fakeFetch(...handlers: Handler[]) {
  const requests: Request[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const handler = handlers[Math.min(requests.length - 1, handlers.length - 1)] as Handler;
    return handler(request);
  });
  return { fetch: fetchImpl as unknown as typeof fetch, requests };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

function client(fetchImpl: typeof fetch, getAccessToken = vi.fn(() => Promise.resolve("token"))) {
  return {
    getAccessToken,
    api: new GoogleHealthClient({
      fetch: fetchImpl,
      getAccessToken,
      sleep: () => Promise.resolve(),
    }),
  };
}

describe("GoogleHealthClient", () => {
  it("sends authenticated requests to the v4 API", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, { healthUserId: "42" }));
    const { api } = client(fetch);
    await expect(api.getIdentity()).resolves.toEqual({ healthUserId: "42" });
    expect(requests[0]?.url).toBe("https://health.googleapis.com/v4/users/me/identity");
    expect(requests[0]?.headers.get("authorization")).toBe("Bearer token");
  });

  it("encodes list parameters with the full data source family name", async () => {
    const { fetch, requests } = fakeFetch(() => json(200, { dataPoints: [] }));
    const { api } = client(fetch);
    await api.listDataPoints("steps", {
      filter: 'steps.interval.civil_start_time >= "2026-12-01"',
      pageSize: 10,
      dataSourceFamily: "google-wearables",
    });
    const url = new URL(requests[0]?.url ?? "");
    expect(url.pathname).toBe("/v4/users/me/dataTypes/steps/dataPoints");
    expect(url.searchParams.get("filter")).toBe('steps.interval.civil_start_time >= "2026-12-01"');
    expect(url.searchParams.get("pageSize")).toBe("10");
    expect(url.searchParams.get("dataSourceFamily")).toBe(
      "users/me/dataSourceFamilies/google-wearables",
    );
  });

  it("rejects data type identifiers that could alter the path", async () => {
    const { fetch } = fakeFetch(() => json(200, {}));
    await expect(client(fetch).api.listDataPoints("../identity")).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
  });

  it("follows pagination", async () => {
    const { fetch, requests } = fakeFetch(
      () => json(200, { dataPoints: [{ name: "a" }], nextPageToken: "p2" }),
      () => json(200, { dataPoints: [{ name: "b" }] }),
    );
    const points = await client(fetch).api.listAllDataPoints("sleep");
    expect(points.map((point) => point.name)).toEqual(["a", "b"]);
    expect(new URL(requests[1]?.url ?? "").searchParams.get("pageToken")).toBe("p2");
  });

  it("retries rate limits and server errors, then succeeds", async () => {
    const { fetch, requests } = fakeFetch(
      () =>
        json(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED" } }, { "retry-after": "1" }),
      () => json(503, { error: { code: 503, status: "UNAVAILABLE" } }),
      () => json(200, { healthUserId: "42" }),
    );
    await expect(client(fetch).api.getIdentity()).resolves.toEqual({ healthUserId: "42" });
    expect(requests).toHaveLength(3);
  });

  it("gives up after the configured retries with RATE_LIMITED", async () => {
    const { fetch, requests } = fakeFetch(() =>
      json(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED" } }, { "retry-after": "7" }),
    );
    await expect(client(fetch).api.getIdentity()).rejects.toMatchObject({
      code: "RATE_LIMITED",
      details: { httpStatus: 429, retryAfterSeconds: 7 },
    });
    expect(requests).toHaveLength(4);
  });

  it("refreshes the token once after a 401", async () => {
    const { fetch, requests } = fakeFetch(
      () => json(401, { error: { code: 401, status: "UNAUTHENTICATED" } }),
      () => json(200, { healthUserId: "42" }),
    );
    const { api, getAccessToken } = client(fetch);
    await expect(api.getIdentity()).resolves.toEqual({ healthUserId: "42" });
    expect(getAccessToken).toHaveBeenCalledWith(true);
    expect(requests).toHaveLength(2);
  });

  it("asks for reauthorization when a refreshed token is still rejected", async () => {
    const { fetch } = fakeFetch(() =>
      json(401, { error: { code: 401, status: "UNAUTHENTICATED" } }),
    );
    await expect(client(fetch).api.getIdentity()).rejects.toMatchObject({
      code: "REAUTHORIZATION_REQUIRED",
    });
  });

  it("maps ACCOUNT_NOT_LINKED with Google's sign-up URL", async () => {
    const { fetch } = fakeFetch(() =>
      json(400, {
        error: {
          code: 400,
          status: "FAILED_PRECONDITION",
          message: "Account not linked",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              reason: "ACCOUNT_NOT_LINKED",
              metadata: { redirect_uri: "https://fitbit.google.com/auth/signup" },
            },
          ],
        },
      }),
    );
    await expect(client(fetch).api.getIdentity()).rejects.toMatchObject({
      code: "ACCOUNT_NOT_LINKED",
      details: {
        signupUrl: "https://fitbit.google.com/auth/signup",
        providerReason: "ACCOUNT_NOT_LINKED",
      },
    });
  });

  it("maps permission errors and disabled APIs", async () => {
    const denied = fakeFetch(() =>
      json(403, { error: { code: 403, status: "PERMISSION_DENIED" } }),
    );
    await expect(client(denied.fetch).api.getIdentity()).rejects.toMatchObject({
      code: "INSUFFICIENT_SCOPE",
    });

    const disabled = fakeFetch(() =>
      json(403, {
        error: {
          code: 403,
          status: "PERMISSION_DENIED",
          details: [
            { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" },
          ],
        },
      }),
    );
    await expect(client(disabled.fetch).api.getIdentity()).rejects.toMatchObject({
      code: "CONFIG_INVALID",
    });
  });

  it("retries network failures, then reports NETWORK_ERROR", async () => {
    const failing = vi.fn(() => Promise.reject(new TypeError("fetch failed")));
    const api = new GoogleHealthClient({
      fetch: failing,
      getAccessToken: () => Promise.resolve("token"),
      retry: { maxRetries: 2 },
      sleep: () => Promise.resolve(),
    });
    await expect(api.getIdentity()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(failing).toHaveBeenCalledTimes(3);
  });
});

describe("Google OAuth", () => {
  const config = {
    clientId: "client.apps.googleusercontent.com",
    clientSecret: "secret",
    redirectUri: "http://localhost:3000/api/wearkit/callback",
  };

  it("builds a consent URL for offline access with PKCE", () => {
    const url = new URL(
      buildAuthorizationUrl(config, {
        scopes: ["scope-a", "scope-b"],
        state: "s",
        codeChallenge: "c",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      scope: "scope-a scope-b",
      access_type: "offline",
      prompt: "consent",
      state: "s",
      code_challenge: "c",
      code_challenge_method: "S256",
    });
  });

  it("parses token responses, including Testing-mode refresh token expiry", async () => {
    const { fetch, requests } = fakeFetch(() =>
      json(200, {
        access_token: "at",
        expires_in: 3599,
        scope: "a b",
        refresh_token_expires_in: 604799,
      }),
    );
    const tokens = await refreshAccessToken(config, fetch, "rt", 1_000_000);
    expect(tokens).toEqual({
      accessToken: "at",
      accessTokenExpiresAt: 1_000_000 + 3_599_000,
      scopes: ["a", "b"],
      refreshTokenExpiresAt: 1_000_000 + 604_799_000,
    });
    const body = new URLSearchParams(await requests[0]?.text());
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("rt");
  });

  it.each([
    ["invalid_grant", "REAUTHORIZATION_REQUIRED"],
    ["invalid_client", "CONFIG_INVALID"],
    ["redirect_uri_mismatch", "CONFIG_INVALID"],
    ["server_error", "PROVIDER_ERROR"],
  ])("maps the %s token error to %s", async (error, code) => {
    const { fetch } = fakeFetch(() => json(400, { error }));
    await expect(refreshAccessToken(config, fetch, "rt", 0)).rejects.toMatchObject({ code });
  });

  it("treats already-invalid tokens as revoked", async () => {
    await expect(
      revokeToken(fakeFetch(() => new Response(null, { status: 200 })).fetch, "t"),
    ).resolves.toBe(true);
    await expect(
      revokeToken(fakeFetch(() => json(400, { error: "invalid_token" })).fetch, "t"),
    ).resolves.toBe(true);
    await expect(revokeToken(fakeFetch(() => json(500, {})).fetch, "t")).resolves.toBe(false);
  });
});
