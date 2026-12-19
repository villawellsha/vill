import type { ComponentProps, ReactNode } from "react";

/** Small hand-written building blocks. Server-safe: no hooks, no state. */

export function PageHeading({ title, lead }: { title: string; lead?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {lead ? <p className="mt-2 text-muted">{lead}</p> : null}
    </header>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-line bg-paper p-4 sm:p-5 ${className}`}>{children}</section>
  );
}

const tones = {
  info: "border-line bg-paper text-ink",
  ok: "border-ok/30 bg-ok-wash text-ok",
  warn: "border-warn/30 bg-warn-wash text-warn",
  error: "border-danger/30 bg-danger-wash text-danger",
} as const;

export function Notice({
  tone = "info",
  children,
  role,
}: {
  tone?: keyof typeof tones;
  children: ReactNode;
  role?: "status" | "alert";
}) {
  return (
    <div role={role ?? (tone === "error" ? "alert" : "status")} className={`rounded-md border px-3 py-2 text-sm ${tones[tone]}`}>
      {children}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line bg-paper px-4 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children ? <p className="mt-1 text-sm text-muted">{children}</p> : null}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <p role="status" className="py-6 text-sm text-muted">
      {label}
    </p>
  );
}

const buttonBase =
  "inline-flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-medium disabled:opacity-60";
const buttonKinds = {
  primary: "bg-brand text-white hover:bg-brand-dark",
  secondary: "border border-line bg-paper text-ink hover:bg-wash",
  quiet: "text-brand underline underline-offset-2 hover:text-brand-dark px-0 min-h-0",
} as const;

export function buttonClass(kind: keyof typeof buttonKinds = "primary") {
  return `${buttonBase} ${buttonKinds[kind]}`;
}

export function Button({
  kind = "primary",
  className = "",
  ...props
}: ComponentProps<"button"> & { kind?: keyof typeof buttonKinds }) {
  return <button {...props} className={`${buttonClass(kind)} ${className}`} />;
}

export const inputClass =
  "block min-h-11 w-full rounded-md border border-line bg-paper px-3 text-base text-ink placeholder:text-muted";

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
      {error ? (
        <p className="mt-1 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
