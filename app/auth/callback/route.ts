import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { safeNext } from "@/lib/auth/safe-next";
import { supabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

const OTP_TYPES: EmailOtpType[] = ["signup", "invite", "magiclink", "recovery", "email_change", "email"];

/**
 * Where the links in the confirmation and reset emails land. Supabase sends
 * either `code` (the default templates) or `token_hash` + `type` (custom
 * templates); both end with a session cookie and a redirect inside this site.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const destination = request.nextUrl.clone();
  destination.search = "";

  const fail = () => {
    destination.pathname = "/sign-in";
    destination.search = "?error=link";
    return NextResponse.redirect(destination);
  };

  if (!supabaseConfigured()) return fail();

  const supabase = await createClient();
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return fail();
  } else if (tokenHash && type && OTP_TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return fail();
  } else {
    return fail();
  }

  const next = safeNext(params.get("next")) ?? "/account";
  const target = new URL(next, destination.origin);
  return NextResponse.redirect(target);
}
