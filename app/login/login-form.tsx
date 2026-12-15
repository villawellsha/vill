"use client";

import * as React from "react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { IDLE } from "@/lib/utils";
import { login } from "./actions";

const OTHER = "__other__";

/**
 * `names` is hr's staff list (SPEC-07 section 5). When it is empty (the hr
 * link is off, or hr has never answered) the name is typed, as it always was.
 */
export function LoginForm({ disabled, names = [], namesNote = "" }: { disabled: boolean; names?: string[]; namesNote?: string }) {
  const [state, action, pending] = useActionState(login, IDLE);
  const [picked, setPicked] = React.useState("");
  const picker = names.length > 0;
  return (
    <form action={action} className="space-y-4">
      {picker ? (
        <>
          <Field label="Your name" htmlFor="name" hint="From the HR staff list. Shown beside everything you post.">
            <Select id="name" name="name" required autoFocus disabled={disabled} className="h-12 text-base" value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">Choose your name…</option>
              {names.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
              <option value={OTHER}>Other (type your name)</option>
            </Select>
          </Field>
          {namesNote && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">{namesNote}</p>}
          {picked === OTHER && (
            <Field label="Type your name" htmlFor="nameOther">
              <Input id="nameOther" name="nameOther" autoComplete="name" maxLength={40} required disabled={disabled} className="h-12 text-base" />
            </Field>
          )}
        </>
      ) : (
        <Field label="Your name" htmlFor="name" hint="Shown beside everything you post.">
          <Input id="name" name="name" autoComplete="name" maxLength={40} required autoFocus disabled={disabled} className="h-12 text-base" />
        </Field>
      )}
      <Field label="Password" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required disabled={disabled} className="h-12 text-base" />
      </Field>
      <Button type="submit" className="h-12 w-full text-base" disabled={disabled || pending}>
        {pending ? "Checking…" : "Log in"}
      </Button>
      {state.message && !state.ok && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
          {state.message}
        </p>
      )}
    </form>
  );
}
