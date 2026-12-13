"use client";

import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Td } from "@/components/ui/table";
import { IDLE } from "@/lib/utils";
import { saveAttendanceAction } from "./actions";

type Props = {
  employeeId: number;
  date: string;
  name: string;
  timeIn: string | null;
  timeOut: string | null;
  editable: boolean;
};

/** The two time cells and the save cell of one row. Each row saves on its own. */
export function AttendanceRowCells({ employeeId, date, name, timeIn, timeOut, editable }: Props) {
  const [state, action, pending] = useActionState(saveAttendanceAction, IDLE);
  const [, startTransition] = useTransition();
  const formId = `attendance-${employeeId}`;
  // The row stays mounted after a save so its confirmation remains visible; when the
  // saved times change underneath it (a CSV import, another tab) the inputs follow.
  const saved = `${timeIn ?? ""}|${timeOut ?? ""}`;
  const [seen, setSeen] = useState(saved);
  const [inValue, setInValue] = useState(timeIn ?? "");
  const [outValue, setOutValue] = useState(timeOut ?? "");
  if (seen !== saved) {
    setSeen(saved);
    setInValue(timeIn ?? "");
    setOutValue(timeOut ?? "");
  }

  return (
    <>
      <Td>
        <Input
          form={formId}
          name="time_in"
          type="time"
          value={inValue}
          onChange={(event) => setInValue(event.target.value)}
          aria-label={`Time in for ${name}`}
          disabled={!editable}
          className="h-9 w-[7.5rem] tabular"
        />
      </Td>
      <Td>
        <Input
          form={formId}
          name="time_out"
          type="time"
          value={outValue}
          onChange={(event) => setOutValue(event.target.value)}
          aria-label={`Time out for ${name}`}
          disabled={!editable}
          className="h-9 w-[7.5rem] tabular"
        />
      </Td>
      <Td>
        <form
          id={formId}
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => action(data));
          }}
        >
          <input type="hidden" name="employee_id" value={employeeId} />
          <input type="hidden" name="date" value={date} />
          <Button type="submit" size="sm" variant="outline" disabled={!editable || pending} aria-label={`Save attendance for ${name}`}>
            {pending ? "Saving…" : "Save"}
          </Button>
          <span aria-live="polite" className="min-w-0 text-xs">
            {state.message && (
              <span role={state.ok ? "status" : "alert"} className={state.ok ? "font-medium text-green-800" : "font-medium text-red-800"}>
                {state.ok ? "✓ " : "✕ "}
                {state.message}
              </span>
            )}
          </span>
        </form>
      </Td>
    </>
  );
}
