"use client";

import { useActionState } from "react";
import { CopyButton } from "../copy-button";
import { createKeyAction, type CreateKeyState } from "./actions";

interface Props {
  metrics: Array<{ name: string; label: string; description: string }>;
  origin: string;
}

export function KeyForm({ metrics, origin }: Props) {
  const [state, action, pending] = useActionState<CreateKeyState, FormData>(createKeyAction, {});
  const curl = state.key
    ? `curl -H "Authorization: Bearer ${state.key}" "${origin}/api/v1/summary"`
    : "";
  const sdk = state.key
    ? `import { createWearKitClient } from "wearkit";

const wearkit = createWearKitClient({
  apiKey: process.env.WEARKIT_API_KEY,
  baseUrl: "${origin}",
});
const today = await wearkit.getDailySummary();`
    : "";

  return (
    <>
      {state.key && (
        <div className="callout" role="status">
          <div className="callout-title">“{state.name}” is ready</div>
          <p>
            Copy it now: it won&apos;t be shown again. Store it as an environment variable, never in
            browser code.
          </p>
          <div className="code">
            <pre>{state.key}</pre>
            <CopyButton text={state.key} />
          </div>
          <div className="code">
            <pre>{curl}</pre>
            <CopyButton text={curl} />
          </div>
          <div className="code">
            <pre>{sdk}</pre>
            <CopyButton text={sdk} />
          </div>
        </div>
      )}
      <form action={action} className="group form" style={{ marginBottom: 10 }}>
        <label className="field">
          <span className="field-label">Name</span>
          <input
            className="input"
            type="text"
            name="name"
            placeholder="Personal website"
            maxLength={60}
          />
        </label>
        <fieldset className="chips">
          <legend>Data this key can read</legend>
          {metrics.map((metric) => (
            <label className="chip" key={metric.name} title={metric.description}>
              <input type="checkbox" name="metrics" value={metric.name} defaultChecked />
              <span>{metric.label}</span>
            </label>
          ))}
        </fieldset>
        {state.error && (
          <p className="small" role="alert" style={{ color: "var(--red)", margin: 0 }}>
            {state.error}
          </p>
        )}
        <div className="form-actions">
          <button className="btn primary" type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create key"}
          </button>
        </div>
      </form>
    </>
  );
}
