/**
 * Object names in the private bucket (supabase/migrations/0007_storage.sql).
 * Safe to import in the browser.
 *
 * "<owner's user id>/<folder>/<new random id>.<ext>". The first folder is the
 * person the file is about: the storage policies let that person read it,
 * and office staff read and write everything. The name the person gave the
 * file is never kept (SPEC §7).
 */

export const PRIVATE_FILE_TYPES: Record<string, "jpg" | "png" | "webp" | "pdf"> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

/** A little under the bucket's own 10 MB limit. */
export const PRIVATE_FILE_MAX_BYTES = 8 * 1024 * 1024;

export type PrivateFolder = "ids" | "contracts" | "proofs" | "meters" | "checklists" | "tickets" | "expenses";

const NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function privatePath(ownerId: string, folder: PrivateFolder, fileId: string, mimeType: string): string {
  const extension = PRIVATE_FILE_TYPES[mimeType];
  if (!extension) throw new Error("Upload: this file type is not accepted. Use a JPG, PNG, WebP or PDF.");
  if (!NAME.test(ownerId) || !NAME.test(fileId)) throw new Error("Upload: the id is not valid.");
  return `${ownerId}/${folder}/${fileId}.${extension}`;
}

/** True for a path this app made, in that folder, and (when given) for that owner. */
export function isPrivatePath(path: unknown, folder: PrivateFolder, ownerId?: string): path is string {
  if (typeof path !== "string") return false;
  const [owner, middle, file, ...rest] = path.split("/");
  if (rest.length > 0 || middle !== folder || !owner || !file) return false;
  const [name, extension, ...more] = file.split(".");
  if (more.length > 0 || !NAME.test(owner) || !NAME.test(name)) return false;
  if (!Object.values(PRIVATE_FILE_TYPES).includes(extension as "jpg")) return false;
  return ownerId === undefined || owner === ownerId;
}
