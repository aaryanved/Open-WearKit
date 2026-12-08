/**
 * Early-access sign-ups from the landing page: an email address and when it was added, nothing
 * else. The response is the same whether or not the address was already on the list, so the form
 * can't be used to find out who signed up.
 */
import type { Db } from "./db";

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const LIMIT = 10; // sign-ups per IP address per window
const WINDOW_MS = 10 * 60 * 1000;
const attempts = new Map<string, number[]>();

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

export async function addToWaitlist(db: Db, email: string): Promise<void> {
  await db.query("insert into waitlist (email) values ($1) on conflict (email) do nothing", [
    email,
  ]);
}

export async function handleSubscribe(
  request: Request,
  db: Db,
  now = Date.now(),
): Promise<Response> {
  if (request.method !== "POST") return reply(405, { ok: false, error: "use POST" });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const recent = (attempts.get(ip) ?? []).filter((time) => time > now - WINDOW_MS);
  if (recent.length >= LIMIT)
    return reply(429, { ok: false, error: "too many attempts, try again later" });
  recent.push(now);
  attempts.set(ip, recent);

  let body: Record<string, unknown>;
  try {
    const type = request.headers.get("content-type") ?? "";
    body = type.includes("application/json")
      ? ((await request.json()) as Record<string, unknown>)
      : Object.fromEntries(await request.formData());
  } catch {
    return reply(400, { ok: false, error: "invalid request" });
  }

  // Bots fill the hidden "website" field; pretend success and store nothing.
  if (typeof body.website === "string" && body.website.trim() !== "")
    return reply(200, { ok: true });

  const email = normalizeEmail(body.email);
  if (!email) return reply(400, { ok: false, error: "that doesn't look like an email address" });
  await addToWaitlist(db, email);
  return reply(200, { ok: true });
}

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** For tests. */
export function resetWaitlistLimits(): void {
  attempts.clear();
}
