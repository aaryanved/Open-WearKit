import { getCloud } from "@/server/context";

export const dynamic = "force-dynamic";

/** For uptime checks: 200 when the app is configured and its database answers, 503 otherwise. */
export async function GET(): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  try {
    const { db } = await getCloud();
    await db.query("select 1");
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    console.error("[wearkit-cloud] health check failed:", error);
    return Response.json({ ok: false }, { status: 503, headers });
  }
}
