"use client";

import { useState } from "react";

/** Copies text to the clipboard and confirms in place for a moment. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn quiet"
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => {
              setCopied(false);
            }, 1600);
          },
          () => {
            setCopied(false);
          },
        );
      }}
      aria-live="polite"
    >
      {copied ? "Copied" : label}
    </button>
  );
}
