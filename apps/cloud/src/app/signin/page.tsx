import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentAccount } from "@/server/session";
import { GitHubLink } from "../brand";
import { Heart } from "../heart";

export const metadata: Metadata = { title: "Sign in · wearkit" };
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  OAUTH_DENIED: "Access wasn't granted. You can try again whenever you're ready.",
  ACCOUNT_NOT_LINKED:
    "This Google account has no Google Health profile yet. Open the Google Health app on your phone, sign in with the same account, and pair your device. Then try again.",
  INSUFFICIENT_SCOPE:
    "No health data was shared. Sign in again and allow at least one kind of data.",
  OAUTH_STATE_INVALID:
    "That sign-in took too long or started in another browser. Please try again.",
  OAUTH_FAILED: "Google couldn't complete the sign-in. Please try again.",
};

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (await currentAccount()) redirect("/dashboard");
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : null;

  return (
    <main className="home">
      <a className="back" href="/">
        ← wearkit
      </a>
      <GitHubLink />
      <Heart small />
      <h1 className="title">WEARKIT</h1>
      {params.deleted === "1" && (
        <p className="notice" role="status">
          Your account is deleted, and WearKit no longer has access to your Google data.
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {ERRORS[error] ?? `Sign-in failed (${error}). Please try again.`}
        </p>
      )}
      <div className="cta">
        <a className="continue" href="/api/wearkit/signin">
          <span>[ google account ]</span>
          <span className="go">continue →</span>
        </a>
      </div>
      <p className="aside">
        for invited testers. needs the google health app on your phone.
        <br />
        not invited yet? <a href="/">join early access</a>
      </p>
    </main>
  );
}
