// The events this app accepts (SPEC-07 6.2 and 6.3). Each handler gets the
// transaction that also records the event in the inbox, so the change and
// the inbox row commit together and a second delivery does nothing.
import { applyBookingEvent, BOOKING_EVENTS } from "./bookings";
import { applyOrderCancelled, applyOrderPlaced } from "./shop";
import type { SuiteHandlers } from "./suite/inbox";
import { SuiteReject, type SuiteApp, type SuiteEnvelope, type SuiteRuntime } from "./suite/types";
import { appDb, suiteRuntime } from "./suite-link";

/** The apps on the events endpoint's allow-list. */
export const EVENT_SOURCES: readonly SuiteApp[] = ["book", "shop"];

function from(event: SuiteEnvelope, app: SuiteApp): void {
  if (event.source !== app) throw new SuiteReject(`${event.type} is only accepted from ${app}.`);
}

/** `runtime` supplies the suite settings for anything a handler posts (tests pass their own). */
export function makeHandlers(runtime: () => SuiteRuntime = suiteRuntime): SuiteHandlers {
  const handlers: SuiteHandlers = {
    "order.placed": async (tx, event) => {
      from(event, "shop");
      await applyOrderPlaced(appDb(tx), event.payload, { suite: runtime() });
    },
    "order.cancelled": async (tx, event) => {
      from(event, "shop");
      await applyOrderCancelled(appDb(tx), event.payload, { suite: runtime() });
    },
  };
  for (const type of BOOKING_EVENTS) {
    handlers[type] = async (tx, event) => {
      from(event, "book");
      await applyBookingEvent(appDb(tx), type, event.payload);
    };
  }
  return handlers;
}

export const handlers = makeHandlers();
