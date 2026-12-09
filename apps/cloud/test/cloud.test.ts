import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createWearKit, createWearKitClient } from "wearkit";
import { handleApiRequest, resetApiState } from "@/server/api";
import { handleBadgeRequest } from "@/server/badge";
import { dashboardInsights, forgetInsights } from "@/server/insights";
import type { Cloud } from "@/server/context";
import { openDb, type Db } from "@/server/db";
import {
  accountForSession,
  createApiKey,
  createEmbed,
  createSession,
  dbTokenStore,
  deleteAccount,
  findOrCreateAccount,
  listApiKeys,
  revokeApiKey,
  revokeEmbed,
} from "@/server/store";

const NOW = Date.parse("2026-12-07T20:00:00Z");
let db: Db;
let cloud: Cloud;

beforeEach(async () => {
  resetApiState();
  db = await openDb("pglite:memory");
  cloud = {
    db,
    wearkit: createWearKit({
      mock: true,
      tokenStore: dbTokenStore(db),
      timeZone: "UTC",
      now: () => NOW,
    }),
  };
});

afterAll(async () => {
  await db.close();
});

/** Signs in through the mock Google consent, exactly as the callback route does. */
async function signIn(): Promise<string> {
  const { url, state } = cloud.wearkit.createAuthorization({});
  const callback = new URL(url);
  const connection = await cloud.wearkit.completeAuthorization({
    code: callback.searchParams.get("code") ?? "",
    state: callback.searchParams.get("state") ?? "",
    expectedState: state,
    resolveUserId: ({ healthUserId }) => findOrCreateAccount(db, healthUserId),
  });
  return connection.userId;
}

/** A WearKitClient whose requests go straight to the API handler. */
function client(apiKey: string) {
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) =>
    handleApiRequest(new Request(input, init), cloud, NOW);
  return createWearKitClient({
    apiKey,
    baseUrl: "https://cloud.test",
    fetch: fetchImpl,
  });
}

describe("sign-in", () => {
  it("creates one account per Google Health user and reuses it", async () => {
    const first = await signIn();
    const second = await signIn();
    expect(first).toMatch(/^acc_/);
    expect(second).toBe(first);
    expect(await cloud.wearkit.getConnection(first)).toMatchObject({
      healthUserId: "1000000000000000001",
    });
  });

  it("issues sessions that resolve to the account", async () => {
    const accountId = await signIn();
    const { token } = await createSession(db, accountId);
    expect(await accountForSession(db, token)).toBe(accountId);
    expect(await accountForSession(db, `${token}x`)).toBeNull();
    expect(await accountForSession(db, undefined)).toBeNull();
    const [row] = await db.query<{ token_hash: string }>("select token_hash from sessions");
    expect(row?.token_hash).not.toBe(token);
  });
});

describe("API keys", () => {
  it("read the account's data through the SDK client", async () => {
    const accountId = await signIn();
    const { key } = await createApiKey(db, accountId, "Personal site", [
      "steps",
      "sleep",
      "exercise",
    ]);
    const wearkit = client(key);

    expect(await wearkit.me()).toMatchObject({
      metrics: ["steps", "sleep", "exercise"],
      connected: true,
    });
    const day = await wearkit.getDailySummary("2026-12-06");
    expect(day.steps.status).toBe("available");
    expect(day.sleep.status).toBe("available");
    expect(day.heartRate.status).toBe("not_authorized");
    expect(
      await wearkit.getDailySummaries({ start: "2026-12-01", end: "2026-12-06" }),
    ).toHaveLength(6);
    expect((await wearkit.getSleep({ start: "2026-12-01", end: "2026-12-06" })).length).toBe(6);

    const insights = await wearkit.getInsights("2026-12-06");
    expect(insights.date).toBe("2026-12-06");
    expect(insights.sleepRegularity.status).toBe("available");
    expect(insights.sleepDebt.status).toBe("available");
    expect(insights.readiness.status).toBe("not_authorized");
    expect(insights.heartRateRhythm.status).toBe("not_authorized");
  });

  it("enforce the key's metrics, range limits, and revocation", async () => {
    const accountId = await signIn();
    const { key, record } = await createApiKey(db, accountId, "", ["steps"]);
    expect(record.name).toBe("Untitled key");
    const wearkit = client(key);
    await expect(
      wearkit.getSleep({ start: "2026-12-01", end: "2026-12-02" }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_SCOPE" });
    await expect(
      wearkit.getDailySummaries({ start: "2026-10-01", end: "2026-12-01" }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(wearkit.getDailySummary("2026-13-45")).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
      details: { httpStatus: 400 },
    });
    await expect(
      wearkit.getDailySummaries({ start: "2026-12-06", end: "2026-12-01" }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT", details: { httpStatus: 400 } });

    await revokeApiKey(db, accountId, record.id);
    resetApiState();
    await expect(wearkit.getDailySummary("2026-12-06")).rejects.toMatchObject({
      details: { httpStatus: 401 },
    });
    expect(await listApiKeys(db, accountId)).toEqual([]);
  });

  it("are stored only as hashes", async () => {
    const accountId = await signIn();
    const { key } = await createApiKey(db, accountId, "k", ["steps"]);
    const rows = await db.query("select * from api_keys");
    expect(JSON.stringify(rows)).not.toContain(key);
  });

  it("reject requests without a valid key", async () => {
    const response = await handleApiRequest(
      new Request("https://cloud.test/api/v1/summary"),
      cloud,
      NOW,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });

  it("are rate limited per key", async () => {
    const accountId = await signIn();
    const { key } = await createApiKey(db, accountId, "k", ["steps"]);
    const request = () =>
      handleApiRequest(
        new Request("https://cloud.test/api/v1/me", {
          headers: { authorization: `Bearer ${key}` },
        }),
        cloud,
        NOW,
      );
    for (let i = 0; i < 60; i++) expect((await request()).status).toBe(200);
    expect((await request()).status).toBe(429);
  });
});

describe("badges", () => {
  it("render today's value for allowed metrics only", async () => {
    const accountId = await signIn();
    const embed = await createEmbed(db, accountId, ["steps", "sleep"]);
    const badge = await handleBadgeRequest(
      new Request("https://cloud.test/b"),
      cloud,
      embed.token,
      "steps.svg",
      NOW,
    );
    expect(badge.status).toBe(200);
    expect(badge.headers.get("content-type")).toMatch(/image\/svg\+xml/);
    expect(badge.headers.get("cache-control")).toMatch(/max-age=600/);
    expect(await badge.text()).toMatch(/steps today: [\d,]+/);

    const forbidden = await handleBadgeRequest(
      new Request("https://cloud.test/b"),
      cloud,
      embed.token,
      "heartRate.svg",
      NOW,
    );
    expect(forbidden.status).toBe(404);

    await revokeEmbed(db, accountId, embed.token);
    const revoked = await handleBadgeRequest(
      new Request("https://cloud.test/b"),
      cloud,
      embed.token,
      "steps.svg",
      NOW,
    );
    expect(revoked.status).toBe(404);
  });
});

describe("account deletion", () => {
  it("removes the connection, keys, badges, and sessions", async () => {
    const accountId = await signIn();
    await createApiKey(db, accountId, "k", ["steps"]);
    await createEmbed(db, accountId, ["steps"]);
    await createSession(db, accountId);
    await cloud.wearkit.disconnect(accountId);
    await deleteAccount(db, accountId);
    for (const table of ["accounts", "connections", "sessions", "api_keys", "embeds"]) {
      expect(await db.query(`select 1 from ${table}`), table).toEqual([]);
    }
  });
});

describe("dashboard insights", () => {
  it("are computed once per account and day, and forgotten on request", async () => {
    const accountId = await signIn();
    const first = dashboardInsights(cloud, accountId, "2026-12-06", "UTC", NOW);
    expect(dashboardInsights(cloud, accountId, "2026-12-06", "UTC", NOW)).toBe(first);
    const insights = await first;
    expect(insights?.date).toBe("2026-12-06");
    expect(insights?.readiness.status).toBe("available");

    forgetInsights(accountId);
    expect(dashboardInsights(cloud, accountId, "2026-12-06", "UTC", NOW)).not.toBe(first);
    expect(await dashboardInsights(cloud, "nobody", "2026-12-06", "UTC", NOW)).toBeNull();
  });
});
