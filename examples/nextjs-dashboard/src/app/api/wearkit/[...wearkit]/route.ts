import { createRouteHandlers } from "wearkit";
import { getUserId, getWearKit } from "@/lib/wearkit";

// Serves /api/wearkit/connect, /callback, /status, /summary, and /disconnect.
// WEARKIT_GOOGLE_REDIRECT_URI must point to /api/wearkit/callback on this app.
export const { GET, POST } = createRouteHandlers(getWearKit, {
  getUserId: () => getUserId(),
  afterConnectUrl: "/wearkit",
  // To receive Google Health webhooks at /api/wearkit/webhook, uncomment and set
  // WEARKIT_WEBHOOK_SECRET. See https://developers.google.com/health/webhooks
  // webhook: {
  //   secret: process.env.WEARKIT_WEBHOOK_SECRET ?? "",
  //   onNotifications: async (notifications) => {
  //     // Enqueue work here; fetch the changed data outside the request.
  //   },
  // },
});
