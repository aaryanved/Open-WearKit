import { getCloud } from "@/server/context";
import { cookieAttributes, OAUTH_COOKIE } from "@/server/session";

/** Starts "Sign in with Google": one consent screen signs the person in and grants health data. */
export async function GET(request: Request) {
  const { wearkit } = await getCloud();
  const authorization = wearkit.createAuthorization({});
  // Mock consent is an immediate redirect; send it to this app's own callback on any host.
  const target = wearkit.isMock
    ? new URL(`/api/wearkit/callback${new URL(authorization.url).search}`, request.url).toString()
    : authorization.url;
  const headers = new Headers({ location: target, "cache-control": "no-store" });
  headers.append(
    "set-cookie",
    `${OAUTH_COOKIE}=${authorization.state}; ${cookieAttributes(request, "/api/wearkit", 600)}`,
  );
  return new Response(null, { status: 302, headers });
}
