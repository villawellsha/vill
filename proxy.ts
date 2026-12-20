import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { decideAccess, isImpossibleListingPath, isProtectedPath, type Viewer } from "@/lib/auth/access";
import { isHrRole, isRole } from "@/lib/auth/roles";
import { publicEnv, supabaseConfigured } from "@/lib/env";
import type { Database } from "@/lib/supabase/database.types";
import { supabaseOptions } from "@/lib/supabase/options";

/**
 * Runs before every page request:
 *  1. keeps the Supabase session cookie fresh;
 *  2. answers 404 for a listing address whose id is not an id;
 *  3. sends visitors away from /account, /admin, /staff and /admin/hr unless
 *     their role allows the area (lib/auth/access.ts).
 *
 * This is the first of three checks. The area layouts check again, and the
 * database policies are what actually refuse the data.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const guarded = isProtectedPath(pathname);

  // A listing address that cannot be a listing (its id is not an id) is answered
  // here, before any page starts to stream, so that it is a real 404.
  if (isImpossibleListingPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/__not-found";
    url.search = "";
    return NextResponse.rewrite(url);
  }

  const signInUrl = () => {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return url;
  };

  if (!supabaseConfigured()) {
    return guarded ? NextResponse.redirect(signInUrl()) : NextResponse.next({ request });
  }

  const hasSession = request.cookies.getAll().some((cookie) => cookie.name.startsWith("sb-"));
  if (!hasSession) {
    return guarded ? NextResponse.redirect(signInUrl()) : NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const refreshed: { name: string; value: string; options: Parameters<typeof response.cookies.set>[2] }[] = [];
  const cacheHeaders: Record<string, string> = {};

  const { supabaseUrl, supabaseKey } = publicEnv();
  const supabase = createServerClient<Database, "rentals">(supabaseUrl, supabaseKey, {
    ...supabaseOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        refreshed.push(...cookiesToSet);
        Object.assign(cacheHeaders, headers);
        applySession(response);
      },
    },
  });

  /** Refreshed cookies must reach the browser whatever response is returned. */
  function applySession(target: NextResponse) {
    for (const { name, value, options } of refreshed) target.cookies.set(name, value, options);
    for (const [key, value] of Object.entries(cacheHeaders)) target.headers.set(key, value);
    return target;
  }

  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!guarded) return response;

  let viewer: Viewer | null = null;
  if (user) {
    const { data: profile } = await supabase.from("profiles").select("role, hr_role").eq("id", user.id).maybeSingle();
    viewer = {
      role: isRole(profile?.role) ? profile.role : "tenant",
      hrRole: isHrRole(profile?.hr_role) ? profile.hr_role : "none",
    };
  }

  const decision = decideAccess(pathname, viewer);
  if (decision === "sign-in") {
    return applySession(NextResponse.redirect(signInUrl()));
  }
  if (decision === "forbidden") {
    const url = request.nextUrl.clone();
    url.pathname = "/no-access";
    url.search = "";
    return applySession(NextResponse.redirect(url));
  }
  return response;
}

export const config = {
  matcher: [
    // Everything except Next.js internals, static files, the scheduled route (it has its own secret)
    // and the payment webhook (it is checked by its signature).
    "/((?!_next/static|_next/image|favicon.ico|api/cron|api/webhooks|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)",
  ],
};
