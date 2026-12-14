"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { BottomBar, ConfirmDialog, PostedCard } from "@/components/posting/parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { CountLine, CountReview } from "@/lib/counts";
import { parseQty, qtyPlain, withUnit } from "@/lib/qty";
import type { PostResult } from "@/lib/stock";
import { cn } from "@/lib/utils";
import { discardCountAction, postCountAction, reviewCountAction, saveCountLineAction } from "./actions";

type Row = CountLine & { text: string; state: "idle" | "saving" | "saved" | "error"; error?: string };

function Variance({ variance, unit }: { variance: number | null; unit: string }) {
  if (variance === null) return <span className="text-muted-foreground">Not counted</span>;
  if (variance === 0) return <span className="font-medium text-green-800">Matches</span>;
  return (
    <span className={cn("font-semibold", variance < 0 ? "text-red-800" : "text-amber-800")}>
      {withUnit(variance, unit, true)} {variance < 0 ? "short" : "over"}
    </span>
  );
}

export function CountGrid({ sessionId, docNo, lines }: { sessionId: number; docNo: string; lines: CountLine[] }) {
  const router = useRouter();
  const [rows, setRows] = React.useState<Row[]>(() => lines.map((l) => ({ ...l, text: l.actual === null ? "" : qtyPlain(l.actual), state: "idle" })));
  const [search, setSearch] = React.useState("");
  const [uncountedOnly, setUncountedOnly] = React.useState(false);
  const [review, setReview] = React.useState<CountReview | null>(null);
  const [confirm, setConfirm] = React.useState<"post" | "discard" | null>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState<PostResult | null>(null);
  const timers = React.useRef(new Map<number, number>());
  const inFlight = React.useRef(new Set<Promise<unknown>>());

  // Leaving the page with a keystroke still waiting: send it now rather than lose it.
  const latest = React.useRef(rows);
  latest.current = rows;
  React.useEffect(() => {
    const pendingTimers = timers.current;
    return () => {
      for (const [itemId, timer] of pendingTimers) {
        window.clearTimeout(timer);
        const text = latest.current.find((r) => r.itemId === itemId)?.text.trim() ?? "";
        if (text === "" || parseQty(text) !== null) void saveCountLineAction(sessionId, itemId, text);
      }
    };
  }, [sessionId]);

  const patch = (itemId: number, change: Partial<Row>) => setRows((current) => current.map((r) => (r.itemId === itemId ? { ...r, ...change } : r)));

  // Work is saved as it is typed (shortly after the last keystroke, and when leaving the field).
  const save = (itemId: number, text: string) => {
    window.clearTimeout(timers.current.get(itemId));
    timers.current.delete(itemId);
    const clean = text.trim();
    if (clean !== "" && parseQty(clean) === null) {
      patch(itemId, { state: "error", error: "Enter a number of 0 or more, up to 3 decimals." });
      return;
    }
    patch(itemId, { state: "saving", error: undefined });
    const request = saveCountLineAction(sessionId, itemId, clean).then((response) => {
      if (response.ok && response.data) {
        patch(itemId, { state: "saved", actual: clean === "" ? null : parseQty(clean), variance: response.data.variance });
      } else {
        patch(itemId, { state: "error", error: response.message });
      }
    });
    inFlight.current.add(request);
    void request.finally(() => inFlight.current.delete(request));
  };

  const onType = (itemId: number, text: string) => {
    patch(itemId, { text, state: "idle", error: undefined });
    window.clearTimeout(timers.current.get(itemId));
    timers.current.set(itemId, window.setTimeout(() => save(itemId, text), 400));
  };

  const flush = async () => {
    for (const [itemId] of [...timers.current]) save(itemId, rows.find((r) => r.itemId === itemId)?.text ?? "");
    await Promise.all([...inFlight.current]);
  };

  const openReview = async () => {
    setPending(true);
    setError("");
    await flush();
    const response = await reviewCountAction(sessionId);
    setPending(false);
    if (response.ok && response.data) {
      setReview(response.data);
      window.scrollTo({ top: 0 });
    } else setError(response.message);
  };

  const post = async () => {
    setPending(true);
    setError("");
    const response = await postCountAction(sessionId);
    setPending(false);
    if (response.ok && response.data) {
      setConfirm(null);
      setResult(response.data);
    } else setError(response.message);
  };

  const discard = async () => {
    setPending(true);
    setError("");
    const response = await discardCountAction(sessionId);
    setPending(false);
    if (response.ok) {
      setConfirm(null);
      router.refresh();
    } else setError(response.message);
  };

  if (result) {
    return (
      <div className="space-y-3">
        <PostedCard result={result} verb="Count posted" />
        <Button type="button" variant="outline" className="h-12" onClick={() => router.refresh()}>Back to counts</Button>
      </div>
    );
  }

  const counted = rows.filter((r) => r.actual !== null).length;
  const hasErrors = rows.some((r) => r.state === "error");

  if (review) {
    return (
      <div className="space-y-4" data-testid="review-panel">
        <Card>
          <CardContent className="space-y-1">
            <h2 className="text-base font-semibold">Review {review.docNo} before posting</h2>
            <p className="text-sm text-muted-foreground">
              {review.counted} of {review.total} items counted · {review.variances.length} with a variance · {review.uncounted.length} not counted
            </p>
          </CardContent>
        </Card>

        {review.stale.length > 0 && (
          <div role="alert" className="rounded-md border border-amber-400 bg-amber-50 px-3 py-3 text-sm text-amber-900">
            <p className="font-semibold">Stock moved after this count started</p>
            <p>The expected quantity for these items is out of date. Count them again before posting, or the variance will be wrong.</p>
            <ul className="mt-1 list-disc pl-5">
              {review.stale.map((s) => (
                <li key={s.itemId}>
                  {s.name}: {s.movements} movement{s.movements === 1 ? "" : "s"} since the start (expected {withUnit(s.expected, s.unit)}, now {withUnit(s.onHand, s.unit)} on hand)
                </li>
              ))}
            </ul>
          </div>
        )}

        <Card>
          <CardContent className="space-y-2">
            <h3 className="font-semibold">Variances to post ({review.variances.length})</h3>
            {review.variances.length === 0 ? (
              <p className="text-sm text-muted-foreground">No variances. Posting will close the count without changing any stock.</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border text-sm">
                {review.variances.map((line) => (
                  <li key={line.itemId} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{line.name}</span>
                      <span className="text-xs text-muted-foreground">expected {withUnit(line.expected, line.unit)}, counted {withUnit(line.actual ?? 0, line.unit)}</span>
                    </span>
                    <span className="shrink-0 text-right tabular"><Variance variance={line.variance} unit={line.unit} /></span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-2">
            <h3 className="font-semibold">Not counted ({review.uncounted.length})</h3>
            {review.uncounted.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every item in this count has a figure.</p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">Blank lines are left alone: nothing is posted for them.</p>
                <p className="text-sm">{review.uncounted.map((u) => u.name).join(", ")}</p>
              </>
            )}
          </CardContent>
        </Card>

        {error && !confirm && <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}

        <BottomBar summary={<span className="font-semibold">{review.variances.length} adjustment{review.variances.length === 1 ? "" : "s"} will post</span>}>
          <Button type="button" variant="outline" className="h-12 text-base" onClick={() => { setReview(null); setError(""); }}>Back</Button>
          <Button type="button" className="h-12 px-5 text-base" onClick={() => { setError(""); setConfirm("post"); }} data-testid="post-count">Post count</Button>
        </BottomBar>

        {confirm === "post" && (
          <ConfirmDialog title={`Post count ${review.docNo}?`} confirmLabel="Post count" pending={pending} error={error} onConfirm={post} onCancel={() => setConfirm(null)}>
            <p>
              This posts {review.variances.length} adjustment{review.variances.length === 1 ? "" : "s"} with the reason “count variance” and closes the count.
              {review.uncounted.length > 0 ? ` ${review.uncounted.length} uncounted item${review.uncounted.length === 1 ? " is" : "s are"} left as they are.` : ""} It cannot be undone.
            </p>
          </ConfirmDialog>
        )}
      </div>
    );
  }

  const q = search.trim().toLowerCase();
  const visible = rows.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q)) && (!uncountedOnly || r.text.trim() === ""));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <label htmlFor="count-search" className="sr-only">Search this count by name or SKU</label>
          <Input id="count-search" type="search" placeholder="Search name or SKU" value={search} onChange={(e) => setSearch(e.target.value)} className="h-12 text-base" />
        </div>
        <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium">
          <input type="checkbox" className="h-5 w-5" checked={uncountedOnly} onChange={(e) => setUncountedOnly(e.target.checked)} />
          Show uncounted only
        </label>
      </div>

      {visible.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {rows.length === 0
              ? "This count has no items: there were no active items in its scope when it started. Discard it and add items first."
              : uncountedOnly && !q
                ? "Everything has been counted. Tap Review to check the variances."
                : "No item in this count matches. Clear the search or the uncounted filter."}
          </CardContent>
        </Card>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          <li className="hidden grid-cols-[1fr_8rem_9rem_11rem] gap-3 bg-muted px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground md:grid">
            <span>Item</span><span className="text-right">Expected</span><span>Actual</span><span>Variance</span>
          </li>
          {visible.map((row) => (
            <li key={row.itemId} className="grid grid-cols-[1fr_7.5rem] items-center gap-x-3 gap-y-1 px-3 py-2 md:grid-cols-[1fr_8rem_9rem_11rem]" data-testid="count-line">
              <p className="min-w-0">
                <span className="block truncate font-medium">{row.name}</span>
                <span className="text-xs text-muted-foreground">{row.sku} · {row.category}<span className="md:hidden"> · expected {withUnit(row.expected, row.unit)}</span></span>
              </p>
              <p className="hidden text-right tabular md:block">{withUnit(row.expected, row.unit)}</p>
              <div className="relative row-span-2 md:row-span-1">
                <label htmlFor={`actual-${row.itemId}`} className="sr-only">Actual quantity of {row.name} in {row.unit}</label>
                <Input
                  id={`actual-${row.itemId}`} inputMode="decimal" autoComplete="off" placeholder="—" value={row.text}
                  aria-invalid={row.state === "error"}
                  className={cn("h-12 pr-10 text-right text-base tabular", row.state === "error" && "border-red-500")}
                  onChange={(e) => onType(row.itemId, e.target.value)}
                  onBlur={() => timers.current.has(row.itemId) && save(row.itemId, row.text)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const inputs = [...document.querySelectorAll<HTMLInputElement>("[data-testid=count-line] input")];
                      inputs[inputs.indexOf(e.currentTarget) + 1]?.focus();
                    }
                  }}
                />
                <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs text-muted-foreground">{row.unit}</span>
              </div>
              <p className="text-sm tabular" aria-live="polite">
                {row.state === "error" ? (
                  <span className="font-medium text-red-800">{row.error}</span>
                ) : (
                  <>
                    <Variance variance={row.text.trim() === "" ? null : row.variance} unit={row.unit} />
                    <span className="ml-2 text-xs text-muted-foreground">{row.state === "saving" ? "Saving…" : row.state === "saved" ? "Saved" : ""}</span>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}

      {error && !confirm && <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</p>}

      <Button type="button" variant="outline" className="h-11 text-red-800" onClick={() => { setError(""); setConfirm("discard"); }} data-testid="discard-count">
        Discard this count
      </Button>

      <BottomBar
        summary={
          <>
            <span className="block font-semibold tabular">{counted} of {rows.length} counted</span>
            <span className="block text-xs text-muted-foreground">{hasErrors ? "Fix the lines marked in red" : `${docNo} · saved as you type`}</span>
          </>
        }
      >
        <Button type="button" className="h-12 px-5 text-base" disabled={pending || hasErrors} onClick={openReview} data-testid="review">
          {pending ? "Checking…" : "Review"}
        </Button>
      </BottomBar>

      {confirm === "discard" && (
        <ConfirmDialog title={`Discard count ${docNo}?`} confirmLabel="Discard count" pending={pending} error={error} onConfirm={discard} onCancel={() => setConfirm(null)}>
          <p>The {counted} figure{counted === 1 ? "" : "s"} entered so far will be kept for reference but nothing will be posted, and stock stays as it is.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
