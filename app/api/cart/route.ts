import { z } from "zod";
import { cartLines } from "@/lib/catalog";
import { getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";

const schema = z.object({ ids: z.array(z.number().int().positive()).max(100) });

/** Current name, price, picture and stock for the variants in a cart. */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send JSON." }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Send a list of variant ids." }, { status: 400 });
  const db = await getDb();
  const [lines, settings] = await Promise.all([cartLines(db, parsed.data.ids), getSettings(db)]);
  return Response.json({ lines, freeShippingThreshold: settings.freeShippingThreshold }, { headers: { "Cache-Control": "no-store" } });
}
