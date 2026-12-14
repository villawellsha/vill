import { one, query } from "@/lib/db";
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

export async function listReviews(): Promise<Review[]> {
  return (await query("SELECT * FROM reviews ORDER BY id")).map(toReview);
}

export async function insertReview(r: Omit<Review, "id">): Promise<number> {
  const row = await one(
    "INSERT INTO reviews (guest_name, occasion, text, rating, published, is_placeholder) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
    [r.guest_name, r.occasion, r.text, r.rating, r.published ? 1 : 0, r.is_placeholder ? 1 : 0],
  );
  return Number(row!.id);
}

export async function updateReview(id: number, r: Omit<Review, "id">): Promise<void> {
  await query(
    "UPDATE reviews SET guest_name = ?, occasion = ?, text = ?, rating = ?, published = ?, is_placeholder = ? WHERE id = ?",
    [r.guest_name, r.occasion, r.text, r.rating, r.published ? 1 : 0, r.is_placeholder ? 1 : 0, id],
  );
}

export async function setReviewPublished(id: number, published: boolean): Promise<void> {
  await query("UPDATE reviews SET published = ? WHERE id = ?", [published ? 1 : 0, id]);
}

export async function deleteReview(id: number): Promise<void> {
  await query("DELETE FROM reviews WHERE id = ?", [id]);
}
