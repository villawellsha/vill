import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { privilegedConfigured } from "@/lib/db/privileged";
import { serverEnv } from "@/lib/env";
import { centavosToInput } from "@/lib/money";
import { getEmailProvider } from "@/lib/notify/email";
import { SETTING_GROUPS, SETTING_KEYS, SETTINGS, resolveSettings } from "@/lib/settings";
import { createClient } from "@/lib/supabase/server";
import { SettingsForm, type SettingField } from "./settings-form";

export const metadata: Metadata = { title: "Settings" };

async function Settings() {
  await requireAccess("/admin/settings");
  const supabase = await createClient();
  const { data: rows, error } = await supabase.from("settings").select("key, value");
  if (error || !rows) {
    return <Notice tone="error">The settings could not be loaded. Reload the page to try again.</Notice>;
  }
  const values = resolveSettings(rows);

  const groups = SETTING_GROUPS.map((title) => ({
    title,
    fields: SETTING_KEYS.filter((key) => SETTINGS[key].group === title).map((key): SettingField => {
      const definition = SETTINGS[key];
      const stored = values[key];
      return {
        key,
        label: definition.label,
        help: definition.help,
        unit: definition.unit,
        kind: definition.kind,
        choices: definition.choices,
        multiline: definition.multiline,
        value: definition.kind === "centavos" ? centavosToInput(Number(stored)) : String(stored),
      };
    }),
  }));

  const email = getEmailProvider();
  const env = serverEnv();
  const services = [
    {
      name: "Email",
      on: email.configured,
      detail: email.configured
        ? "Notifications are sent by email and shown in the app."
        : `Not configured: ${email.notConfiguredReason} Notifications are shown in the app only; no email is sent.`,
    },
    {
      name: "Scheduled route",
      on: env.cronSecret !== null,
      detail: env.cronSecret !== null ? "The secret is set." : "Not configured: CRON_SECRET is not set, so /api/cron refuses every request.",
    },
    {
      name: "Server database connection",
      on: privilegedConfigured(),
      detail: privilegedConfigured()
        ? "Set. Used by notifications and scheduled jobs."
        : "Not configured: DATABASE_URL is not set, so notifications and scheduled jobs cannot write.",
    },
  ];

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-lg font-medium">Services</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {services.map((service) => (
            <li key={service.name}>
              <span className="font-medium">{service.name}: </span>
              <span className={service.on ? "text-ok" : "text-warn"}>{service.on ? "On. " : "Off. "}</span>
              {service.detail}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">These are set as environment variables on the server, not on this screen.</p>
      </Card>
      <Card>
        <h2 className="text-lg font-medium">Cancellation policies</h2>
        <p className="mt-2 text-sm">How much of a holding fee is returned when a booking is cancelled or its hold runs out. Online booking needs one policy in force.</p>
        <p className="mt-2">
          <Link href="/admin/settings/policies" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
            Open cancellation policies
          </Link>
        </p>
      </Card>
      <SettingsForm groups={groups} />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <>
      <PageHeading
        title="Settings"
        lead="Fees, hold lengths, grace days and business details. The values here are starting defaults: confirm each one before real tenants use the system."
      />
      <Suspense fallback={<Loading label="Loading settings…" />}>
        <Settings />
      </Suspense>
    </>
  );
}
