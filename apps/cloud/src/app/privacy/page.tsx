import { AppHeader } from "../app-header";

export const metadata = { title: "Privacy · wearkit" };

export default function Privacy() {
  return (
    <div className="app">
      <AppHeader />
      <main className="main prose">
        <h1 className="page-title">Privacy</h1>
        <p className="subtitle">
          WearKit lets you use your own wearable data on your own sites. This page explains exactly
          what it stores and shares. The code is open source, so you can check it.
        </p>
        <h2>What we access</h2>
        <p>
          With your permission on Google&apos;s consent screen, WearKit reads activity, heart and
          health metrics, and sleep data from the Google Health API, read-only. You choose which of
          these to grant, and you can revoke access at any time in your Google account or by
          deleting your WearKit account.
        </p>
        <h2>What we store</h2>
        <ul>
          <li>Your Google Health user ID, to recognize you when you sign in.</li>
          <li>Google&apos;s access and refresh tokens, encrypted with AES-256-GCM.</li>
          <li>
            Your API keys (only a one-way hash of each), badge links, and the metrics each one may
            read.
          </li>
          <li>Session records so you stay signed in, for up to 30 days.</li>
          <li>
            If you join the early-access list: your email address and when you joined, used only to
            invite you.
          </li>
        </ul>
        <p>
          We don&apos;t store your health data. It is read from Google when you, your API key, or
          one of your badges asks for it, and may be held in server memory for up to 10 minutes to
          limit requests to Google. Insights are calculated from it the same way, on request.
        </p>
        <h2>Who sees your data</h2>
        <p>
          Only you, and anyone you give a key or badge link to, and only for the metrics you chose
          for it. Badges are public by design: anyone with the link sees today&apos;s value of its
          metrics. We don&apos;t sell or share your data, use it for advertising, or use it to train
          AI models.
        </p>
        <h2>Google API Services User Data Policy</h2>
        <p>
          WearKit&apos;s use and transfer of information received from Google APIs adheres to the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
        <h2>Deleting your data</h2>
        <p>
          &quot;Delete account&quot; on your dashboard revokes WearKit&apos;s access at Google and
          deletes your account, tokens, keys, badges, and sessions immediately.
        </p>
        <h2>Contact</h2>
        <p>
          Questions or requests: weaverautomations+wearkit@gmail.com. Security issues: see the
          project&apos;s{" "}
          <a href="https://github.com/aaryanved/Open-WearKit/security">security policy</a>.
        </p>
      </main>
    </div>
  );
}
