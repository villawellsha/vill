import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { landingPath } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Home() {
  const actor = await requireSession();
  redirect(landingPath(actor));
}
