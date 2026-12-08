import { createWearKitFromEnv, type WearKit } from "wearkit";
import { getDb, type Db } from "./db";
import { dbTokenStore } from "./store";

export interface Cloud {
  db: Db;
  wearkit: WearKit;
}

/**
 * The database and WearKit client, created once per process. WearKit reads WEARKIT_* variables:
 * the Google OAuth client, WEARKIT_ENCRYPTION_KEY, and WEARKIT_GOOGLE_REDIRECT_URI, which must
 * point to this app's /api/wearkit/callback.
 */
export function getCloud(): Promise<Cloud> {
  const holder = globalThis as unknown as { __wearkitCloud?: Promise<Cloud> };
  holder.__wearkitCloud ??= (async () => {
    const db = await getDb();
    return { db, wearkit: createWearKitFromEnv({ tokenStore: dbTokenStore(db) }) };
  })();
  return holder.__wearkitCloud;
}
