import type { Metadata } from "next";
import { Suspense } from "react";
import { myRecord, NoRecord } from "@/components/hr/my-record";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { DOCUMENT_KIND_LABELS } from "@/lib/hr/constants";
import { signedHrUrl } from "@/lib/hr/files";

export const metadata: Metadata = { title: "My documents" };

/** The row policy gives an employee their own documents that HR shared with them, and nothing else. */
async function Documents() {
  const { supabase, record } = await myRecord();
  if (!record) return <NoRecord />;
  const { data: documents, error } = await supabase.from("employee_documents").select("id, title, kind, file_path, created_at").eq("employee_id", record.id).order("created_at", { ascending: false });
  if (error || !documents) return <Notice tone="error">Your documents could not be loaded. Reload the page to try again.</Notice>;
  if (documents.length === 0) return <EmptyState title="No document yet">Documents HR shares with you, such as your contract, appear here.</EmptyState>;
  const links = new Map(await Promise.all(documents.map(async (document) => [document.id, await signedHrUrl(supabase, document.file_path)] as const)));
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {documents.map((document) => (
        <li key={document.id} className="px-4 py-3 text-sm">
          <p className="break-words font-medium">{document.title}</p>
          <p className="text-muted">
            {DOCUMENT_KIND_LABELS[document.kind]} · added {formatManilaDay(manilaDate(new Date(document.created_at)))}
          </p>
          {links.get(document.id) ? (
            <a href={links.get(document.id) ?? ""} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
              Open the file
            </a>
          ) : (
            <p className="text-muted">The file could not be opened. Ask HR.</p>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function DocumentsPage() {
  return (
    <>
      <PageHeading title="My documents" lead="Each link opens the file for 10 minutes." />
      <Suspense fallback={<Loading label="Loading your documents…" />}>
        <Documents />
      </Suspense>
    </>
  );
}
