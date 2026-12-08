import { isWearKitError } from "wearkit";
import { getCloud } from "@/server/context";
import { cookieAttributes, OAUTH_COOKIE, SESSION_COOKIE } from "@/server/session";
import { createSession, findOrCreateAccount } from "@/server/store";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const clearState = `${OAUTH_COOKIE}=; ${cookieAttributes(request, "/api/wearkit", 0)}`;
  const back = (path: string, cookies: string[] = []) => {
    const headers = new Headers({
      location: new URL(path, url.origin).toString(),
      "cache-control": "no-store",
    });
    for (const cookie of [clearState, ...cookies]) headers.append("set-cookie", cookie);
    return new Response(null, { status: 302, headers });
  };

  const denied = url.searchParams.get("error");
  if (denied)
    return back(`/signin?error=${denied === "access_denied" ? "OAUTH_DENIED" : "OAUTH_FAILED"}`);

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = readCookie(request, OAUTH_COOKIE);
  if (!code || !state || !expected) return back("/signin?error=OAUTH_STATE_INVALID");

  const cloud = await getCloud();
  try {
    const connection = await cloud.wearkit.completeAuthorization({
      code,
      state,
      expectedState: expected,
      resolveUserId: ({ healthUserId }) => findOrCreateAccount(cloud.db, healthUserId),
    });
    const session = await createSession(cloud.db, connection.userId);
    return back("/dashboard", [
      `${SESSION_COOKIE}=${session.token}; ${cookieAttributes(request, "/", session.maxAge)}`,
    ]);
  } catch (error) {
    if (isWearKitError(error)) return back(`/signin?error=${error.code}`);
    throw error;
  }
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}
