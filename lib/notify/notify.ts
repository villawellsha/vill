import type { Sql } from "@/lib/db/sql";
import type { EmailProvider } from "./email";

/**
 * notify(): the one way a message reaches a person. It always writes the
 * in-app notification, and sends an email when a provider is configured.
 *
 * De-duplication: give a `dedupeKey` (for example "charge:<id>:due") and the
 * same message for the same person is written and emailed once, however many
 * times the caller runs. This is what lets the scheduled route run twice.
 *
 * Runs on the privileged connection: callers are server rules, never a
 * browser. Nothing about the person is logged.
 */
export type NotifyInput = {
  userId: string;
  /** Machine name of the message type, for example "payment.confirmed". */
  kind: string;
  title: string;
  body: string;
  /** A path on this site to open, for example "/account". */
  link?: string;
  dedupeKey?: string;
  /** Default true. False keeps the message in-app only. */
  email?: boolean;
};

export type EmailOutcome = "sent" | "failed" | "not_configured" | "not_requested";

export type NotifyResult =
  | { status: "created"; id: string; email: EmailOutcome }
  | { status: "duplicate" };

export type NotifyDeps = { email: EmailProvider; siteUrl?: string };

function assertLink(link: string | undefined) {
  if (link === undefined) return;
  if (!link.startsWith("/") || link.startsWith("//") || link.includes("\\")) {
    throw new Error("notify: link must be a path on this site, starting with one slash.");
  }
}

export async function notify(sql: Sql, input: NotifyInput, deps: NotifyDeps): Promise<NotifyResult> {
  assertLink(input.link);
  const wantsEmail = input.email !== false;
  const initialStatus: EmailOutcome | "pending" = !wantsEmail
    ? "not_requested"
    : deps.email.configured
      ? "pending"
      : "not_configured";

  // The unique (user_id, dedupe_key) constraint decides; a second caller gets no row back.
  const inserted = await sql.query<{ id: string }>(
    `insert into rentals.notifications (user_id, kind, title, body, link, dedupe_key, email_status)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (user_id, dedupe_key) do nothing
     returning id`,
    [input.userId, input.kind, input.title, input.body, input.link ?? null, input.dedupeKey ?? null, initialStatus],
  );
  if (inserted.length === 0) return { status: "duplicate" };
  const id = inserted[0].id;

  if (initialStatus !== "pending") return { status: "created", id, email: initialStatus };

  let outcome: EmailOutcome = "failed";
  try {
    const [profile] = await sql.query<{ email: string | null }>(
      "select email from rentals.profiles where id = $1",
      [input.userId],
    );
    if (profile?.email) {
      const text = input.link && deps.siteUrl ? `${input.body}\n\n${deps.siteUrl}${input.link}` : input.body;
      const result = await deps.email.send({ to: profile.email, subject: input.title, text });
      outcome = result.ok ? "sent" : result.reason === "not_configured" ? "not_configured" : "failed";
    }
  } catch {
    outcome = "failed";
  }
  await sql.query("update rentals.notifications set email_status = $2 where id = $1", [id, outcome]);
  return { status: "created", id, email: outcome };
}
