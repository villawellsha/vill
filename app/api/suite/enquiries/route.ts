import { createEnquiry } from "@/lib/enquiries";
import { RuleError } from "@/lib/errors";
import { rejected, suiteJson } from "@/lib/suite/http";
import { suiteRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
/** SPEC-07 section 6.1: the website's contact form becomes an enquiry here. The body is never logged. */
export const POST = suiteRoute(suite, { allow: ["site"] }, async ({ db, json }) => {
  try {
    await createEnquiry(db, json);
    return suiteJson(201, { ok: true });
  } catch (error) {
    if (error instanceof RuleError) return rejected(error.message);
    throw error;
  }
});
