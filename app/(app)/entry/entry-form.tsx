"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { derive } from "@/lib/kpi/derived";
import { formatValue, parseEntry } from "@/lib/kpi/format";
import type { Kind, Unit } from "@/lib/kpi/types";
import { cn } from "@/lib/utils";
import { saveWeekAction } from "./actions";
import { takeAutomaticAction } from "./suite-actions";

export type EntryRow = {
  key: string;
  name: string;
  help: string | null;
  unit: Unit;
  kind: Kind;
  /** What is stored for this week, as plain text ("" = nothing). */
  stored: string;
  /** Last week's figure, already formatted ("—" when missing). */
  last: string;
  /** SPEC-07: the stored value was fetched automatically. */
  isAuto?: boolean;
  /** SPEC-07: the latest automatic figure, whether or not it is the stored value. */
  auto?: { value: number; text: string; fetched: string; from: string } | null;
};

export type EntryGroup = { label: string; rows: EntryRow[] };

const ADORN: Record<Unit, string> = { peso: "₱", percent: "%", count: "no." };

export function EntryForm({ week, groups, note, noteMax }: { week: string; groups: EntryGroup[]; note: string; noteMax: number }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(groups.flatMap((g) => g.rows.filter((r) => r.kind === "entered").map((r) => [r.key, r.stored]))),
  );
  const router = useRouter();
  const [taking, startTaking] = useTransition();
  const [takeError, setTakeError] = useState<{ key: string; message: string } | null>(null);
  // "Use automatic": the server swaps the stored value, then the field shows it.
  const takeAutomatic = (key: string) =>
    startTaking(async () => {
      const result = await takeAutomaticAction(week, key);
      if (result.ok && typeof result.value === "number") {
        setValues((v) => ({ ...v, [key]: String(result.value) }));
        setTakeError(null);
        router.refresh();
      } else setTakeError({ key, message: result.message });
    });
  // Derived metrics update as their inputs are typed; a missing or unreadable input gives "—".
  const typed = (key: string) => {
    const parsed = parseEntry(values[key] ?? "");
    return typeof parsed === "number" ? parsed : null;
  };

  return (
    <ActionForm action={saveWeekAction} className="space-y-5">
      <input type="hidden" name="week" value={week} />
      {groups.map((group) => (
        <section key={group.label} className="panel overflow-hidden" aria-labelledby={`group-${group.label}`}>
          <h2 id={`group-${group.label}`} className="eyebrow border-b border-border px-4 py-2.5">
            {group.label}
          </h2>
          <ul className="divide-y divide-border">
            {group.rows.map((row) => {
              const invalid = row.kind === "entered" && parseEntry(values[row.key] ?? "") === "invalid";
              const current = parseEntry(values[row.key] ?? "");
              // The field shows the automatic figure untouched: label it. Typing over it makes it a manual value on save.
              const showsAuto = Boolean(row.auto) && current === row.auto?.value && (row.isAuto || values[row.key] !== row.stored);
              const besideManual = Boolean(row.auto) && !showsAuto;
              return (
                <li key={row.key} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 md:grid-cols-[minmax(0,1fr)_13rem_11rem]">
                  <div className="min-w-0">
                    <label htmlFor={`v-${row.key}`} className={cn("block text-sm font-medium", row.kind === "derived" && "text-muted-foreground")}>
                      {row.name}
                    </label>
                    <p className="text-xs text-muted-foreground">{row.kind === "derived" ? "Calculated from the figures you enter. Cannot be edited." : row.help}</p>
                  </div>
                  {row.kind === "derived" ? (
                    <output
                      id={`v-${row.key}`}
                      aria-live="off"
                      className="num flex h-10 w-36 items-center justify-end rounded-md border border-dashed border-border-strong bg-transparent px-3 text-sm text-muted-foreground md:w-full"
                    >
                      {formatValue(row.unit, derive(row.key, typed))}
                    </output>
                  ) : (
                    <div className="relative w-36 md:w-full">
                      <input
                        id={`v-${row.key}`}
                        name={`v:${row.key}`}
                        value={values[row.key] ?? ""}
                        onChange={(event) => setValues((v) => ({ ...v, [row.key]: event.target.value }))}
                        inputMode="decimal"
                        autoComplete="off"
                        enterKeyHint="next"
                        aria-invalid={invalid || undefined}
                        aria-describedby={invalid ? `e-${row.key}` : undefined}
                        placeholder="not entered"
                        className={cn(
                          "num h-10 w-full rounded-md border bg-background pl-3 pr-10 text-right text-sm placeholder:font-sans placeholder:text-xs placeholder:text-faint",
                          invalid ? "border-bad" : "border-input",
                        )}
                      />
                      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                        {ADORN[row.unit]}
                      </span>
                    </div>
                  )}
                  <p className="col-span-2 text-xs text-faint md:col-span-1 md:text-right">
                    {invalid ? (
                      <span id={`e-${row.key}`} className="text-bad">
                        Not a number. Use digits, e.g. 64,300 or 92.5
                      </span>
                    ) : (
                      <>
                        last week <span className="num text-muted-foreground">{row.last}</span>
                      </>
                    )}
                  </p>
                  {row.auto && (
                    <p className="col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground md:col-span-3" data-auto={row.key}>
                      {showsAuto ? (
                        <>
                          <span className="rounded border border-data/50 px-1.5 py-px text-[0.6875rem] font-semibold uppercase tracking-wide text-data">auto</span>
                          <span>
                            fetched {row.auto.fetched} from the {row.auto.from}
                          </span>
                        </>
                      ) : (
                        besideManual && (
                          <>
                            <span>
                              automatic: <span className="num text-foreground">{row.auto.text}</span>
                              <span className="text-faint"> · {row.auto.fetched}, {row.auto.from}</span>
                            </span>
                            <button
                              type="button"
                              disabled={taking}
                              onClick={() => takeAutomatic(row.key)}
                              className="h-8 rounded-md border border-input bg-card px-2.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-60"
                            >
                              Use automatic
                            </button>
                          </>
                        )
                      )}
                      {takeError?.key === row.key && (
                        <span role="alert" className="text-bad">
                          {takeError.message}
                        </span>
                      )}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <section className="panel p-4">
        <label htmlFor="note" className="eyebrow mb-2 block">
          Note for this week
        </label>
        <textarea
          id="note"
          name="note"
          defaultValue={note}
          maxLength={noteMax}
          rows={2}
          placeholder="Anything that explains the numbers: weather, a promotion, a new supplier…"
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm placeholder:text-faint"
        />
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton>Save week</SubmitButton>
        <p className="text-xs text-muted-foreground">Enter saves. An emptied field removes that figure, leaving the week without data for it.</p>
      </div>
    </ActionForm>
  );
}
