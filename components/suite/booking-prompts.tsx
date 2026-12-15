import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { buttonVariants } from "@/components/ui/button";
import { dismissPromptAction } from "@/app/(app)/use/actions";
import { finishedPrompts } from "@/lib/bookings";
import { formatDate } from "@/lib/dates";
import type { Db } from "@/lib/db-core";

/**
 * SPEC-07 6.2: "VW-2612-0004 finished: record what was used." Shown on the
 * home screen (the dashboard for the owner, Use for staff) until a use is
 * posted for the booking or the prompt is dismissed. No cost figure here.
 */
export async function BookingPrompts({ db }: { db: Db }) {
  const prompts = await finishedPrompts(db);
  if (prompts.length === 0) return null;
  return (
    <ul className="mb-4 space-y-2" aria-label="Finished bookings">
      {prompts.map((prompt) => (
        <li key={prompt.code} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-sm text-blue-900" data-testid="booking-prompt">
          <p className="min-w-0 flex-1 basis-56">
            <span className="font-semibold">{prompt.code} finished: record what was used.</span>{" "}
            <span className="text-xs">{[prompt.package, formatDate(prompt.date)].filter(Boolean).join(" · ")} · from the booking system</span>
          </p>
          <Link href={`/use?booking=${encodeURIComponent(prompt.code)}`} className={buttonVariants({ size: "sm" })}>Record use</Link>
          <ActionForm action={dismissPromptAction} messageClassName="hidden" confirm={`Dismiss the reminder for ${prompt.code}? Do this when nothing was used, or it was already recorded.`}>
            <input type="hidden" name="code" value={prompt.code} />
            <SubmitButton size="sm" variant="outline" pendingText="…">Dismiss</SubmitButton>
          </ActionForm>
        </li>
      ))}
    </ul>
  );
}
