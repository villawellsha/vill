/** A problem the person using the site can fix; its message is shown to them. */
export class RuleError extends Error {}

/** The chosen slot is no longer free. The booking form sends the guest back to pick another. */
export class SlotTakenError extends RuleError {}
