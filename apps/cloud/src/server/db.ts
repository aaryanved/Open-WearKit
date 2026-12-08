/**
 * Database access. Production uses Postgres through DATABASE_URL. Development and tests use PGlite
 * (Postgres compiled to WebAssembly, running in-process), so no database server is needed:
 * DATABASE_URL=pglite:.data/pglite stores it on disk, and pglite:memory keeps it in memory.
 */

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

const SCHEMA = `
create table if not exists accounts (
  id text primary key,
  health_user_id text not null unique,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz not null default now()
);
create table if not exists connections (
  account_id text primary key references accounts(id) on delete cascade,
  value text not null,
  updated_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key,
  account_id text not null references accounts(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists api_keys (
  id text primary key,
  account_id text not null references accounts(id) on delete cascade,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  metrics text[] not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create table if not exists embeds (
  token text primary key,
  account_id text not null references accounts(id) on delete cascade,
  metrics text[] not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create table if not exists waitlist (
  email text primary key,
  created_at timestamptz not null default now()
);
create index if not exists api_keys_account on api_keys(account_id);
create index if not exists embeds_account on embeds(account_id);
`;

export async function openDb(url = process.env.DATABASE_URL): Promise<Db> {
  if (!url && process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required in production. Use a Postgres connection string.");
  }
  if (!url || url.startsWith("pglite:")) {
    const { PGlite } = await import("@electric-sql/pglite");
    const location = url ? url.slice("pglite:".length) : ".data/pglite";
    if (location !== "memory") {
      // PGlite doesn't create missing parent folders (such as .data/ on a fresh checkout).
      const { mkdir } = await import("node:fs/promises");
      await mkdir(location, { recursive: true });
    }
    const pg = location === "memory" ? new PGlite() : new PGlite(location);
    await pg.exec(SCHEMA);
    return {
      query: async <T>(sql: string, params: unknown[] = []) =>
        (await pg.query<T>(sql, params)).rows,
      close: () => pg.close(),
    };
  }
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: 5 });
  await pool.query(SCHEMA);
  return {
    query: async <T>(sql: string, params: unknown[] = []) =>
      (await pool.query(sql, params)).rows as T[],
    close: () => pool.end(),
  };
}

/** One database per process, kept across development reloads. */
export function getDb(): Promise<Db> {
  const holder = globalThis as unknown as { __wearkitCloudDb?: Promise<Db> };
  holder.__wearkitCloudDb ??= openDb();
  return holder.__wearkitCloudDb;
}
