import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { supabaseOptions } from "@/lib/supabase/options";

describe("Supabase client options", () => {
  it("send every table request to schema rentals", async () => {
    const seen: Record<string, string | null>[] = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      seen.push({
        url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        acceptProfile: headers.get("accept-profile"),
        contentProfile: headers.get("content-profile"),
      });
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    };
    const client = createClient("https://example.supabase.co", "sb_publishable_test", {
      ...supabaseOptions,
      global: { fetch: fakeFetch },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    await client.from("profiles").select("id");
    await client.from("profiles").update({ full_name: "x" }).eq("id", "00000000-0000-0000-0000-000000000000");

    expect(seen).toHaveLength(2);
    expect(seen[0].url).toContain("/rest/v1/profiles");
    expect(seen[0].acceptProfile).toBe("rentals");
    expect(seen[1].contentProfile).toBe("rentals");
  });
});
