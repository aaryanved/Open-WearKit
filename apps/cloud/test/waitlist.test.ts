import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { openDb, type Db } from "@/server/db";
import { handleSubscribe, normalizeEmail, resetWaitlistLimits } from "@/server/waitlist";

let db: Db;

beforeEach(async () => {
  resetWaitlistLimits();
  db = await openDb("pglite:memory");
});

afterAll(async () => {
  await db.close();
});

const post = (body: unknown, ip = "203.0.113.7") =>
  new Request("https://wearkit.test/api/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });

describe("waitlist", () => {
  it("stores a normalized email once and never reveals duplicates", async () => {
    expect((await handleSubscribe(post({ email: "  Ada@Example.com " }), db)).status).toBe(200);
    const again = await handleSubscribe(post({ email: "ada@example.com" }), db);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ ok: true });
    expect(await db.query("select email from waitlist")).toEqual([{ email: "ada@example.com" }]);
  });

  it("accepts form posts", async () => {
    const form = new FormData();
    form.set("email", "grace@example.org");
    const response = await handleSubscribe(
      new Request("https://wearkit.test/api/subscribe", { method: "POST", body: form }),
      db,
    );
    expect(response.status).toBe(200);
  });

  it("rejects invalid addresses", async () => {
    for (const email of ["", "nope", "a@b", "a b@c.com", "x".repeat(250) + "@example.com", 42]) {
      expect((await handleSubscribe(post({ email }), db)).status).toBe(400);
    }
    expect(normalizeEmail("ok@example.co")).toBe("ok@example.co");
  });

  it("silently drops bots that fill the hidden field", async () => {
    const response = await handleSubscribe(
      post({ email: "bot@example.com", website: "spam.example" }),
      db,
    );
    expect(await response.json()).toEqual({ ok: true });
    expect(await db.query("select email from waitlist")).toEqual([]);
  });

  it("limits attempts per address", async () => {
    for (let i = 0; i < 10; i++) {
      expect((await handleSubscribe(post({ email: `p${i}@example.com` }), db)).status).toBe(200);
    }
    expect((await handleSubscribe(post({ email: "p10@example.com" }), db)).status).toBe(429);
    expect(
      (await handleSubscribe(post({ email: "other@example.com" }, "198.51.100.2"), db)).status,
    ).toBe(200);
  });
});

describe("database", () => {
  it("creates a missing local database folder on first start", async () => {
    const root = await mkdtemp(join(tmpdir(), "wearkit-db-"));
    const local = await openDb(`pglite:${join(root, ".data", "pglite")}`);
    expect(await local.query("select count(*)::int as n from waitlist")).toEqual([{ n: 0 }]);
    await local.close();
  });
});
