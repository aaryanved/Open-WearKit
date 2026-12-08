import { cookies } from "next/headers";
import { getCloud, type Cloud } from "./context";
import { accountForSession } from "./store";

export const SESSION_COOKIE = "wk_session";
export const OAUTH_COOKIE = "wk_oauth";
export const TZ_COOKIE = "wk_tz";

/** The signed-in account for server components and server actions, or null. */
export async function currentAccount(): Promise<{ cloud: Cloud; accountId: string } | null> {
  const store = await cookies();
  const cloud = await getCloud();
  const accountId = await accountForSession(cloud.db, store.get(SESSION_COOKIE)?.value);
  return accountId ? { cloud, accountId } : null;
}

/** The visitor's IANA time zone, as reported by their browser, if known and valid. */
export async function visitorTimeZone(): Promise<string | undefined> {
  const value = (await cookies()).get(TZ_COOKIE)?.value;
  if (!value) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return value;
  } catch {
    return undefined;
  }
}

export function cookieAttributes(request: Request, path: string, maxAge: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
