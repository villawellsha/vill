import { BUCKETS } from "@/lib/storage/buckets";

/** Unit photos: object names in bucket rentals-public, and their public addresses. */

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** The bucket's own limit (supabase/migrations/0007_storage.sql). */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
/** Longest side of the stored photo and of its small copy for lists, in pixels. */
export const PHOTO_MAX_SIDE = 1600;
export const THUMB_MAX_SIDE = 480;

const NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** "<unit or bed id>/<photos|thumbs>/<new random id>.jpg". The name the person gave the file is never kept. */
export function mediaPath(parentId: string, folder: "photos" | "thumbs", fileId: string, extension: "jpg" | "png" | "webp" = "jpg"): string {
  if (!NAME.test(parentId) || !NAME.test(fileId)) throw new Error("Photo: the id is not valid.");
  return `${parentId}/${folder}/${fileId}.${extension}`;
}

export function isMediaPath(path: string, folder: "photos" | "thumbs"): boolean {
  const [parent, middle, file, ...rest] = path.split("/");
  if (rest.length > 0 || middle !== folder || !parent || !file) return false;
  const [name, extension, ...more] = file.split(".");
  return more.length === 0 && NAME.test(parent) && NAME.test(name) && ["jpg", "png", "webp"].includes(extension);
}

/** Public address of a photo. Null when Supabase is not configured or the path is not one of ours. */
export function publicPhotoUrl(supabaseUrl: string | null | undefined, path: string | null | undefined): string | null {
  if (!supabaseUrl || !path) return null;
  if (!isMediaPath(path, "photos") && !isMediaPath(path, "thumbs")) return null;
  return `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${BUCKETS.public}/${path}`;
}

/** Fit (width, height) inside a square of `maxSide`, never enlarging. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
