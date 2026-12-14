import { getDb } from "@/lib/db";
import type { Inquiry, InquiryStatus, InquiryType } from "@/lib/types";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? null : String(v));
const toInquiry = (r: Row): Inquiry => ({
  id: Number(r.id),
  type: r.type as InquiryType,
  name: String(r.name),
  mobile: String(r.mobile),
  email: str(r.email),
  occasion: str(r.occasion),
  preferred_date: str(r.preferred_date),
  pax: r.pax == null ? null : Number(r.pax),
  budget: str(r.budget),
  message: String(r.message),
  status: r.status as InquiryStatus,
  notes: String(r.notes),
  created_at: String(r.created_at),
});

export function listInquiries(filter: { type?: InquiryType; status?: InquiryStatus } = {}): Inquiry[] {
  const where: string[] = [];
  const args: string[] = [];
  if (filter.type) {
    where.push("type = ?");
    args.push(filter.type);
  }
  if (filter.status) {
    where.push("status = ?");
    args.push(filter.status);
  }
  const sql = `SELECT * FROM inquiries ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC, id DESC`;
  return (getDb().prepare(sql).all(...args) as Row[]).map(toInquiry);
}

export function getInquiry(id: number): Inquiry | null {
  const r = getDb().prepare("SELECT * FROM inquiries WHERE id = ?").get(id) as Row | undefined;
  return r ? toInquiry(r) : null;
}

export function countNewInquiries(): number {
  const r = getDb().prepare("SELECT COUNT(*) AS n FROM inquiries WHERE status = 'new'").get() as { n: number };
  return Number(r.n);
}

export function insertInquiry(i: Omit<Inquiry, "id">): number {
  const res = getDb()
    .prepare(
      "INSERT INTO inquiries (type, name, mobile, email, occasion, preferred_date, pax, budget, message, status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(i.type, i.name, i.mobile, i.email, i.occasion, i.preferred_date, i.pax, i.budget, i.message, i.status, i.notes, i.created_at);
  return Number(res.lastInsertRowid);
}

export function updateInquiry(id: number, patch: { status: InquiryStatus; notes: string }): void {
  getDb().prepare("UPDATE inquiries SET status = ?, notes = ? WHERE id = ?").run(patch.status, patch.notes, id);
}
