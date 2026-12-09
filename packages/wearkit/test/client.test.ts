import { describe, expect, it, vi } from "vitest";
import { createWearKitClient } from "../src/index.js";

function fakeFetch(status: number, body: unknown) {
  const calls: Request[] = [];
  const fetchImpl = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    calls.push(new Request(input, init));
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  });
  return { fetch: fetchImpl as unknown as typeof fetch, calls };
}

describe("WearKitClient", () => {
  it("sends the API key and query to WearKit Cloud", async () => {
    const { fetch, calls } = fakeFetch(200, { date: "2026-12-07" });
    const client = createWearKitClient({
      apiKey: "wk_test",
      baseUrl: "https://cloud.example/",
      timeZone: "Europe/Paris",
      fetch,
    });
    await expect(client.getDailySummary("2026-12-07")).resolves.toEqual({ date: "2026-12-07" });
    const url = new URL(calls[0]?.url ?? "");
    expect(url.origin + url.pathname).toBe("https://cloud.example/api/v1/summary");
    expect(url.searchParams.get("date")).toBe("2026-12-07");
    expect(url.searchParams.get("tz")).toBe("Europe/Paris");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer wk_test");
  });

  it("uses this machine's time zone unless one is given", async () => {
    const { fetch, calls } = fakeFetch(200, { date: "2026-12-07" });
    await createWearKitClient({ apiKey: "wk_test", baseUrl: "https://c.example", fetch }).me();
    const tz = new URL(calls[0]?.url ?? "").searchParams.get("tz");
    expect(tz).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("maps WearKit Cloud errors to WearKitError codes", async () => {
    const expired = fakeFetch(409, {
      error: { code: "REAUTHORIZATION_REQUIRED", message: "Sign in again." },
    });
    await expect(
      createWearKitClient({
        apiKey: "wk_x",
        baseUrl: "https://c.example",
        fetch: expired.fetch,
      }).getDailySummary(),
    ).rejects.toMatchObject({ code: "REAUTHORIZATION_REQUIRED", message: "Sign in again." });

    const badKey = fakeFetch(401, { error: { code: "UNAUTHENTICATED", message: "Bad key" } });
    await expect(
      createWearKitClient({
        apiKey: "wk_x",
        baseUrl: "https://c.example",
        fetch: badKey.fetch,
      }).me(),
    ).rejects.toMatchObject({ code: "CONFIG_INVALID", details: { httpStatus: 401 } });
  });

  it("requires a key and an address", () => {
    vi.stubEnv("WEARKIT_API_KEY", "");
    vi.stubEnv("WEARKIT_API_URL", "");
    expect(() => createWearKitClient({ baseUrl: "https://c.example" })).toThrow(/WEARKIT_API_KEY/);
    expect(() => createWearKitClient({ apiKey: "wk_x" })).toThrow(/WEARKIT_API_URL/);
    vi.unstubAllEnvs();
  });
});
