import { getDb } from "@/lib/db";
import { suite } from "@/lib/suite-app";
import { refreshLinks } from "@/lib/suite-links";
import { cronRoute } from "@/lib/suite/routes";

export const dynamic = "force-dynamic";

const deliver = cronRoute(suite);

// Daily (vercel.json): delivers queued events, then refreshes which variants
// inventory sells through the shop. The refresh runs after the response.
export async function GET(request: Request): Promise<Response> {
  const response = await deliver(request);
  if (response.status === 200) suite.schedule(async () => refreshLinks(await getDb(), suite.runtime()));
  return response;
}
