"use client";

import Link from "next/link";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { withUnit } from "@/lib/qty";
import type { PostResult } from "@/lib/stock";

/** The Post button pinned to the bottom of the screen. */
export function BottomBar({ summary, children }: { summary: React.ReactNode; children: React.ReactNode }) {
  return (
    <>
      <div className="h-24" aria-hidden="true" />
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card px-4 py-3 shadow-[0_-2px_8px_rgba(0,0,0,0.06)] md:left-[13.5rem] md:px-6">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div className="min-w-0 text-sm">{summary}</div>
          <div className="flex shrink-0 gap-2">{children}</div>
        </div>
      </div>
    </>
  );
}

/** Confirm before every post, summarising what will change. */
export function ConfirmDialog({
  title, children, confirmLabel, pending, error, onConfirm, onCancel,
}: {
  title: string; children: React.ReactNode; confirmLabel: string; pending: boolean; error?: string; onConfirm: () => void; onCancel: () => void;
}) {
  const confirmRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => confirmRef.current?.focus(), []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !pending && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, pending]);
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-xl bg-card shadow-xl sm:rounded-xl">
        <h2 id="confirm-title" className="border-b border-border px-4 py-3 text-base font-semibold">{title}</h2>
        <div className="overflow-y-auto px-4 py-3 text-sm">{children}</div>
        {error && (
          <p role="alert" className="mx-4 mb-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
            <span className="font-semibold">Not posted. </span>
            {error}
          </p>
        )}
        <div className="flex gap-2 border-t border-border px-4 py-3">
          <Button type="button" variant="outline" className="h-12 flex-1 text-base" onClick={onCancel} disabled={pending}>Back</Button>
          <Button ref={confirmRef} type="button" className="h-12 flex-1 text-base" onClick={onConfirm} disabled={pending} data-testid="confirm-post">
            {pending ? "Posting…" : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** After posting: the document number, a link to it, and each item's new quantity. */
export function PostedCard({ result, verb, onAgain, againLabel }: { result: PostResult; verb: string; onAgain?: () => void; againLabel?: string }) {
  return (
    <Card className="border-green-300" data-testid="posted">
      <CardContent className="space-y-3">
        <p role="status" className="text-base font-semibold text-green-900">
          {verb} as{" "}
          <Link href={`/movements/doc/${encodeURIComponent(result.docNo)}`} className="underline underline-offset-2" data-testid="posted-doc">{result.docNo}</Link>
          {result.duplicate && <span className="font-normal"> (already posted: this was a repeat of the same submit)</span>}
        </p>
        {result.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing needed to change.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border text-sm">
            {result.lines.map((line, index) => (
              <li key={index} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{line.name}</span>
                  <span className="text-xs text-muted-foreground">{line.qtyDelta === 0 ? "cost corrected" : withUnit(line.qtyDelta, line.unit, true)}</span>
                </span>
                <span className="shrink-0 text-right tabular">
                  <span className="block text-xs text-muted-foreground">now on hand</span>
                  <span className="font-semibold">{withUnit(line.newQty, line.unit)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {onAgain && <Button type="button" className="h-12 text-base" onClick={onAgain} data-testid="again">{againLabel}</Button>}
          <Link href={`/movements/doc/${encodeURIComponent(result.docNo)}`} className="inline-flex h-12 items-center rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
            View {result.docNo} in the ledger
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

export function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-input text-lg text-muted-foreground hover:bg-muted">
      <span aria-hidden="true">×</span>
    </button>
  );
}
