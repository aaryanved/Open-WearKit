import { handleApiRequest } from "@/server/api";
import { getCloud } from "@/server/context";

export async function GET(request: Request) {
  return handleApiRequest(request, await getCloud());
}
