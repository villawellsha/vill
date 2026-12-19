import type { Metadata } from "next";
import { Suspense } from "react";
import { Button, Card, EmptyState, Loading, Notice, PageHeading, inputClass } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { RoleForm } from "./role-form";

export const metadata: Metadata = { title: "Users and roles" };

const PAGE_SIZE = 100;

/** Letters, digits and the few signs an email or a name has; nothing that means something in a filter. */
function cleanSearch(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[^\p{L}\p{N}@._+\- ]/gu, "").trim().slice(0, 80);
}

async function Users({ searchParams }: Pick<PageProps<"/admin/users">, "searchParams">) {
  const viewer = await requireAccess("/admin/users");
  const q = cleanSearch((await searchParams).q);

  const supabase = await createClient();
  let query = supabase
    .from("profiles")
    .select("id, email, full_name, role, hr_role")
    .order("created_at", { ascending: false })
    .limit(PAGE_SIZE);
  if (q) query = query.or(`email.ilike.%${q}%,full_name.ilike.%${q}%`);
  const { data: people, error } = await query;

  return (
    <div className="space-y-4">
      <form action="/admin/users" method="get" role="search" className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <label htmlFor="q" className="mb-1 block text-sm font-medium">
            Find a person
          </label>
          <input id="q" name="q" type="search" defaultValue={q} placeholder="Name or email" className={inputClass} />
        </div>
        <Button type="submit" kind="secondary">
          Search
        </Button>
      </form>

      {error ? (
        <Notice tone="error">The list could not be loaded. Reload the page to try again.</Notice>
      ) : !people || people.length === 0 ? (
        <EmptyState title={q ? "No one matches that search" : "No one has signed up yet"}>
          {q ? "Check the spelling, or search for part of the email address." : "People appear here after they create an account."}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {people.map((person) => (
            <li key={person.id}>
              <Card>
                <p className="font-medium">
                  {person.full_name || "No name given"}
                  {person.id === viewer.id ? <span className="ml-2 text-sm font-normal text-muted">(you)</span> : null}
                </p>
                <p className="mb-3 text-sm text-muted">{person.email ?? "No email"}</p>
                <RoleForm userId={person.id} role={person.role} hrRole={person.hr_role} name={person.full_name || person.email || "this person"} />
              </Card>
            </li>
          ))}
        </ul>
      )}
      {people && people.length === PAGE_SIZE ? (
        <p className="text-sm text-muted">Showing the newest {PAGE_SIZE}. Search to find someone else.</p>
      ) : null}
    </div>
  );
}

export default function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  return (
    <>
      <PageHeading
        title="Users and roles"
        lead="People create their own account, then an admin sets their role here. Every change is written to the audit log. There must always be at least one admin."
      />
      <Suspense fallback={<Loading label="Loading people…" />}>
        <Users searchParams={searchParams} />
      </Suspense>
    </>
  );
}
