"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Select } from "@/components/ui/input";
import { startCountAction } from "./actions";

export function StartCountForm({ categories }: { categories: { id: number; name: string }[] }) {
  return (
    <ActionForm action={startCountAction} className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
      <Field label="What to count" htmlFor="scope" hint="Each item's quantity on hand right now is stored as the expected figure.">
        <Select id="scope" name="scope" defaultValue="all" className="h-12 text-base">
          <option value="all">Everything</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
      </Field>
      <SubmitButton className="h-12 px-5 text-base md:mb-6" pendingText="Starting…">Start count</SubmitButton>
    </ActionForm>
  );
}
