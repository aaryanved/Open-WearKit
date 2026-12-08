"use client";

import { useEffect, useState, type SyntheticEvent } from "react";

const STORAGE_KEY = "wearkit-early-access";

/** [ you@email.com ] early access → — collects emails for testing. */
export function JoinForm() {
  const [state, setState] = useState<"idle" | "sending" | "joined">("idle");
  const [shake, setShake] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    try {
      if (localStorage.getItem(STORAGE_KEY) === "1") setState("joined");
    } catch {
      // Storage can be unavailable (private mode); the form still works.
    }
  }, []);

  const deny = (text: string) => {
    setMessage(text);
    setShake(false);
    requestAnimationFrame(() => {
      setShake(true);
    });
  };

  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = form.get("email");
    const email = typeof field === "string" ? field.trim() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      deny("that doesn't look like an email address");
      return;
    }
    setState("sending");
    try {
      const response = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, website: form.get("website") ?? "" }),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!response.ok || !body.ok) {
        setState("idle");
        deny(body.error ?? "something went wrong, try again");
        return;
      }
      try {
        localStorage.setItem(STORAGE_KEY, "1");
      } catch {
        // Ignore: remembering the sign-up is only a convenience.
      }
      setMessage("");
      setState("joined");
    } catch {
      setState("idle");
      deny("couldn't reach the server, try again");
    }
  };

  return (
    <div className="cta">
      {state === "joined" ? (
        <p className="joined">you&apos;re on the list</p>
      ) : (
        <form
          className={shake ? "join no" : "join"}
          onSubmit={(event) => {
            void submit(event);
          }}
          onAnimationEnd={() => {
            setShake(false);
          }}
          noValidate
        >
          <label htmlFor="email" className="sr">
            Email address
          </label>
          <span className="br" aria-hidden="true">
            [
          </span>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@email.com"
            maxLength={254}
            spellCheck={false}
            required
          />
          <span className="br" aria-hidden="true">
            ]
          </span>
          {/* Left empty by people; bots fill it. */}
          <input
            className="trap"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
          />
          <button type="submit" disabled={state === "sending"}>
            early access <span aria-hidden="true">→</span>
          </button>
        </form>
      )}
      <p className="sr" role="status" aria-live="polite">
        {state === "joined" ? "You're on the early access list." : message}
      </p>
    </div>
  );
}
