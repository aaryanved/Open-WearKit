import { mkdtemp, readdir, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createWearKit,
  createWearKitFromEnv,
  FileTokenStore,
  generateEncryptionKey,
  GOOGLE_HEALTH_SCOPES,
  MemoryTokenStore,
  type MetricName,
  type WearKitConfig,
} from "../src/index.js";
import {
  createMockFetch,
  MOCK_AUTHORIZATION_CODE_PREFIX,
  MOCK_HEALTH_USER_ID,
} from "../src/mock/mock-fetch.js";

/** 2026-12-07 20:00 UTC: "today" is 2026-12-07 in UTC. */
const NOW = Date.parse("2026-12-07T20:00:00Z");

function setup(overrides: Partial<WearKitConfig> = {}) {
  let now = NOW;
  const store = new MemoryTokenStore();
  const clock = () => now;
  const wearkit = createWearKit({
    mock: true,
    tokenStore: store,
    timeZone: "UTC",
    now: clock,
    ...overrides,
  });
  return { wearkit, store, advance: (ms: number) => (now += ms) };
}

/** Runs the mock consent flow: follow the authorization URL to the callback and complete it. */
async function connect(
  wearkit: ReturnType<typeof createWearKit>,
  userId = "user-1",
  metrics?: MetricName[],
) {
  const { url, state } = wearkit.createAuthorization({ userId, ...(metrics ? { metrics } : {}) });
  const callback = new URL(url);
  return wearkit.completeAuthorization({
    code: callback.searchParams.get("code") ?? "",
    state: callback.searchParams.get("state") ?? "",
    expectedState: state,
    userId,
  });
}

describe("connecting an account", () => {
  it("connects, stores only encrypted tokens, and reports the connection", async () => {
    const { wearkit, store } = setup();
    const connection = await connect(wearkit);
    expect(connection).toMatchObject({
      userId: "user-1",
      provider: "google",
      healthUserId: MOCK_HEALTH_USER_ID,
      connectedAt: new Date(NOW).toISOString(),
      refreshTokenExpiresAt: null,
    });
    expect(connection.metrics).toHaveLength(11);
    const stored = await store.get("user-1");
    expect(stored).toMatch(/^wk1\./);
    expect(stored).not.toContain("wearkit-mock");
    expect(await wearkit.getConnection("user-1")).toEqual(connection);
  });

  it("requests only the scopes for the configured metrics", () => {
    const { wearkit } = setup({ metrics: ["steps", "sleep"] });
    const code =
      new URL(wearkit.createAuthorization({ userId: "u" }).url).searchParams.get("code") ?? "";
    const scopes = Buffer.from(
      code.slice(MOCK_AUTHORIZATION_CODE_PREFIX.length),
      "base64url",
    ).toString();
    expect(scopes.split(" ").sort()).toEqual(
      [GOOGLE_HEALTH_SCOPES.activityAndFitness, GOOGLE_HEALTH_SCOPES.sleep].sort(),
    );
  });

  it("builds a real Google consent URL outside mock mode", () => {
    const wearkit = createWearKit({
      google: {
        clientId: "id.apps.googleusercontent.com",
        clientSecret: "s",
        redirectUri: "https://app.example/cb",
      },
      encryptionKey: generateEncryptionKey(),
      tokenStore: new MemoryTokenStore(),
    });
    const url = new URL(wearkit.createAuthorization({ userId: "u", metrics: ["sleep"] }).url);
    expect(url.host).toBe("accounts.google.com");
    expect(url.searchParams.get("scope")).toBe(GOOGLE_HEALTH_SCOPES.sleep);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("access_type")).toBe("offline");
  });

  it("completes a real-mode flow against a Google-compatible backend", async () => {
    const store = new MemoryTokenStore();
    const wearkit = createWearKit({
      google: {
        clientId: "id.apps.googleusercontent.com",
        clientSecret: "s",
        redirectUri: "https://app.example/cb",
      },
      encryptionKey: generateEncryptionKey(),
      tokenStore: store,
      fetch: createMockFetch({ now: () => NOW }),
      now: () => NOW,
      timeZone: "UTC",
    });
    const { state } = wearkit.createAuthorization({ userId: "u" });
    const code =
      MOCK_AUTHORIZATION_CODE_PREFIX +
      Buffer.from(GOOGLE_HEALTH_SCOPES.activityAndFitness).toString("base64url");
    const connection = await wearkit.completeAuthorization({
      code,
      state,
      expectedState: state,
      userId: "u",
    });
    expect(connection.metrics).toEqual([
      "steps",
      "distance",
      "activeCalories",
      "totalCalories",
      "activeZoneMinutes",
      "exercise",
      "vo2Max",
    ]);
    const summary = await wearkit.user("u").getDailySummary("2026-12-06");
    expect(summary.vo2Max).toMatchObject({
      status: "available",
      value: { estimated: false },
    });
    expect(summary.steps.status).toBe("available");
    expect(summary.sleep.status).toBe("not_authorized");
  });

  it("rejects a state that doesn't match the browser's cookie", async () => {
    const { wearkit } = setup();
    const first = wearkit.createAuthorization({ userId: "u" });
    const second = wearkit.createAuthorization({ userId: "u" });
    await expect(
      wearkit.completeAuthorization({ code: "x", state: first.state, expectedState: second.state }),
    ).rejects.toMatchObject({ code: "OAUTH_STATE_INVALID" });
  });

  it("rejects tampered and expired state", async () => {
    const { wearkit, advance } = setup();
    const { state } = wearkit.createAuthorization({ userId: "u" });
    await expect(
      wearkit.completeAuthorization({ code: "x", state: state.slice(0, -2) + "AA" }),
    ).rejects.toMatchObject({
      code: "OAUTH_STATE_INVALID",
    });
    advance(11 * 60 * 1000);
    await expect(wearkit.completeAuthorization({ code: "x", state })).rejects.toThrow(/expired/);
  });

  it("refuses to attach an account to a different signed-in user", async () => {
    const { wearkit } = setup();
    const { url } = wearkit.createAuthorization({ userId: "alice" });
    const callback = new URL(url);
    await expect(
      wearkit.completeAuthorization({
        code: callback.searchParams.get("code") ?? "",
        state: callback.searchParams.get("state") ?? "",
        userId: "mallory",
      }),
    ).rejects.toMatchObject({ code: "OAUTH_STATE_INVALID" });
  });

  it("disconnects by revoking at Google and deleting the tokens", async () => {
    const { wearkit, store } = setup();
    await connect(wearkit);
    await expect(wearkit.disconnect("user-1")).resolves.toEqual({ revoked: true });
    expect(await store.get("user-1")).toBeNull();
    expect(await wearkit.getConnection("user-1")).toBeNull();
    await expect(wearkit.user("user-1").getDailySummary()).rejects.toMatchObject({
      code: "NOT_CONNECTED",
    });
    await expect(wearkit.disconnect("user-1")).resolves.toEqual({ revoked: false });
  });

  it("treats a connection encrypted with another key as needing reauthorization", async () => {
    const store = new MemoryTokenStore();
    const first = createWearKit({
      mock: true,
      tokenStore: store,
      encryptionKey: generateEncryptionKey(),
      now: () => NOW,
    });
    await connect(first);
    const second = createWearKit({
      mock: true,
      tokenStore: store,
      encryptionKey: generateEncryptionKey(),
      now: () => NOW,
    });
    expect(await second.getConnection("user-1")).toBeNull();
    await expect(second.user("user-1").getDailySummary("2026-12-06")).rejects.toMatchObject({
      code: "REAUTHORIZATION_REQUIRED",
    });
  });
});

describe("token refresh", () => {
  it("refreshes expired access tokens transparently, once for concurrent requests", async () => {
    const { wearkit, store, advance } = setup();
    await connect(wearkit);
    const before = await store.get("user-1");
    advance(2 * 60 * 60 * 1000);
    const user = wearkit.user("user-1");
    const results = await Promise.all([
      user.getDailySummary("2026-12-06"),
      user.getSleep({ start: "2026-12-01", end: "2026-12-06" }),
    ]);
    expect(results[0].steps.status).toBe("available");
    expect(await store.get("user-1")).not.toBe(before);
  });

  it("deletes the connection when Google rejects the refresh token", async () => {
    const { wearkit, store, advance } = setup();
    await connect(wearkit);
    // Revoke at Google directly, as a user would from their Google account settings.
    const sealed = await store.get("user-1");
    await wearkit.disconnect("user-1");
    await store.set("user-1", sealed ?? "");
    advance(2 * 60 * 60 * 1000);
    await expect(wearkit.user("user-1").getDailySummary("2026-12-06")).rejects.toMatchObject({
      code: "REAUTHORIZATION_REQUIRED",
    });
    expect(await store.get("user-1")).toBeNull();
  });
});

describe("reading data", () => {
  it("returns a complete summary for a past day", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    const day = await wearkit.user("user-1").getDailySummary("2026-12-06");
    expect(day.date).toBe("2026-12-06");
    for (const key of [
      "steps",
      "distanceMeters",
      "activeCaloriesKcal",
      "totalCaloriesKcal",
      "activeZoneMinutes",
      "heartRate",
      "restingHeartRateBpm",
      "heartRateVariability",
      "sleep",
      "exercises",
    ] as const) {
      expect(day[key].status, key).toBe("available");
    }
    expect(day.steps.value).toBeGreaterThan(1000);
    expect(day.distanceMeters.value).toBeCloseTo((day.steps.value ?? 0) * 0.762, 0);
    expect(day.sleep.value).toMatchObject({
      date: "2026-12-06",
      type: "stages",
      isMainSleep: true,
    });
    const sleep = day.sleep.value;
    expect(sleep?.minutesAsleep).toBe(
      (sleep?.stageMinutes.light ?? 0) +
        (sleep?.stageMinutes.deep ?? 0) +
        (sleep?.stageMinutes.rem ?? 0),
    );
    expect(sleep?.stages.length).toBeGreaterThan(4);
  });

  it("is deterministic", async () => {
    const a = setup();
    const b = setup();
    await connect(a.wearkit);
    await connect(b.wearkit);
    expect(await a.wearkit.user("user-1").getDailySummary("2026-11-20")).toEqual(
      await b.wearkit.user("user-1").getDailySummary("2026-11-20"),
    );
  });

  it("defaults to today, with partial data, and has no data for the future", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    const user = wearkit.user("user-1");
    const today = await user.getDailySummary();
    const yesterday = await user.getDailySummary("2026-12-06");
    expect(today.date).toBe("2026-12-07");
    expect(today.steps.status).toBe("available");
    const future = await user.getDailySummary("2026-12-09");
    expect(future.steps).toEqual({ status: "no_data", value: null });
    expect(future.sleep).toEqual({ status: "no_data", value: null });
    expect(future.exercises).toEqual({ status: "available", value: [] });
    expect(yesterday.steps.value).not.toBeNull();
  });

  it("reports metrics the user didn't grant as not_authorized without calling Google", async () => {
    const { wearkit } = setup();
    await connect(wearkit, "user-1", ["sleep"]);
    const day = await wearkit.user("user-1").getDailySummary("2026-12-06");
    expect(day.sleep.status).toBe("available");
    expect(day.steps).toEqual({ status: "not_authorized", value: null });
    expect(day.heartRate).toEqual({ status: "not_authorized", value: null });
    expect(day.exercises).toEqual({ status: "not_authorized", value: null });
  });

  it("limits a summary to selected metrics", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    const day = await wearkit.user("user-1").getDailySummary("2026-12-06", { metrics: ["steps"] });
    expect(day.steps.status).toBe("available");
    expect(day.sleep.status).toBe("not_authorized");
  });

  it("returns ranges longer than Google's 14-day rollup limit", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    const days = await wearkit
      .user("user-1")
      .getDailySummaries({ start: "2026-10-01", end: "2026-11-29" });
    expect(days).toHaveLength(60);
    expect(
      days.every(
        (day) =>
          day.heartRate.status === "available" && day.totalCaloriesKcal.status === "available",
      ),
    ).toBe(true);
    expect(days[0]?.date).toBe("2026-10-01");
    expect(days.at(-1)?.date).toBe("2026-11-29");
  });

  it("pages through sleep and exercise sessions", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    const user = wearkit.user("user-1");
    const sleep = await user.getSleep({ start: "2026-10-01", end: "2026-11-29" });
    expect(sleep).toHaveLength(60);
    expect(sleep[0]?.date).toBe("2026-10-01");
    const exercises = await user.getExercises({ start: "2026-10-01", end: "2026-11-29" });
    expect(exercises.length).toBeGreaterThan(10);
    expect(exercises[0]).toMatchObject({
      type: expect.stringMatching(/RUNNING|WALKING/) as string,
    });
  });

  it("returns heart rate and activity time series", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    const user = wearkit.user("user-1");
    const heartRate = await user.getHeartRateSeries({
      start: "2026-12-06T00:00:00Z",
      end: "2026-12-07T00:00:00Z",
    });
    expect(heartRate).toHaveLength(24);
    expect(heartRate[0]).toMatchObject({
      start: "2026-12-06T00:00:00.000Z",
      end: "2026-12-06T01:00:00.000Z",
    });
    const steps = await user.getTimeSeries("steps", {
      start: "2026-12-06T00:00:00Z",
      end: "2026-12-07T00:00:00Z",
      intervalMinutes: 30,
    });
    expect(steps).toHaveLength(48);
    const daily = await user.getDailySummary("2026-12-06");
    expect(steps.reduce((sum, point) => sum + point.value, 0)).toBeCloseTo(
      daily.steps.value ?? 0,
      -2,
    );
  });

  it("validates arguments", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    const user = wearkit.user("user-1");
    await expect(user.getDailySummary("12/06/2026")).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
    await expect(
      user.getDailySummaries({ start: "2026-01-01", end: "2026-12-01" }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    await expect(
      user.getHeartRateSeries({ start: "2026-11-01T00:00:00Z", end: "2026-12-01T00:00:00Z" }),
    ).rejects.toThrow(/14 days/);
    await expect(
      user.getTimeSeries("sleep" as "steps", {
        start: "2026-12-01T00:00:00Z",
        end: "2026-12-02T00:00:00Z",
      }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });

  it("exposes the raw Google client for other data types", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    await expect(wearkit.user("user-1").raw.getIdentity()).resolves.toMatchObject({
      healthUserId: MOCK_HEALTH_USER_ID,
    });
  });
});

describe("configuration", () => {
  it("validates Google credentials", () => {
    const base = { encryptionKey: generateEncryptionKey(), tokenStore: new MemoryTokenStore() };
    expect(() => createWearKit(base)).toThrow(
      expect.objectContaining({ code: "CONFIG_INVALID" }) as Error,
    );
    expect(() =>
      createWearKit({
        ...base,
        google: { clientId: "id", clientSecret: "s", redirectUri: "http://app.example/cb" },
      }),
    ).toThrow(/https/);
    expect(() =>
      createWearKit({
        ...base,
        google: { clientId: "id", clientSecret: "s", redirectUri: "http://localhost:3000/cb" },
      }),
    ).not.toThrow();
  });

  it("rejects unknown metrics", () => {
    expect(() => createWearKit({ mock: true, metrics: ["steps", "mood" as MetricName] })).toThrow(
      /Unknown metrics: mood/,
    );
  });

  it("reads configuration from the environment", () => {
    expect(() => createWearKitFromEnv({}, {})).toThrow(/WEARKIT_GOOGLE_CLIENT_ID/);
    const mock = createWearKitFromEnv(
      { tokenStore: new MemoryTokenStore() },
      { WEARKIT_MOCK: "true", WEARKIT_METRICS: "steps, sleep" },
    );
    expect(mock.isMock).toBe(true);
    expect(mock.metrics).toEqual(["steps", "sleep"]);
    const real = createWearKitFromEnv(
      { tokenStore: new MemoryTokenStore() },
      {
        WEARKIT_GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com",
        WEARKIT_GOOGLE_CLIENT_SECRET: "secret",
        WEARKIT_GOOGLE_REDIRECT_URI: "http://localhost:3000/api/wearkit/callback",
        WEARKIT_ENCRYPTION_KEY: generateEncryptionKey(),
        WEARKIT_TIME_ZONE: "Europe/London",
      },
    );
    expect(real.isMock).toBe(false);
    expect(real.timeZone).toBe("Europe/London");
  });
});

describe("FileTokenStore", () => {
  it("stores values in owner-only files named by hash", async () => {
    const directory = join(await mkdtemp(join(tmpdir(), "wearkit-")), "connections");
    const store = new FileTokenStore(directory);
    expect(await store.get("user/../1")).toBeNull();
    await store.set("user/../1", "sealed-value");
    expect(await store.get("user/../1")).toBe("sealed-value");
    const [file] = await readdir(directory);
    expect(file).toMatch(/^[0-9a-f]{32}\.connection$/);
    expect((await stat(join(directory, file ?? ""))).mode & 0o777).toBe(0o600);
    expect(await readFile(join(directory, file ?? ""), "utf8")).toBe("sealed-value");
    await store.delete("user/../1");
    await store.delete("user/../1");
    expect(await store.get("user/../1")).toBeNull();
  });
});

describe("Active Zone Minutes on days without any", () => {
  it("reports zero when Google omits the day but the device recorded steps", async () => {
    const { wearkit } = setup();
    await connect(wearkit);
    const user = wearkit.user("user-1");
    const days = await user.getDailySummaries({ start: "2026-10-01", end: "2026-11-29" });
    const raw = await user.raw.dailyRollUp("active-zone-minutes", {
      range: {
        start: { date: { year: 2026, month: 10, day: 1 } },
        end: { date: { year: 2026, month: 11, day: 30 } },
      },
      windowSizeDays: 1,
    });
    const reported = new Set(
      (raw.rollupDataPoints ?? []).map(
        (p) =>
          `2026-${String(p.civilStartTime?.date?.month).padStart(2, "0")}-${String(p.civilStartTime?.date?.day).padStart(2, "0")}`,
      ),
    );
    const omitted = days.filter((day) => !reported.has(day.date));
    expect(omitted.length).toBeGreaterThan(0);
    for (const day of omitted) {
      expect(day.steps.status).toBe("available");
      expect(day.activeZoneMinutes).toEqual({
        status: "available",
        value: { total: 0, fatBurn: 0, cardio: 0, peak: 0 },
      });
    }

    // Without step data for the day, a missing entry stays "no data".
    const onlyAzm = await user.getDailySummary(omitted[0]?.date, {
      metrics: ["activeZoneMinutes"],
    });
    expect(onlyAzm.activeZoneMinutes).toEqual({ status: "no_data", value: null });
  });
});

describe("sign-in with Google Health", () => {
  it("resolves the user from the verified Google Health identity", async () => {
    const { wearkit, store } = setup();
    const { url, state } = wearkit.createAuthorization({});
    const callback = new URL(url);
    const seen: string[] = [];
    const connection = await wearkit.completeAuthorization({
      code: callback.searchParams.get("code") ?? "",
      state: callback.searchParams.get("state") ?? "",
      expectedState: state,
      resolveUserId: ({ healthUserId }) => {
        seen.push(healthUserId);
        return `account-for-${healthUserId}`;
      },
    });
    expect(seen).toEqual([MOCK_HEALTH_USER_ID]);
    expect(connection.userId).toBe(`account-for-${MOCK_HEALTH_USER_ID}`);
    expect(await store.get(`account-for-${MOCK_HEALTH_USER_ID}`)).toMatch(/^wk1\./);
    const day = await wearkit.user(connection.userId).getDailySummary("2026-12-06");
    expect(day.steps.status).toBe("available");
  });

  it("requires resolveUserId before using the code", async () => {
    const { wearkit } = setup();
    const { url } = wearkit.createAuthorization({});
    const callback = new URL(url);
    await expect(
      wearkit.completeAuthorization({
        code: callback.searchParams.get("code") ?? "",
        state: callback.searchParams.get("state") ?? "",
      }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });

  it("revokes the grant when resolving the user fails", async () => {
    const { wearkit, store } = setup();
    const { url } = wearkit.createAuthorization({});
    const callback = new URL(url);
    await expect(
      wearkit.completeAuthorization({
        code: callback.searchParams.get("code") ?? "",
        state: callback.searchParams.get("state") ?? "",
        resolveUserId: () => Promise.reject(new Error("database down")),
      }),
    ).rejects.toThrow("database down");
    expect(await store.get(`account-for-${MOCK_HEALTH_USER_ID}`)).toBeNull();
  });
});
