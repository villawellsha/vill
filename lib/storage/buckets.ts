/** Supabase Storage buckets (supabase/migrations/0007_storage.sql). Safe to import in the browser. */
export const BUCKETS = { public: "rentals-public", private: "rentals-private" } as const;

/**
 * Employee documents (build step 18). A bucket of its own, made by
 * supabase/owner-sql/hr_documents_bucket.sql: office staff read every file
 * in the private bucket above, and HR documents are not for them.
 */
export const HR_BUCKET = "rentals-hr";
