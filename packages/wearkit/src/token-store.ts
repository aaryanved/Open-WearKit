import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Persists each user's connection. WearKit encrypts connections before it calls the store, so
 * every value a store receives is an opaque, encrypted string: implementations never see OAuth
 * tokens in plaintext.
 *
 * Implement this interface to keep connections in your own database. A single table with a
 * `user_id` primary key and a `text` column is enough:
 *
 * ```ts
 * const tokenStore: TokenStore = {
 *   get: async (userId) => (await db.wearkitConnection.findUnique({ where: { userId } }))?.value ?? null,
 *   set: async (userId, value) => {
 *     await db.wearkitConnection.upsert({ where: { userId }, create: { userId, value }, update: { value } });
 *   },
 *   delete: async (userId) => { await db.wearkitConnection.deleteMany({ where: { userId } }); },
 * };
 * ```
 */
export interface TokenStore {
  /** Returns the stored value for the user, or `null` if there is none. */
  get(userId: string): Promise<string | null>;
  /** Stores or replaces the value for the user. */
  set(userId: string, value: string): Promise<void>;
  /** Removes the value for the user. Must not throw if there is none. */
  delete(userId: string): Promise<void>;
}

/**
 * Keeps connections in memory. Everything is lost when the process exits, so use it for tests,
 * scripts, and mock mode only.
 */
export class MemoryTokenStore implements TokenStore {
  readonly #values = new Map<string, string>();

  get(userId: string): Promise<string | null> {
    return Promise.resolve(this.#values.get(userId) ?? null);
  }

  set(userId: string, value: string): Promise<void> {
    this.#values.set(userId, value);
    return Promise.resolve();
  }

  delete(userId: string): Promise<void> {
    this.#values.delete(userId);
    return Promise.resolve();
  }
}

/**
 * Keeps each user's encrypted connection in its own file inside a directory, readable only by the
 * current OS user. Intended for local development and single-machine tools such as the WearKit CLI.
 *
 * Don't use it on serverless platforms: their file systems are temporary and not shared between
 * instances.
 */
export class FileTokenStore implements TokenStore {
  readonly directory: string;

  constructor(directory = ".wearkit/connections") {
    this.directory = directory;
  }

  async get(userId: string): Promise<string | null> {
    try {
      return (await readFile(this.#path(userId), "utf8")).trim() || null;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async set(userId: string, value: string): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const target = this.#path(userId);
    const temporary = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporary, value, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, target);
  }

  async delete(userId: string): Promise<void> {
    await rm(this.#path(userId), { force: true });
  }

  /** File names are hashes, so user IDs can't escape the directory and aren't visible on disk. */
  #path(userId: string): string {
    const name = createHash("sha256").update(userId, "utf8").digest("hex").slice(0, 32);
    return join(this.directory, `${name}.connection`);
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT"
  );
}
