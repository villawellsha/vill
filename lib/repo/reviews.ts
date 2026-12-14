import { getDb } from "@/lib/db";
import type { Review } from "@/lib/types";

type Row = Record<string, unknown>;
const toReview = (r: Row): Review => ({
  id: Number(r.id),
  guest_name: String(r.guest_name),
  occasion: String(r.occasion),
  text: String(r.text),
  rating: Number(r.rating),
  published: Boolean(r.published),
  is_placeholder: Boolean(r.is_placeholder),
});

export function listReviews(): Review[] {
  return (getDb().prepare("SELECT * FROM reviews ORDER BY id").all() as Row[]).map(toReview);
}

export function insertReview(r: Omit<Review, "id">): number {
  const res = getDb()
    .prepare("INSERT INTO reviews (guest_name, occasion, text, rating, published, is_placeholder) VALUES (?, ?, ?, ?, ?, ?)")
    .run(r.guest_name, r.occasion, r.text, r.rating, r.published ? 1 : 0, r.is_placeholder ? 1 : 0);
  return Number(res.lastInsertRowid);
}

export function updateReview(id: number, r: Omit<Review, "id">): void {
  getDb()
    .prepare("UPDATE reviews SET guest_name = ?, occasion = ?, text = ?, rating = ?, published = ?, is_placeholder = ? WHERE id = ?")
    .run(r.guest_name, r.occasion, r.text, r.rating, r.published ? 1 : 0, r.is_placeholder ? 1 : 0, id);
}

export function setReviewPublished(id: number, published: boolean): void {
  getDb().prepare("UPDATE reviews SET published = ? WHERE id = ?").run(published ? 1 : 0, id);
}

export function deleteReview(id: number): void {
  getDb().prepare("DELETE FROM reviews WHERE id = ?").run(id);
}
