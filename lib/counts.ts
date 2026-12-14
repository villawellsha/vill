// Read-only views of count sessions. Writing happens in lib/stock.ts.
import type { Db } from "./db-core";

export type CountSession = {
  id: number; docNo: string; scope: "all" | "category"; category: string | null; status: "open" | "posted" | "discarded";
  startedAt: string; startedBy: string; closedAt: string | null; closedBy: string | null; lines: number; counted: number; variances: number;
};

const SESSION_SELECT = `
  select s.id, s.doc_no as "docNo", s.scope, c.name as category, s.status, s.started_at as "startedAt", s.started_by as "startedBy",
         s.posted_at as "closedAt", s.posted_by as "closedBy",
         (select count(*)::int from count_lines l where l.session_id = s.id) as lines,
         (select count(*)::int from count_lines l where l.session_id = s.id and l.actual is not null) as counted,
         (select count(*)::int from count_lines l where l.session_id = s.id and l.actual is not null and l.variance <> 0) as variances
    from count_sessions s left join categories c on c.id = s.category_id`;

export const openCountSession = (db: Db) => db.get<CountSession>(`${SESSION_SELECT} where s.status = 'open'`);
export const getCountSession = (db: Db, id: number) => db.get<CountSession>(`${SESSION_SELECT} where s.id = $1`, [id]);
export const listCountSessions = (db: Db) => db.all<CountSession>(`${SESSION_SELECT} order by s.id desc limit 100`);

export type CountLine = { itemId: number; sku: string; name: string; unit: string; category: string; expected: number; actual: number | null; variance: number | null };

export function countLines(db: Db, sessionId: number): Promise<CountLine[]> {
  return db.all<CountLine>(
    `select l.item_id as "itemId", i.sku, i.name, u.name as unit, c.name as category, l.expected, l.actual, l.variance
       from count_lines l join items i on i.id = l.item_id join units u on u.id = i.unit_id join categories c on c.id = i.category_id
      where l.session_id = $1 order by c.name, i.name`,
    [sessionId],
  );
}

export type CountReview = {
  docNo: string; total: number; counted: number;
  variances: CountLine[];
  uncounted: { itemId: number; sku: string; name: string }[];
  /** Items that have moved since the session started: their expected figure is stale. */
  stale: { itemId: number; name: string; unit: string; movements: number; expected: number; onHand: number }[];
};

export async function countReview(db: Db, sessionId: number): Promise<CountReview | null> {
  const session = await getCountSession(db, sessionId);
  if (!session) return null;
  const lines = await countLines(db, sessionId);
  const stale = await db.all<CountReview["stale"][number]>(
    `select i.id as "itemId", i.name, u.name as unit, count(m.id)::int as movements, l.expected, i.qty as "onHand"
       from count_lines l join items i on i.id = l.item_id join units u on u.id = i.unit_id
       join movements m on m.item_id = l.item_id and m.created_at > $2 and m.doc_no <> $3
      where l.session_id = $1 group by i.id, i.name, u.name, l.expected, i.qty order by i.name`,
    [sessionId, session.startedAt, session.docNo],
  );
  return {
    docNo: session.docNo,
    total: lines.length,
    counted: lines.filter((l) => l.actual !== null).length,
    variances: lines.filter((l) => l.actual !== null && l.variance !== 0),
    uncounted: lines.filter((l) => l.actual === null).map((l) => ({ itemId: l.itemId, sku: l.sku, name: l.name })),
    stale,
  };
}
