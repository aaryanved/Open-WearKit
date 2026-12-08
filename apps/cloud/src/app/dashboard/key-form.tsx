"use client";

import { useActionState } from "react";
import { createKeyAction, type CreateKeyState } from "./actions";

interface Props {
  metrics: Array<{ name: string; description: string }>;
  origin: string;
}

export function KeyForm({ metrics, origin }: Props) {
  const [state, action, pending] = useActionState<CreateKeyState, FormData>(createKeyAction, {});
  return (
    <div className="card">
      <form action={action} className="stack">
        <label className="field">
          Key name
          <input type="text" name="name" placeholder="Personal website" maxLength={60} />
        </label>
        <fieldset>
          <legend>Data this key can read</legend>
          <div className="checks">
            {metrics.map((metric) => (
              <label key={metric.name} title={metric.description}>
                <input type="checkbox" name="metrics" value={metric.name} defaultChecked />{" "}
                {metric.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <button className="button" type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create API key"}
          </button>
        </div>
      </form>
      {state.error && <p className="notice error">{state.error}</p>}
      {state.key && (
        <div className="notice secret" role="status">
          <strong>Copy your key now.</strong> It won&apos;t be shown again. Keep it on your server:
          never put it in browser code or a public repository.
          <pre>{state.key}</pre>
          <pre>{`curl -H "Authorization: Bearer ${state.key}" \\
  "${origin}/api/v1/summary"`}</pre>
          <pre>{`import { createWearKitClient } from "wearkit";

const wearkit = createWearKitClient({
  apiKey: process.env.WEARKIT_API_KEY,
  baseUrl: "${origin}",
});
const today = await wearkit.getDailySummary();`}</pre>
        </div>
      )}
    </div>
  );
}
