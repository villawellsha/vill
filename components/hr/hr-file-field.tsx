"use client";

import { useRef, useState } from "react";
import { inputClass } from "@/components/ui";
import { HR_BUCKET } from "@/lib/storage/buckets";
import { PRIVATE_FILE_MAX_BYTES, PRIVATE_FILE_TYPES } from "@/lib/storage/private-paths";
import { createClient } from "@/lib/supabase/browser";

/**
 * A file for the HR bucket (an employment contract, an ID). It goes from the
 * browser straight to storage as "<employee id>/<new random id>.<ext>"; the
 * form then carries only that name. The bucket's policy lets only HR add a
 * file, and the name the person gave the file is never kept.
 */
export function HrFileField({ name, employeeId, label, hint, id }: { name: string; employeeId: string; label: string; hint?: string; id: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function upload(file: File | undefined) {
    setPath("");
    if (!file) return setMessage(null);
    const extension = PRIVATE_FILE_TYPES[file.type];
    if (!extension) {
      if (input.current) input.current.value = "";
      return setMessage({ ok: false, text: "That file type is not accepted. Use a PDF, or a JPG, PNG or WebP photo." });
    }
    if (file.size > PRIVATE_FILE_MAX_BYTES) {
      if (input.current) input.current.value = "";
      return setMessage({ ok: false, text: "That file is too large. Use one under 8 MB." });
    }
    setBusy(true);
    setMessage({ ok: true, text: "Uploading…" });
    try {
      const objectName = `${employeeId}/${crypto.randomUUID()}.${extension}`;
      const { error } = await createClient().storage.from(HR_BUCKET).upload(objectName, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      setPath(objectName);
      setMessage({ ok: true, text: "File attached. It is sent with the form." });
    } catch {
      if (input.current) input.current.value = "";
      setMessage({ ok: false, text: "The file was not uploaded. Check that you are still signed in. If it keeps failing, the HR document storage may not be set up yet: ask the admin." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <input ref={input} id={id} type="file" accept={Object.keys(PRIVATE_FILE_TYPES).join(",")} disabled={busy} onChange={(event) => void upload(event.target.files?.[0])} className={`${inputClass} py-2`} />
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
