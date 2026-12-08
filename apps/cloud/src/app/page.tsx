import { redirect } from "next/navigation";
import { currentAccount } from "@/server/session";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  OAUTH_DENIED: "Access wasn't granted. You can try again any time.",
  ACCOUNT_NOT_LINKED:
    "Your Google account doesn't have a Google Health profile yet. Sign in to the Google Health app on your phone with the same account, pair your device, then try again.",
  INSUFFICIENT_SCOPE:
    "No health data permissions were granted. Sign in again and allow at least one.",
  OAUTH_STATE_INVALID:
    "The sign-in took too long or was started in another browser. Please try again.",
};

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (await currentAccount()) redirect("/dashboard");
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : null;

  return (
    <main>
      <div className="wrap">
        {error && (
          <p className="notice error">
            {ERRORS[error] ?? `Sign-in failed (${error}). Please try again.`}
          </p>
        )}
        <h1>Your wearable data, on your own sites.</h1>
        <p className="lede">
          Sign in with Google once. WearKit connects your Fitbit or Pixel Watch through the Google
          Health API and gives you an API key and embeddable badges for your steps, sleep, and heart
          rate. No Google Cloud setup on your side.
        </p>
        <a className="button" href="/api/wearkit/signin">
          Sign in with Google
        </a>
        <p className="small muted">
          You need the Google Health app signed in with the same Google account, with your device
          paired. While WearKit Cloud is in early access, only invited Google accounts can sign in.
        </p>

        <section className="steps">
          <div className="card">
            <h3>1. Sign in</h3>
            <p className="muted small">
              One Google screen signs you in and lets you choose which health data to share.
            </p>
          </div>
          <div className="card">
            <h3>2. Create a key or a badge</h3>
            <p className="muted small">
              API keys are for your servers and scripts. Badges are public images for any web page.
            </p>
          </div>
          <div className="card">
            <h3>3. Use it anywhere</h3>
            <p className="muted small">
              <code>npm i wearkit</code>, then <code>getDailySummary()</code> with your key. Revoke
              access whenever you like.
            </p>
          </div>
        </section>

        <h2>From your own code</h2>
        <pre>{`import { createWearKitClient } from "wearkit";

const wearkit = createWearKitClient({ apiKey: process.env.WEARKIT_API_KEY });
const today = await wearkit.getDailySummary();

console.log(today.steps.value, today.sleep.value?.minutesAsleep);`}</pre>
      </div>
    </main>
  );
}
