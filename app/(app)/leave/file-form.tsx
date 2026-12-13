"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { FormMessage } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import type { RequestCheck } from "@/lib/leave";
import { IDLE } from "@/lib/utils";
import { checkRequestAction, fileRequestAction } from "./actions";

type Props = {
  employees: { id: number; label: string }[];
  types: { id: number; label: string }[];
  today: string;
  fixedEmployeeId?: number;
};

export function FileLeaveForm({ employees, types, today, fixedEmployeeId }: Props) {
  const [state, action, pending] = useActionState(fileRequestAction, IDLE);
  const [, startTransition] = useTransition();
  const [form, setForm] = useState({
    employee_id: fixedEmployeeId ? String(fixedEmployeeId) : "",
    leave_type_id: types[0] ? String(types[0].id) : "",
    date_from: today,
    date_to: today,
    reason: "",
  });
  const [check, setCheck] = useState<RequestCheck | null>(null);
  const latest = useRef(0);
  const saved = state.ok && state.message !== "";

  // Show the calculated days and the remaining balance before saving.
  useEffect(() => {
    const ticket = ++latest.current;
    const ready = form.employee_id && form.leave_type_id && form.date_from && form.date_to;
    const timer = setTimeout(async () => {
      const result = ready
        ? await checkRequestAction({
            employee_id: Number(form.employee_id),
            leave_type_id: Number(form.leave_type_id),
            date_from: form.date_from,
            date_to: form.date_to,
          })
        : null;
      if (ticket === latest.current) setCheck(result);
    }, 200);
    return () => clearTimeout(timer);
  }, [form.employee_id, form.leave_type_id, form.date_from, form.date_to, saved, state]);

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = event.target.value;
    setForm((current) => ({
      ...current,
      [key]: value,
      // Keep the last day from falling before the first day.
      ...(key === "date_from" && current.date_to < value ? { date_to: value } : {}),
    }));
  };

  const blocked = !check || check.problems.length > 0;

  return (
    <form
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
    >
      {fixedEmployeeId ? (
        <input type="hidden" name="employee_id" value={fixedEmployeeId} />
      ) : (
        <Field label="Employee" htmlFor="leave_employee">
          <Select id="leave_employee" name="employee_id" value={form.employee_id} onChange={set("employee_id")} required>
            <option value="">Choose…</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Leave type" htmlFor="leave_type">
        <Select id="leave_type" name="leave_type_id" value={form.leave_type_id} onChange={set("leave_type_id")} required>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="First day" htmlFor="leave_from">
        <Input id="leave_from" name="date_from" type="date" value={form.date_from} onChange={set("date_from")} required />
      </Field>
      <Field label="Last day" htmlFor="leave_to">
        <Input id="leave_to" name="date_to" type="date" value={form.date_to} min={form.date_from} onChange={set("date_to")} required />
      </Field>
      <Field label="Reason" htmlFor="leave_reason" className="sm:col-span-2 lg:col-span-4">
        <Textarea id="leave_reason" name="reason" value={form.reason} onChange={set("reason")} required maxLength={300} rows={2} />
      </Field>

      <div aria-live="polite" className="rounded-md border border-border bg-muted p-3 text-sm sm:col-span-2 lg:col-span-4">
        {!check ? (
          <p className="text-muted-foreground">Choose an employee and dates to see the number of days and the balance.</p>
        ) : (
          <div className="space-y-1">
            <p>
              <strong className="tabular">
                {check.days} working day{check.days === 1 ? "" : "s"}
              </strong>{" "}
              of leave. Rest days and holidays are not counted.
            </p>
            {check.byYear.map((y) => (
              <p key={y.year} className="tabular">
                {y.year}: {y.remaining === null ? "no limit on this leave type." : `${y.remaining} day${y.remaining === 1 ? "" : "s"} remaining now, ${y.after} after approval.`}
              </p>
            ))}
            {check.problems.map((p) => (
              <p key={p} className="font-medium text-red-800">
                Cannot be filed: {p}
              </p>
            ))}
            {check.notes.map((n) => (
              <p key={n} className="font-medium text-amber-900">
                Check: {n}
              </p>
            ))}
          </div>
        )}
      </div>

      <div className="sm:col-span-2 lg:col-span-4">
        <Button type="submit" disabled={pending || blocked}>
          {pending ? "Filing…" : "File request"}
        </Button>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
