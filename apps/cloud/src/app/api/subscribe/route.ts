import { getDb } from "@/server/db";
import { handleSubscribe } from "@/server/waitlist";

export async function POST(request: Request) {
  return handleSubscribe(request, await getDb());
}
