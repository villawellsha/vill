"use client";

import { useState } from "react";

/** Copies the current page's address (the guest's private link), or a given text. */
export function CopyLink({ text, label = "Copy this link", className }: { text?: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className ?? "inline-flex h-11 items-center rounded-full border border-input bg-card px-5 text-sm font-semibold hover:bg-muted"}
      onClick={() => {
        navigator.clipboard?.writeText(text ?? window.location.href).then(() => setCopied(true), () => {});
      }}
    >
      {copied ? "Copied" : label}
    </button>
  );
}
