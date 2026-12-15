// Read-only views of the ledger. Staff never receive a cost or value figure:
// the fields are nulled here, on the server, before anything is rendered.
import { addDays, isDate, manilaToIso } from "./dates";
import type { Db } from "./db-core";
import { valueCentavos } from "./qty";
import type { Role } from "./types";

export const PAGE_SIZE = 50;

export type MovementView = {
  id: number;
  at: string;
  docNo: string;
  type: "receive" | "use" | "adjust";
  /** "Receive", "Use", "Adjust", "Count variance" or "Cost correction". */
  typeLabel: string;
  itemId: number;
  sku: string;
  itemName: string;
  unit: string;
  qtyDelta: number;
  unitCost: number | null;
  valueCentavos: number | null;
  refNo: string | null;
  supplier: string | null;
  purpose: string | null;
  purposeText: string | null;
  reason: string | null;
  note: string | null;
  actor: Role;
  actorName: string;
  /** The booking this use was recorded against, when the booking system told us about it (SPEC-07 6.2). */
  bookingCode: string | null;
  /** Quantity on hand right after this movement (item history only). */
  balance: number | null;
};

type Row = {
  id: number; created_at: string; doc_no: string; type: "receive" | "use" | "adjust"; item_id: number; sku: string; item_name: string; unit: string;
  qty_delta: number; unit_cost: number | null; ref_no: string | null; supplier: string | null; purpose: string | null; purpose_text: string | null;
  reason: string | null; note: string | null; actor: Role; actor_name: string; booking_code: string | null; balance?: number | null;
};

export const MOVEMENT_SELECT = `
  select m.id, m.created_at, m.doc_no, m.type, m.item_id, i.sku, i.name as item_name, u.name as unit, m.qty_delta, m.unit_cost,
         m.ref_no, s.name as supplier, m.purpose, m.purpose_text, m.reason, m.note, m.actor, m.actor_name, m.booking_code
    from movements m
    join items i on i.id = m.item_id
    join units u on u.id = i.unit_id
    left join suppliers s on s.id = m.supplier_id`;

export function toView(row: Row, viewer: Role): MovementView {
  const owner = viewer === "owner";
  const correction = row.type === "adjust" && row.qty_delta === 0;
  return {
    id: row.id,
    at: row.created_at,
    docNo: row.doc_no,
    type: row.type,
    typeLabel: row.type === "receive" ? "Receive" : row.type === "use" ? "Use" : correction ? "Cost correction" : row.reason === "count variance" ? "Count variance" : "Adjust",
    itemId: row.item_id,
    sku: row.sku,
    itemName: row.item_name,
    unit: row.unit,
    qtyDelta: row.qty_delta,
    unitCost: owner ? row.unit_cost : null,
    valueCentavos: owner && row.unit_cost !== null ? valueCentavos(Math.abs(row.qty_delta), row.unit_cost) : null,
    refNo: row.ref_no,
    supplier: row.supplier,
    purpose: row.purpose,
    purposeText: row.purpose_text,
    reason: row.reason,
    note: row.note,
    actor: row.actor,
    actorName: row.actor_name,
    bookingCode: row.booking_code ?? null,
    balance: row.balance ?? null,
  };
}

export type MovementFilters = { itemId?: number; type?: string; purpose?: string; from?: string; to?: string; page?: number; booking?: string };

export async function listMovements(db: Db, viewer: Role, filters: MovementFilters) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (filters.itemId) add("m.item_id = ?", filters.itemId);
  if (filters.type === "receive" || filters.type === "use" || filters.type === "adjust") add("m.type = ?", filters.type);
  if (filters.purpose) add("m.purpose = ?", filters.purpose);
  if (filters.booking) add("m.booking_code = ?", filters.booking);
  if (filters.from && isDate(filters.from)) add("m.created_at >= ?", manilaToIso(filters.from));
  if (filters.to && isDate(filters.to)) add("m.created_at < ?", manilaToIso(addDays(filters.to, 1)));
  const clause = where.length ? `where ${where.join(" and ")}` : "";
  const total = (await db.get<{ n: number }>(`select count(*)::int as n from movements m ${clause}`, params))!.n;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(filters.page ?? 1) || 1), pages);
  const rows = await db.all<Row>(`${MOVEMENT_SELECT} ${clause} order by m.id desc limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`, params);
  return { rows: rows.map((r) => toView(r, viewer)), total, page, pages };
}

/** All lines posted together under one document number. */
export async function docMovements(db: Db, viewer: Role, docNo: string): Promise<MovementView[]> {
  const rows = await db.all<Row>(`${MOVEMENT_SELECT} where m.doc_no = $1 order by m.id`, [docNo]);
  return rows.map((r) => toView(r, viewer));
}

/** One item's full history, newest first, with the running balance. */
export async function itemMovements(db: Db, viewer: Role, itemId: number): Promise<MovementView[]> {
  const rows = await db.all<Row>(
    `select h.* from (
       select x.*, (sum(x.qty_delta) over (order by x.id))::int as balance from (${MOVEMENT_SELECT} where m.item_id = $1) x
     ) h order by h.id desc`,
    [itemId],
  );
  return rows.map((r) => toView(r, viewer));
}
