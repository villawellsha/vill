"use client";

import { useRef, useState } from "react";
import { inputClass } from "@/components/ui";
import { BUCKETS } from "@/lib/storage/buckets";
import { PRIVATE_FILE_MAX_BYTES, PRIVATE_FILE_TYPES, privatePath, type PrivateFolder } from "@/lib/storage/private-paths";
import { createClient } from "@/lib/supabase/browser";

/**
 * A file for the private bucket (an ID, a contract). The file goes from the
 * browser straight to storage, under a new random name; the form then
 * carries only that name in a hidden field. Type and size are checked here
 * and again by the bucket itself.
 */
export function PrivateFileField({
  name,
  ownerId,
  folder,
  label,
  hint,
  id,
}: {
  name: string;
  /** The person the file is about: the first folder of its name. */
  ownerId: string;
  folder: PrivateFolder;
  label: string;
  hint?: string;
  id: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function upload(file: File | undefined) {
    setPath("");
    if (!file) return setMessage(null);
    if (!PRIVATE_FILE_TYPES[file.type]) {
      if (input.current) input.current.value = "";
      return setMessage({ ok: false, text: "That file type is not accepted. Use a JPG, PNG or WebP photo, or a PDF." });
    }
    if (file.size > PRIVATE_FILE_MAX_BYTES) {
      if (input.current) input.current.value = "";
      return setMessage({ ok: false, text: "That file is too large. Use one under 8 MB." });
    }
    setBusy(true);
    setMessage({ ok: true, text: "Uploading…" });
    try {
      const objectName = privatePath(ownerId, folder, crypto.randomUUID(), file.type);
      const { error } = await createClient().storage.from(BUCKETS.private).upload(objectName, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      setPath(objectName);
      setMessage({ ok: true, text: "File attached. It is sent with the form." });
    } catch {
      if (input.current) input.current.value = "";
      setMessage({ ok: false, text: "The file was not uploaded. Check that you are still signed in, then choose it again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <input
        ref={input}
        id={id}
        type="file"
        accept={Object.keys(PRIVATE_FILE_TYPES).join(",")}
        disabled={busy}
        onChange={(event) => void upload(event.target.files?.[0])}
        className={`${inputClass} py-2`}
      />
      <input type="hidden" name={name} value={path} />
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
      {message ? (
        <p role={message.ok ? "status" : "alert"} className={`mt-1 text-sm ${message.ok ? "text-ok" : "text-danger"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
