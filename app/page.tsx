import { all } from "@/lib/db-core";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

// Step 1 placeholder: proves the database boots and seeds itself.
export default function Home() {
  const rows = all<{ week_start: string; n: number }>(getDb(), "SELECT week_start, COUNT(*) AS n FROM entries GROUP BY week_start ORDER BY week_start");
  return (
    <main className="p-6">
      <p>{rows.length} weeks of entries.</p>
    </main>
  );
}
