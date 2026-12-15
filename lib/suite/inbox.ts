import { clip, clockOf, isSuiteApp, SuiteReject, type SuiteDb, type SuiteEnvelope, type SuiteRuntime } from "./types";

// SPEC-07 section 4.2, receiving side.

/**
 * One function per event type the app accepts. It gets the transaction that
 * also records the event, so its changes and the inbox row commit together.
 * Throw SuiteReject for an event that can never be accepted.
 */
export type SuiteHandler = (tx: SuiteDb, event: SuiteEnvelope) => Promise<void>;
export type SuiteHandlers = Record<string, SuiteHandler>;

/** Accepted by every app with no handler: the status page's "Send test" button. */
export const TEST_EVENT_TYPE = "suite.test";

export type HandleResult =
  | { status: 200; body: { ok: true; duplicate: boolean } }
  | { status: 400; body: { error: "bad_request" } }
  | { status: 422; body: { error: "rejected"; reason: string } }
  | { status: 500; body: { error: "server_error" } };

const REJECTED = "rejected: ";

export function parseEnvelope(value: unknown): SuiteEnvelope | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.event_id !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(v.event_id)) return null;
  if (!isSuiteApp(v.source)) return null;
  if (typeof v.type !== "string" || !v.type || v.type.length > 100) return null;
  if (!("payload" in v)) return null;
  return { event_id: v.event_id, source: v.source, type: v.type, created_at: typeof v.created_at === "string" ? v.created_at : "", payload: v.payload };
}

/**
 * Handles one incoming event exactly once and says what to answer.
 *
 * The inbox row is inserted first, inside the same transaction as the handler.
 * `event_id` is the primary key, so a second delivery of the same event,
 * even one arriving at the same moment on another server, either waits for the
 * first to finish and then finds the row (duplicate), or finds it at once.
 * If the handler throws, the transaction rolls back and the row goes with it.
 *
 * A rejected event (422) is remembered as "rejected: reason" so the status page
 * can show it, but it does not count as handled: if the sender presses "Retry
 * now" it is judged again.
 */
export async function handleEvent(db: SuiteDb, envelope: unknown, handlers: SuiteHandlers, rt: SuiteRuntime): Promise<HandleResult> {
  const event = parseEnvelope(envelope);
  if (!event) return { status: 400, body: { error: "bad_request" } };
  const receivedAt = clockOf(rt).toISOString();
  const handler: SuiteHandler | undefined = Object.prototype.hasOwnProperty.call(handlers, event.type)
    ? handlers[event.type]
    : event.type === TEST_EVENT_TYPE
      ? async () => {}
      : undefined;

  try {
    const duplicate = await db.tx(async (t) => {
      const inserted = await t.run(
        "insert into suite_inbox (event_id, source, type, received_at, result) values ($1, $2, $3, $4, 'ok') on conflict (event_id) do nothing",
        [event.event_id, event.source, event.type, receivedAt],
      );
      if (inserted.rowCount === 0) {
        const known = await t.get<{ result: string }>("select result from suite_inbox where event_id = $1 for update", [event.event_id]);
        if (!known || !known.result.startsWith(REJECTED)) return true;
        // Rejected before: judge it again.
        await t.run("update suite_inbox set result = 'ok', received_at = $2 where event_id = $1", [event.event_id, receivedAt]);
      }
      if (!handler) throw new SuiteReject(`Unknown event type ${event.type}`);
      await handler(t, event);
      return false;
    });
    return { status: 200, body: { ok: true, duplicate } };
  } catch (error) {
    if (error instanceof SuiteReject) {
      const reason = clip(error.reason || "Rejected");
      try {
        await db.run(
          `insert into suite_inbox (event_id, source, type, received_at, result) values ($1, $2, $3, $4, $5)
           on conflict (event_id) do update set result = excluded.result, received_at = excluded.received_at
           where suite_inbox.result like 'rejected: %'`,
          [event.event_id, event.source, event.type, receivedAt, REJECTED + reason],
        );
      } catch {
        // Only the note for the status page is lost; the answer is still 422.
      }
      return { status: 422, body: { error: "rejected", reason } };
    }
    // An ordinary failure: nothing was recorded, the sender will try again.
    // The error text may contain data, so only its kind is logged.
    console.error(`suite: handling ${event.type} from ${event.source} failed (${error instanceof Error ? error.name : "error"}).`);
    return { status: 500, body: { error: "server_error" } };
  }
}
