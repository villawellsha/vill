"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/forms/form-kit";
import { inputClass } from "@/components/ui";
import { setRoleAction } from "@/lib/auth/actions";
import { emptyFormState } from "@/lib/auth/form-state";
import { HR_ROLES, HR_ROLE_LABELS, ROLES, ROLE_LABELS, type HrRole, type Role } from "@/lib/auth/roles";

export function RoleForm({ userId, role, hrRole, name }: { userId: string; role: Role; hrRole: HrRole; name: string }) {
  const [state, action, pending] = useActionState(setRoleAction, emptyFormState);
  // After a failed save keep what was chosen; after a good one show what is stored.
  const shownRole = state.ok === false ? (state.values?.role ?? role) : role;
  const shownHrRole = state.ok === false ? (state.values?.hr_role ?? hrRole) : hrRole;
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <input type="hidden" name="user_id" value={userId} />
      <div>
        <label htmlFor={`role-${userId}`} className="mb-1 block text-xs font-medium text-muted">
          Role <span className="sr-only">for {name}</span>
        </label>
        <select id={`role-${userId}`} name="role" defaultValue={shownRole} key={`role-${shownRole}`} className={inputClass}>
          {ROLES.map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`hr-role-${userId}`} className="mb-1 block text-xs font-medium text-muted">
          HR role <span className="sr-only">for {name}</span>
        </label>
        <select id={`hr-role-${userId}`} name="hr_role" defaultValue={shownHrRole} key={`hr-${shownHrRole}`} className={inputClass}>
          {HR_ROLES.map((value) => (
            <option key={value} value={value}>
              {HR_ROLE_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <SubmitButton pending={pending} pendingLabel="Saving…" kind="secondary">
        Save
      </SubmitButton>
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={`text-sm sm:col-span-3 ${state.ok ? "text-ok" : "text-danger"}`}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
