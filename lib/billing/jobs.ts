import type { Sql } from "@/lib/db/sql";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { notify, type NotifyDeps } from "@/lib/notify/notify";

/**
 * Scheduled job 5 (SPEC §8.3, rule 39): one late fee for each rent charge
 * still not fully paid after its due date plus the grace days. The database
 * function computes the fee and its unique index keeps it to one, so running
 * the job again adds nothing. Each tenant is told once per fee.
 */
export async function addLateFees(sql: Sql, now: Date, deps: NotifyDeps): Promise<number> {
  const added = await sql.query<{ charge_id: string; profile_id: string | null; amount_centavos: string | number }>(
    "select charge_id, profile_id, amount_centavos from rentals.add_late_fees($1::date)",
    [manilaDate(now)],
  );
  for (const fee of added) {
    if (!fee.profile_id) continue;
    await notify(
      sql,
      {
        userId: fee.profile_id,
        kind: "charge.late_fee",
        title: "A late fee was added",
        body: `A late fee of ${formatPesos(BigInt(fee.amount_centavos))} was added because rent was not paid in full by its due date. See what you owe in your account.`,
        link: "/account/payments",
        dedupeKey: `charge:${fee.charge_id}:late_fee`,
      },
      deps,
    );
  }
  return added.length;
}

type Reminder = { charge_id: string; profile_id: string | null; kind: "before" | "due" | "after"; due_date: string; balance_centavos: string | number; label: string };

const REMINDER_TITLES: Record<Reminder["kind"], string> = {
  before: "A payment is due soon",
  due: "A payment is due",
  after: "A payment is overdue",
};

/**
 * Scheduled job 6 (rule 40): a reminder before the due date, on it, and
 * after it, each once per charge. The database says which reminders are due
 * today; the de-duplication key (charge and kind) is what makes each one go
 * out once, however often the job runs.
 */
export async function sendPaymentReminders(sql: Sql, now: Date, deps: NotifyDeps): Promise<number> {
  const due = await sql.query<Reminder>(
    "select charge_id, profile_id, kind, to_char(due_date, 'YYYY-MM-DD') as due_date, balance_centavos, label from rentals.payment_reminders($1::date)",
    [manilaDate(now)],
  );
  let sent = 0;
  for (const reminder of due) {
    if (!reminder.profile_id) continue;
    const amount = formatPesos(BigInt(reminder.balance_centavos));
    const day = formatManilaDay(reminder.due_date);
    const body =
      reminder.kind === "before"
        ? `${reminder.label}: ${amount} is due on ${day}.`
        : reminder.kind === "due"
          ? `${reminder.label}: ${amount} was due on ${day}. Pay it to avoid a late fee.`
          : `${reminder.label}: ${amount} was due on ${day} and is still unpaid.`;
    const result = await notify(
      sql,
      {
        userId: reminder.profile_id,
        kind: `charge.reminder_${reminder.kind}`,
        title: REMINDER_TITLES[reminder.kind],
        body,
        link: "/account/payments",
        dedupeKey: `charge:${reminder.charge_id}:reminder:${reminder.kind}`,
      },
      deps,
    );
    if (result.status === "created") sent += 1;
  }
  return sent;
}
