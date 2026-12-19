/**
 * Every environment variable the app reads is read here, so the list in
 * README.md and .env.example can be checked against one file.
 *
 * NEXT_PUBLIC_* names must appear literally: Next.js inlines them at build time.
 */

/** The only Postgres schema this app owns or reads. */
export const DB_SCHEMA = "rentals" as const;

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function supabaseConfigured(): boolean {
  return Boolean(
    clean(process.env.NEXT_PUBLIC_SUPABASE_URL) && clean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  );
}

export type PublicEnv = { supabaseUrl: string; supabaseKey: string; siteUrl: string };

export function siteUrl(): string {
  return (clean(process.env.NEXT_PUBLIC_SITE_URL) ?? "http://localhost:3000").replace(/\/+$/, "");
}

/** Safe in the browser. Throws a plain message when Supabase is not set up. */
export function publicEnv(): PublicEnv {
  const supabaseUrl = clean(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const supabaseKey = clean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  if (!supabaseUrl || !supabaseKey) {
    throw new Error(
      "Supabase is not configured: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.",
    );
  }
  return { supabaseUrl, supabaseKey, siteUrl: siteUrl() };
}

export type ServerEnv = {
  databaseUrl: string | null;
  cronSecret: string | null;
  emailApiKey: string | null;
  emailFrom: string | null;
  paymentProvider: string | null;
  paymentSecretKey: string | null;
  paymentWebhookSecret: string | null;
};

/** Server only. Never pass the result to a Client Component or a log. */
export function serverEnv(): ServerEnv {
  return {
    databaseUrl: clean(process.env.DATABASE_URL),
    cronSecret: clean(process.env.CRON_SECRET),
    emailApiKey: clean(process.env.EMAIL_API_KEY),
    emailFrom: clean(process.env.EMAIL_FROM),
    paymentProvider: clean(process.env.PAYMENT_PROVIDER),
    paymentSecretKey: clean(process.env.PAYMENT_SECRET_KEY),
    paymentWebhookSecret: clean(process.env.PAYMENT_WEBHOOK_SECRET),
  };
}
