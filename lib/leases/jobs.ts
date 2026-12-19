import type { Sql } from "@/lib/db/sql";
import { formatManilaDay } from "@/lib/dates";
import { notify, type NotifyDeps } from "@/lib/notify/notify";
import { notifyOffice } from "@/lib/notify/office";
import { loadSettings } from "@/lib/settings";

/**
 * Scheduled job 4 (SPEC §8.3): create the rent charges that are missing for
 * active leases (rule 15). The schedule itself is computed in the database
 * (rentals.rent_schedule); running the job again adds nothing.
 */
export async function createMissingRentCharges(sql: Sql): Promise<number> {
  const [row] = await sql.query<{ added: number }>("select rentals.create_missing_rent_charges() as added");
  return Number(row?.added ?? 0);
}

/**
 * Scheduled job 7: tell the office and the tenant about each active lease
 * ending within the number of days in settings. One message per lease and
 * end date, however often the job runs; a lease whose end date moves is
 * announced again for the new date.
 */
export async function alertLeasesEnding(sql: Sql, now: Date, deps: NotifyDeps): Promise<number> {
  const { lease_ending_alert_days: days } = await loadSettings(sql);
  const ending = await sql.query<{ id: string; end_date: string; profile_id: string | null }>(
    `select l.id, to_char(l.end_date, 'YYYY-MM-DD') as end_date, t.profile_id
     from rentals.leases l
     left join rentals.tenants t on t.id = l.tenant_id
     where l.status = 'active'
       and l.end_date >= ($1::timestamptz at time zone 'Asia/Manila')::date
       and l.end_date <= ($1::timestamptz at time zone 'Asia/Manila')::date + $2::integer
     order by l.end_date, l.id`,
    [now.toISOString(), days],
  );
  for (const lease of ending) {
    const dedupeKey = `lease:${lease.id}:ending:${lease.end_date}`;
    const day = formatManilaDay(lease.end_date);
    await notifyOffice(
      sql,
      { kind: "lease.ending", title: "A lease is ending soon", body: `A lease ends on ${day}.`, link: `/admin/leases/${lease.id}`, dedupeKey },
      deps,
    );
    if (lease.profile_id) {
      await notify(
        sql,
        {
          userId: lease.profile_id,
          kind: "lease.ending",
          title: "Your lease is ending soon",
          body: `Your lease ends on ${day}. To stay longer, ask for an extension from your account.`,
          link: "/account/lease",
          dedupeKey,
        },
        deps,
      );
    }
  }
  return ending.length;
}
