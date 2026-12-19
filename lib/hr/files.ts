import { HR_BUCKET } from "@/lib/storage/buckets";
import { SIGNED_URL_SECONDS } from "@/lib/storage";

type SignedUrlClient = {
  storage: { from(bucket: string): { createSignedUrl(path: string, expiresIn: number): Promise<{ data: { signedUrl: string } | null; error: unknown }> } };
};

/** A link to an HR document, valid for 10 minutes. Null when the caller may not read it, or the bucket is not set up. */
export async function signedHrUrl(supabase: SignedUrlClient, path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from(HR_BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  return error || !data ? null : data.signedUrl;
}
