import { createHash, randomBytes } from "node:crypto";
import { isMetricName, type MetricName, type TokenStore } from "wearkit";
import type { Db } from "./db";

const SESSION_DAYS = 30;

export const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const random = (bytes: number) => randomBytes(bytes).toString("base64url");

// Accounts -----------------------------------------------------------------------------------

/** Finds the account for a Google Health user, creating it on first sign-in. */
export async function findOrCreateAccount(db: Db, healthUserId: string): Promise<string> {
  const id = `acc_${random(12)}`;
  const rows = await db.query<{ id: string }>(
    `insert into accounts (id, health_user_id) values ($1, $2)
     on conflict (health_user_id) do update set last_sign_in_at = now()
     returning id`,
    [id, healthUserId],
  );
  return (rows[0] as { id: string }).id;
}

export async function deleteAccount(db: Db, accountId: string): Promise<void> {
  // Sessions, keys, embeds, and the stored connection are removed by cascade.
  await db.query("delete from accounts where id = $1", [accountId]);
}

// Sessions -----------------------------------------------------------------------------------

export async function createSession(
  db: Db,
  accountId: string,
): Promise<{ token: string; maxAge: number }> {
  const token = random(32);
  await db.query(
    `insert into sessions (token_hash, account_id, expires_at)
     values ($1, $2, now() + make_interval(days => $3))`,
    [hash(token), accountId, SESSION_DAYS],
  );
  return { token, maxAge: SESSION_DAYS * 86_400 };
}

export async function accountForSession(db: Db, token: string | undefined): Promise<string | null> {
  if (!token) return null;
  const rows = await db.query<{ account_id: string }>(
    "select account_id from sessions where token_hash = $1 and expires_at > now()",
    [hash(token)],
  );
  return rows[0]?.account_id ?? null;
}

export async function deleteSession(db: Db, token: string | undefined): Promise<void> {
  if (token) await db.query("delete from sessions where token_hash = $1", [hash(token)]);
}

// API keys -----------------------------------------------------------------------------------

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  metrics: MetricName[];
  createdAt: string;
  lastUsedAt: string | null;
}

export async function createApiKey(
  db: Db,
  accountId: string,
  name: string,
  metrics: readonly string[],
): Promise<{ key: string; record: ApiKeyRecord }> {
  const allowed = validMetrics(metrics);
  const key = `wk_${random(32)}`;
  const id = `key_${random(9)}`;
  const prefix = key.slice(0, 10);
  const cleanName = name.trim().slice(0, 60) || "Untitled key";
  const rows = await db.query<{ created_at: Date }>(
    `insert into api_keys (id, account_id, name, prefix, key_hash, metrics)
     values ($1, $2, $3, $4, $5, $6) returning created_at`,
    [id, accountId, cleanName, prefix, hash(key), allowed],
  );
  return {
    key,
    record: {
      id,
      name: cleanName,
      prefix,
      metrics: allowed,
      createdAt: iso(rows[0]?.created_at),
      lastUsedAt: null,
    },
  };
}

export async function listApiKeys(db: Db, accountId: string): Promise<ApiKeyRecord[]> {
  const rows = await db.query<{
    id: string;
    name: string;
    prefix: string;
    metrics: string[];
    created_at: Date;
    last_used_at: Date | null;
  }>(
    `select id, name, prefix, metrics, created_at, last_used_at from api_keys
     where account_id = $1 and revoked_at is null order by created_at desc`,
    [accountId],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    metrics: validMetrics(row.metrics),
    createdAt: iso(row.created_at),
    lastUsedAt: row.last_used_at ? iso(row.last_used_at) : null,
  }));
}

export async function revokeApiKey(db: Db, accountId: string, id: string): Promise<void> {
  await db.query(
    "update api_keys set revoked_at = now() where id = $1 and account_id = $2 and revoked_at is null",
    [id, accountId],
  );
}

/** Looks up an API key by its plaintext value. Records when it was last used. */
export async function findApiKey(
  db: Db,
  key: string,
): Promise<{ id: string; accountId: string; metrics: MetricName[] } | null> {
  if (!/^wk_[A-Za-z0-9_-]{20,}$/.test(key)) return null;
  const rows = await db.query<{ id: string; account_id: string; metrics: string[] }>(
    `update api_keys set last_used_at = now()
     where key_hash = $1 and revoked_at is null
     returning id, account_id, metrics`,
    [hash(key)],
  );
  const row = rows[0];
  return row ? { id: row.id, accountId: row.account_id, metrics: validMetrics(row.metrics) } : null;
}

// Embeds -------------------------------------------------------------------------------------

export interface EmbedRecord {
  token: string;
  metrics: MetricName[];
  createdAt: string;
}

/**
 * Embed tokens are public by design: they appear in image URLs on the owner's website, and grant
 * read access to today's values of the chosen metrics only.
 */
export async function createEmbed(
  db: Db,
  accountId: string,
  metrics: readonly string[],
): Promise<EmbedRecord> {
  const allowed = validMetrics(metrics);
  const token = `pub_${random(18)}`;
  const rows = await db.query<{ created_at: Date }>(
    "insert into embeds (token, account_id, metrics) values ($1, $2, $3) returning created_at",
    [token, accountId, allowed],
  );
  return { token, metrics: allowed, createdAt: iso(rows[0]?.created_at) };
}

export async function listEmbeds(db: Db, accountId: string): Promise<EmbedRecord[]> {
  const rows = await db.query<{ token: string; metrics: string[]; created_at: Date }>(
    "select token, metrics, created_at from embeds where account_id = $1 and revoked_at is null order by created_at desc",
    [accountId],
  );
  return rows.map((row) => ({
    token: row.token,
    metrics: validMetrics(row.metrics),
    createdAt: iso(row.created_at),
  }));
}

export async function revokeEmbed(db: Db, accountId: string, token: string): Promise<void> {
  await db.query(
    "update embeds set revoked_at = now() where token = $1 and account_id = $2 and revoked_at is null",
    [token, accountId],
  );
}

export async function findEmbed(
  db: Db,
  token: string,
): Promise<{ accountId: string; metrics: MetricName[] } | null> {
  if (!/^pub_[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const rows = await db.query<{ account_id: string; metrics: string[] }>(
    "select account_id, metrics from embeds where token = $1 and revoked_at is null",
    [token],
  );
  const row = rows[0];
  return row ? { accountId: row.account_id, metrics: validMetrics(row.metrics) } : null;
}

// WearKit token store -----------------------------------------------------------------------

/** Stores each account's encrypted Google connection. WearKit only ever passes ciphertext. */
export function dbTokenStore(db: Db): TokenStore {
  return {
    get: async (accountId) =>
      (
        await db.query<{ value: string }>("select value from connections where account_id = $1", [
          accountId,
        ])
      )[0]?.value ?? null,
    set: async (accountId, value) => {
      await db.query(
        `insert into connections (account_id, value) values ($1, $2)
         on conflict (account_id) do update set value = excluded.value, updated_at = now()`,
        [accountId, value],
      );
    },
    delete: async (accountId) => {
      await db.query("delete from connections where account_id = $1", [accountId]);
    },
  };
}

function validMetrics(metrics: readonly string[]): MetricName[] {
  const unique = [...new Set(metrics.filter(isMetricName))];
  if (unique.length === 0) throw new Error("Choose at least one metric.");
  return unique;
}

function iso(value: Date | string | undefined): string {
  return value ? new Date(value).toISOString() : new Date().toISOString();
}
