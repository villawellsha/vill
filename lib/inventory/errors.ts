type DbLikeError = { code?: string; message?: string; details?: string | null };

/**
 * Plain words for a database refusal. Messages raised by this app's own rule
 * functions (code P0001, P0002, 42501 raised with a sentence) are written for
 * people and are shown as they are; anything else gets a fixed sentence.
 */
export function dbMessage(error: DbLikeError, fallback = "Nothing was saved. Try again."): string {
  const text = `${error.message ?? ""} ${error.details ?? ""}`;
  switch (error.code) {
    case "P0001":
    case "P0002":
      return error.message ?? fallback;
    case "42501":
      // Raised by a rule function with a sentence, or by Postgres itself ("permission denied…", "…row-level security…").
      return /permission denied|row-level security/i.test(text) || !error.message
        ? "Your role does not allow this."
        : error.message;
    case "23505":
      if (/units_property_code_unique/.test(text)) return "Another unit of this property already uses that code.";
      if (/beds_unit_code_unique/.test(text)) return "Another bed of this unit already uses that code.";
      return "That already exists.";
    case "23503":
      if (/properties_owner_fk/.test(text)) return "A property still names this owner. Change the property's owner first.";
      if (/units_property_id_fkey/.test(text)) return "This property still has units.";
      return "Other records still depend on this, so it cannot be removed.";
    case "23514":
      if (/holding_fee_check/.test(text)) return "The holding fee cannot be more than one month's rent.";
      if (/commercial_whole_check/.test(text)) return "A commercial space is rented whole.";
      return "One of the values is not allowed. Check the form and try again.";
    default:
      return fallback;
  }
}
