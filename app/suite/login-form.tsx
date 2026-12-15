"use client";

import { useActionState, useState } from "react";
import { SubmitButton } from "@/components/action-form";
import { Field, Input, Select } from "@/components/ui/input";
import { IDLE } from "@/lib/utils";
import { suiteLoginAction } from "./suite-actions";

const OTHER = "__other__";

/** Name (from the staff list when there is one, "Other" for anyone else) and one password. */
export function SuiteLoginForm({ names, disabled }: { names: string[]; disabled: boolean }) {
  const [state, action] = useActionState(suiteLoginAction, IDLE);
  const [picked, setPicked] = useState("");
  const typing = names.length === 0 || picked === OTHER;
  return (
    <form action={action} className="space-y-4">
      {names.length > 0 && (
        <Field label="Your name" htmlFor="name">
          <Select id="name" name="name" value={picked} onChange={(event) => setPicked(event.target.value)} required disabled={disabled} className="h-12 text-base">
            <option value="" disabled>
              Choose your name
            </option>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
            <option value={OTHER}>Other (type your name)</option>
          </Select>
        </Field>
      )}
      {typing && (
        <Field label={names.length > 0 ? "Type your name" : "Your name"} htmlFor="other">
          <Input id="other" name="other" autoComplete="name" maxLength={80} required disabled={disabled} className="h-12 text-base" />
        </Field>
      )}
      <Field label="Password" htmlFor="suite-password" hint="The password decides whether you sign in as owner, manager or staff.">
        <Input id="suite-password" name="password" type="password" autoComplete="current-password" required disabled={disabled} className="h-12 text-base" />
      </Field>
      <SubmitButton className="h-12 w-full text-base" pendingText="Checking…" disabled={disabled}>
        Sign in
      </SubmitButton>
      {state.message && !state.ok && (
        <p role="alert" className="rounded-md border border-bad/40 bg-bad-soft px-3 py-2 text-sm text-foreground">
          {state.message}
        </p>
      )}
    </form>
  );
}
