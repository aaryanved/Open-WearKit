#!/usr/bin/env node
// Prints the early-access list as CSV (email, joined_at), oldest first.
// Usage: DATABASE_URL=postgres://... pnpm --filter wearkit-cloud waitlist > waitlist.csv
//        (with no DATABASE_URL it reads the local development database in .data/pglite)
const url = process.env.DATABASE_URL;
const sql = "select email, created_at from waitlist order by created_at";
let rows;
if (!url || url.startsWith("pglite:")) {
  const { PGlite } = await import("@electric-sql/pglite");
  const location = url ? url.slice("pglite:".length) : ".data/pglite";
  const { existsSync } = await import("node:fs");
  if (!existsSync(location)) {
    process.stderr.write(
      `No database at ${location}. Set DATABASE_URL to read the production list.\n`,
    );
    process.exit(1);
  }
  const db = new PGlite(location);
  rows = (await db.query(sql)).rows;
  await db.close();
} else {
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  rows = (await client.query(sql)).rows;
  await client.end();
}
const quote = (value) => `"${String(value).replace(/"/g, '""')}"`;
process.stdout.write("email,joined_at\n");
for (const row of rows)
  process.stdout.write(`${quote(row.email)},${quote(new Date(row.created_at).toISOString())}\n`);
process.stderr.write(`${rows.length} sign-up${rows.length === 1 ? "" : "s"}\n`);
