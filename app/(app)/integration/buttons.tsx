"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { cn, type ActionResult } from "@/lib/utils";
import { retryNowAction, sendTestAction } from "./suite-actions";

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (action: () => Promise<ActionResult>) =>
    start(async () => {
      setResult(await action());
      router.refresh();
    });
  return { pending, result, run };
}

function Outcome({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return (
    <span role={result.ok ? "status" : "alert"} className={cn("text-xs", result.ok ? "text-good" : "text-warn")}>
      {result.message}
    </span>
  );
}

export function SendTestButton({ target }: { target: string }) {
  const { pending, result, run } = useRun();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => sendTestAction(target))}>
        {pending ? "Sending…" : "Send test"}
      </Button>
      <Outcome result={result} />
    </span>
  );
}

export function RetryButton() {
  const { pending, result, run } = useRun();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" disabled={pending} onClick={() => run(() => retryNowAction())}>
        {pending ? "Retrying…" : "Retry now"}
      </Button>
      <Outcome result={result} />
    </span>
  );
}
