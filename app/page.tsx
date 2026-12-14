import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function Home() {
  const actor = await requireSession();
  redirect(actor.role === "owner" ? "/dashboard" : "/use");
}
