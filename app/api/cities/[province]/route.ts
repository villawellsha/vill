import { citiesOf } from "@/lib/ph";

/** Cities and municipalities of one province, fetched when the province is chosen. */
export async function GET(_request: Request, { params }: { params: Promise<{ province: string }> }) {
  const { province } = await params;
  const cities = citiesOf(province);
  if (!cities) return Response.json({ error: "Unknown province." }, { status: 404 });
  return Response.json(cities, { headers: { "Cache-Control": "public, max-age=86400" } });
}
