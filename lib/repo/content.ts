import { getDb } from "@/lib/db";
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

export function getContent<K extends ContentKey>(key: K): ContentMap[K] {
  const r = getDb().prepare("SELECT json FROM content WHERE key = ?").get(key) as
    | { json: string }
    | undefined;
  if (!r) return EMPTY_CONTENT[key];
  try {
    return JSON.parse(r.json) as ContentMap[K];
  } catch {
    return EMPTY_CONTENT[key];
  }
}

export function setContent<K extends ContentKey>(key: K, value: ContentMap[K]): void {
  getDb()
    .prepare("INSERT INTO content (key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json")
    .run(key, JSON.stringify(value));
}
