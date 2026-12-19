import { randomUUID } from "node:crypto";

/** Supabase Storage buckets (supabase/migrations/0007_storage.sql). */
export const BUCKETS = { public: "rentals-public", private: "rentals-private" } as const;

/** Private files are shown through signed links that last 10 minutes (SPEC §2). */
export const SIGNED_URL_SECONDS = 600;

const EXTENSIONS: Record<string, string> = {
  jpg: "jpg",
  jpeg: "jpg",
  png: "png",
  webp: "webp",
  pdf: "pdf",
};

/**
 * Uploads never keep the name the person gave: it can hold personal data and
 * odd characters. The result is "<owner id>/<folder>/<random id>.<ext>", which
 * is also what the private bucket's policy expects for a person's own files.
 */
export function newObjectName(ownerId: string, folder: string, originalName: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(ownerId)) throw new Error("Upload: owner id is not valid.");
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(folder)) throw new Error("Upload: folder name is not valid.");
  const extension = EXTENSIONS[originalName.split(".").pop()?.toLowerCase() ?? ""];
  if (!extension) throw new Error("Upload: this file type is not accepted. Use a JPG, PNG, WebP or PDF.");
  return `${ownerId}/${folder}/${randomUUID()}.${extension}`;
}

type SignedUrlClient = {
  storage: {
    from(bucket: string): {
      createSignedUrl(
        path: string,
        expiresIn: number,
      ): Promise<{ data: { signedUrl: string } | null; error: unknown }>;
    };
  };
};

/** A link to a private file, valid for 10 minutes. Null when the caller may not read it. */
export async function signedUrl(supabase: SignedUrlClient, path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from(BUCKETS.private).createSignedUrl(path, SIGNED_URL_SECONDS);
  return error || !data ? null : data.signedUrl;
}
