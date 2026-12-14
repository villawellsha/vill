import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

// Placeholder: proves the database boots and seeds itself.
export default async function Home() {
  const db = await getDb();
  const rows = await db.all<{ week_start: string }>("select distinct week_start from entries order by week_start");
  return (
    <main className="p-6">
      <p>{rows.length} weeks of entries.</p>
    </main>
  );
}
