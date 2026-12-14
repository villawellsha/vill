import { one, query } from "@/lib/db";
import type { ContentKey, ContentMap } from "@/lib/types";

// Fallbacks used when a key is missing (e.g. an empty database), so pages
// render an empty state instead of crashing.
export const EMPTY_CONTENT: ContentMap = {
  about: { heading: "", body: "", host: "", included: [], is_placeholder: false },
  faqs: [],
  stats: [],
  badges: [],
  gallery: [],
  location: { directions: "", parking: "", map_query: "" },
  hero_image: "/images/hero-placeholder.svg",
};

export async function getContent<K extends ContentKey>(key: K): Promise<ContentMap[K]> {
  const r = await one<{ json: string }>("SELECT json FROM content WHERE key = ?", [key]);
  if (!r) return EMPTY_CONTENT[key];
  try {
    return JSON.parse(r.json) as ContentMap[K];
  } catch {
    return EMPTY_CONTENT[key];
  }
}

export async function setContent<K extends ContentKey>(key: K, value: ContentMap[K]): Promise<void> {
  await query("INSERT INTO content (key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json", [
    key,
    JSON.stringify(value),
  ]);
}
