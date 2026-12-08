import { createWearKitFromEnv, type WearKit } from "wearkit";

// Server-only: this module reads secrets from the environment. Never import it from a
// "use client" component.

let instance: WearKit | undefined;

/** The WearKit client, created on first use from the WEARKIT_* environment variables. */
export function getWearKit(): WearKit {
  instance ??= createWearKitFromEnv();
  return instance;
}

/** Returns the signed-in user's ID, or null when nobody is signed in. */
export function getUserId(): string | null {
  // TODO: Return the signed-in user's ID from your auth library (NextAuth, Clerk, Lucia, your own
  // session, ...). WearKit uses it to decide whose wearable account is connected and whose data is
  // shown. As generated, every visitor is the same user, which only suits local development or a
  // private single-user app. The check below stops this placeholder from reaching production.
  if (process.env.NODE_ENV === "production" && process.env.WEARKIT_ALLOW_SINGLE_USER !== "true") {
    throw new Error(
      "Replace getUserId() with your auth before deploying, or set WEARKIT_ALLOW_SINGLE_USER=true for a private single-user app.",
    );
  }
  return "local-user";
}
