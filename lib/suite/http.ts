// Response helpers shared by the guard and the route factories. Web APIs only.

const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

export function suiteJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

export const unauthorized = (): Response => suiteJson(401, { error: "unauthorized" });
export const badRequest = (): Response => suiteJson(400, { error: "bad_request" });
export const rejected = (reason: string): Response => suiteJson(422, { error: "rejected", reason });
export const serverError = (): Response => suiteJson(500, { error: "server_error" });

/** Current time in Manila as ISO-8601 with the +08:00 offset (Manila has no daylight saving). */
export function manilaIso(date: Date): string {
  return `${new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 19)}+08:00`;
}
