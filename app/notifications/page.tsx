import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button, Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime } from "@/lib/dates";
import { safeNext } from "@/lib/auth/safe-next";
import { markAllReadAction, markReadAction } from "@/lib/notify/actions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Notifications" };

async function List() {
  const viewer = await requireAccess("/notifications");
  const supabase = await createClient();
  const { data: items, error } = await supabase
    .from("notifications")
    .select("id, title, body, link, read_at, created_at")
    .eq("user_id", viewer.id)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return <Notice tone="error">Your notifications could not be loaded. Reload the page to try again.</Notice>;
  if (!items || items.length === 0) {
    return <EmptyState title="No notifications yet">Messages about your bookings, payments and requests will appear here.</EmptyState>;
  }

  const unread = items.filter((item) => item.read_at === null).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{unread === 0 ? "All read." : `${unread} unread.`}</p>
        {unread > 0 ? (
          <form action={markAllReadAction}>
            <Button type="submit" kind="secondary">
              Mark all as read
            </Button>
          </form>
        ) : null}
      </div>
      <ul className="space-y-3">
        {items.map((item) => {
          const link = safeNext(item.link);
          return (
            <li key={item.id}>
              <Card className={item.read_at ? "" : "border-l-4 border-l-brand"}>
                <p className="font-medium">
                  {item.read_at ? null : <span className="sr-only">Unread: </span>}
                  {item.title}
                </p>
                {item.body ? <p className="mt-1 whitespace-pre-line text-sm">{item.body}</p> : null}
                <p className="mt-2 text-xs text-muted">{formatManilaDateTime(item.created_at)}</p>
                <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
                  {link ? (
                    <Link href={link} className="inline-flex min-h-11 items-center text-sm text-brand underline underline-offset-2">
                      Open
                    </Link>
                  ) : null}
                  {item.read_at ? null : (
                    <form action={markReadAction}>
                      <input type="hidden" name="id" value={item.id} />
                      <button type="submit" className="inline-flex min-h-11 cursor-pointer items-center text-sm text-brand underline underline-offset-2">
                        Mark as read
                      </button>
                    </form>
                  )}
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
      {items.length === 50 ? <p className="text-sm text-muted">Showing the newest 50.</p> : null}
    </div>
  );
}

export default function NotificationsPage() {
  return (
    <>
      <PageHeading title="Notifications" />
      <Suspense fallback={<Loading label="Loading notifications…" />}>
        <List />
      </Suspense>
    </>
  );
}
