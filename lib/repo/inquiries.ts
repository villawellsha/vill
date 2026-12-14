import { one, query } from "@/lib/db";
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

export async function listInquiries(filter: { type?: InquiryType; status?: InquiryStatus } = {}): Promise<Inquiry[]> {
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
  return (await query(sql, args)).map(toInquiry);
}

export async function getInquiry(id: number): Promise<Inquiry | null> {
  const r = await one("SELECT * FROM inquiries WHERE id = ?", [id]);
  return r ? toInquiry(r) : null;
}

export async function countNewInquiries(): Promise<number> {
  const r = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM inquiries WHERE status = 'new'");
  return Number(r?.n ?? 0);
}

export async function insertInquiry(i: Omit<Inquiry, "id">): Promise<number> {
  const r = await one(
    "INSERT INTO inquiries (type, name, mobile, email, occasion, preferred_date, pax, budget, message, status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
    [i.type, i.name, i.mobile, i.email, i.occasion, i.preferred_date, i.pax, i.budget, i.message, i.status, i.notes, i.created_at],
  );
  return Number(r!.id);
}

export async function updateInquiry(id: number, patch: { status: InquiryStatus; notes: string }): Promise<void> {
  await query("UPDATE inquiries SET status = ?, notes = ? WHERE id = ?", [patch.status, patch.notes, id]);
}
