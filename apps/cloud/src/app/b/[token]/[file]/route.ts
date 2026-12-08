import { handleBadgeRequest } from "@/server/badge";
import { getCloud } from "@/server/context";

export async function GET(
  request: Request,
  ctx: { params: Promise<{ token: string; file: string }> },
) {
  const { token, file } = await ctx.params;
  return handleBadgeRequest(request, await getCloud(), token, file);
}
