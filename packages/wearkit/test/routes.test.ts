import { describe, expect, it } from "vitest";
import { createRouteHandlers, createWearKit, MemoryTokenStore } from "../src/index.js";

const NOW = Date.parse("2026-12-07T20:00:00Z");
const ORIGIN = "http://localhost:3000";

function setup(userId: string | null = "user-1") {
  const wearkit = createWearKit({
    mock: true,
    tokenStore: new MemoryTokenStore(),
    timeZone: "UTC",
    now: () => NOW,
  });
  let currentUser = userId;
  const routes = createRouteHandlers(() => wearkit, {
    getUserId: () => currentUser,
    afterConnectUrl: "/dashboard",
  });
  return { wearkit, routes, signInAs: (id: string | null) => (currentUser = id) };
}

const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { headers });

/** Follows the connect flow like a browser: connect → (mock consent) → callback, carrying the cookie. */
async function connect(routes: ReturnType<typeof setup>["routes"], query = "") {
  const start = await routes.GET(get(`/api/wearkit/connect${query}`));
  expect(start.status).toBe(302);
  const cookie = (start.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const consentUrl = new URL(start.headers.get("location") ?? "");
  const callback = await routes.GET(get(consentUrl.pathname + consentUrl.search, { cookie }));
  return { start, callback, cookie };
}

describe("route handlers", () => {
  it("connects through the full redirect flow", async () => {
    const { routes } = setup();
    const { start, callback } = await connect(routes);
    expect(start.headers.get("set-cookie")).toMatch(
      /^wearkit_oauth=.+; Path=\/api\/wearkit; HttpOnly; SameSite=Lax; Max-Age=600$/,
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/dashboard?wearkit=connected");
    expect(callback.headers.get("set-cookie")).toMatch(/Max-Age=0/);

    const status = (await (await routes.GET(get("/api/wearkit/status"))).json()) as {
      connected: boolean;
      mock: boolean;
      connection: unknown;
    };
    expect(status.connected).toBe(true);
    expect(status.mock).toBe(true);
    expect(JSON.stringify(status)).not.toMatch(/wearkit-mock-(access|refresh)/);
  });

  it("marks the state cookie Secure on https", async () => {
    const { routes } = setup();
    const response = await routes.GET(new Request("https://app.example/api/wearkit/connect"));
    expect(response.headers.get("set-cookie")).toMatch(/; Secure$/);
  });

  it("honors safe returnTo paths and ignores open redirects", async () => {
    const { routes } = setup();
    expect((await connect(routes, "?returnTo=/settings")).callback.headers.get("location")).toBe(
      "/settings?wearkit=connected",
    );
    expect(
      (await connect(routes, "?returnTo=//evil.example")).callback.headers.get("location"),
    ).toBe("/dashboard?wearkit=connected");
    // A tab (%09) or backslash (%5C) could turn "/x/evil" into "//evil" in a browser.
    for (const evil of ["/%09/evil.example", "/%5C/evil.example", "https://evil.example"]) {
      expect((await connect(routes, `?returnTo=${evil}`)).callback.headers.get("location")).toBe(
        "/dashboard?wearkit=connected",
      );
    }
  });

  it("rejects a callback without the browser's state cookie (login CSRF)", async () => {
    const { routes } = setup();
    const start = await routes.GET(get("/api/wearkit/connect"));
    const consentUrl = new URL(start.headers.get("location") ?? "");
    const callback = await routes.GET(get(consentUrl.pathname + consentUrl.search));
    expect(callback.headers.get("location")).toBe("/dashboard?wearkit_error=OAUTH_STATE_INVALID");
  });

  it("rejects a callback completed by a different signed-in user", async () => {
    const { routes, signInAs } = setup();
    const start = await routes.GET(get("/api/wearkit/connect"));
    const cookie = (start.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const consentUrl = new URL(start.headers.get("location") ?? "");
    signInAs("user-2");
    const callback = await routes.GET(get(consentUrl.pathname + consentUrl.search, { cookie }));
    expect(callback.headers.get("location")).toBe("/dashboard?wearkit_error=OAUTH_STATE_INVALID");
  });

  it("reports consent denial from Google", async () => {
    const { routes } = setup();
    const response = await routes.GET(get("/api/wearkit/callback?error=access_denied"));
    expect(response.headers.get("location")).toBe("/dashboard?wearkit_error=OAUTH_DENIED");
  });

  it("requires a signed-in user", async () => {
    const { routes } = setup(null);
    expect((await routes.GET(get("/api/wearkit/connect"))).status).toBe(401);
    expect((await routes.GET(get("/api/wearkit/status"))).status).toBe(401);
  });

  it("validates requested metrics", async () => {
    const { routes } = setup();
    const response = await routes.GET(get("/api/wearkit/connect?metrics=steps,mood"));
    expect(response.status).toBe(400);
  });

  it("serves daily summaries as JSON, with error codes", async () => {
    const { routes } = setup();
    const notConnected = await routes.GET(get("/api/wearkit/summary"));
    expect(notConnected.status).toBe(409);
    expect(await notConnected.json()).toMatchObject({ error: { code: "NOT_CONNECTED" } });

    await connect(routes);
    const response = await routes.GET(get("/api/wearkit/summary?date=2026-12-06"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      date: "2026-12-06",
      steps: { status: "available" },
    });

    const invalid = await routes.GET(get("/api/wearkit/summary?date=yesterday"));
    expect(invalid.status).toBe(400);
  });

  it("disconnects same-origin requests and blocks cross-site ones", async () => {
    const { routes } = setup();
    await connect(routes);
    const crossSite = await routes.POST(
      new Request(`${ORIGIN}/api/wearkit/disconnect`, {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(crossSite.status).toBe(403);
    const sameSite = await routes.POST(
      new Request(`${ORIGIN}/api/wearkit/disconnect`, {
        method: "POST",
        headers: { origin: ORIGIN },
      }),
    );
    expect(await sameSite.json()).toEqual({ revoked: true });
    expect(await (await routes.GET(get("/api/wearkit/status"))).json()).toMatchObject({
      connected: false,
    });
  });

  it("returns 404 for unknown routes and unconfigured webhooks", async () => {
    const { routes } = setup();
    expect((await routes.GET(get("/api/wearkit/nope"))).status).toBe(404);
    expect(
      (await routes.POST(new Request(`${ORIGIN}/api/wearkit/webhook`, { method: "POST" }))).status,
    ).toBe(404);
  });
});

describe("mock mode on any port", () => {
  it("sends mock consent back to the app's own callback", async () => {
    const wearkit = createWearKit({ mock: true, tokenStore: new MemoryTokenStore() });
    const routes = createRouteHandlers(wearkit, { getUserId: () => "u" });
    const response = await routes.GET(new Request("http://localhost:3123/api/wearkit/connect"));
    expect(response.headers.get("location")).toMatch(
      /^http:\/\/localhost:3123\/api\/wearkit\/callback\?code=/,
    );
  });
});
