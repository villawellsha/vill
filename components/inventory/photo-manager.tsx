"use client";

import { useRef, useState } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { Button, inputClass } from "@/components/ui";
import { addPhotoAction, photoAction } from "@/lib/inventory/actions";
import { PHOTO_MAX_BYTES, PHOTO_MAX_SIDE, PHOTO_TYPES, THUMB_MAX_SIDE, fitWithin, mediaPath } from "@/lib/inventory/media";
import { BUCKETS } from "@/lib/storage/buckets";
import { createClient } from "@/lib/supabase/browser";

export type PhotoItem = { id: string; url: string | null; caption: string; isCover: boolean };

/** Draws the picture no larger than `maxSide` and hands back a JPEG, so phones are not sent camera-sized files. */
async function resized(bitmap: ImageBitmap, maxSide: number): Promise<Blob> {
  const { width, height } = fitWithin(bitmap.width, bitmap.height, maxSide);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  context.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no blob"))), "image/jpeg", 0.82),
  );
}

export function PhotoManager({
  kind,
  parentId,
  photos,
  canEdit,
}: {
  kind: "unit" | "bed";
  parentId: string;
  photos: PhotoItem[];
  canEdit: boolean;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [caption, setCaption] = useState("");

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = fileInput.current?.files?.[0];
    if (!file) return setMessage({ ok: false, text: "Choose a photo first." });
    if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
      return setMessage({ ok: false, text: "That file type is not accepted. Use a JPG, PNG or WebP photo." });
    }
    if (file.size > 4 * PHOTO_MAX_BYTES) {
      return setMessage({ ok: false, text: "That photo is too large. Use one under 20 MB." });
    }
    setBusy(true);
    setMessage(null);
    const uploaded: string[] = [];
    const supabase = createClient();
    try {
      const bitmap = await createImageBitmap(file);
      const [full, thumb] = await Promise.all([resized(bitmap, PHOTO_MAX_SIDE), resized(bitmap, THUMB_MAX_SIDE)]);
      bitmap.close();
      if (full.size > PHOTO_MAX_BYTES) throw new Error("too large");
      const fileId = crypto.randomUUID();
      const path = mediaPath(parentId, "photos", fileId);
      const thumbPath = mediaPath(parentId, "thumbs", fileId);
      for (const [name, blob] of [[path, full], [thumbPath, thumb]] as const) {
        const { error } = await supabase.storage.from(BUCKETS.public).upload(name, blob, { contentType: "image/jpeg", upsert: false });
        if (error) throw error;
        uploaded.push(name);
      }
      const result = await addPhotoAction({ kind, id: parentId, path, thumbPath, caption });
      if (result.ok) {
        setCaption("");
        if (fileInput.current) fileInput.current.value = "";
      }
      setMessage({ ok: Boolean(result.ok), text: result.message ?? "" });
    } catch {
      if (uploaded.length > 0) await supabase.storage.from(BUCKETS.public).remove(uploaded);
      setMessage({ ok: false, text: "The photo was not added. Check that it is a photo and that you are still signed in, then try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {photos.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
          No photos yet. A listing needs at least one before it can be published.
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {photos.map((photo) => (
            <li key={photo.id} className="space-y-2 rounded-lg border border-line p-3">
              {photo.url ? (
                // eslint-disable-next-line @next/next/no-img-element -- already resized at upload; no image optimizer in the path
                <img src={photo.url} alt={photo.caption || "Photo with no caption"} loading="lazy" decoding="async" className="aspect-[4/3] w-full rounded object-cover" />
              ) : (
                <div className="flex aspect-[4/3] w-full items-center justify-center rounded bg-wash text-sm text-muted">Photo not available</div>
              )}
              <p className="text-sm">
                {photo.caption || <span className="text-muted">No caption</span>}
                {photo.isCover ? <span className="ml-2 rounded-full border border-brand/30 px-2 py-0.5 text-xs text-brand">Cover</span> : null}
              </p>
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  {photo.isCover ? null : (
                    <ActionButton action={photoAction} hidden={{ id: photo.id, intent: "cover" }}>
                      Make cover
                    </ActionButton>
                  )}
                  <ActionButton
                    action={photoAction}
                    hidden={{ id: photo.id, intent: "delete" }}
                    confirm="Delete this photo? This cannot be undone."
                    pendingLabel="Deleting…"
                  >
                    Delete
                  </ActionButton>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {canEdit ? (
        <form onSubmit={upload} className="space-y-3 rounded-lg border border-line p-3">
          <div>
            <label htmlFor={`photo-file-${parentId}`} className="mb-1 block text-sm font-medium">
              Add a photo
            </label>
            <input
              ref={fileInput}
              id={`photo-file-${parentId}`}
              type="file"
              accept={PHOTO_TYPES.join(",")}
              className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-md file:border file:border-line file:bg-paper file:px-3"
            />
            <p className="mt-1 text-xs text-muted">JPG, PNG or WebP. It is made smaller before it is sent, and given a new file name.</p>
          </div>
          <div>
            <label htmlFor={`photo-caption-${parentId}`} className="mb-1 block text-sm font-medium">
              Caption (optional)
            </label>
            <input
              id={`photo-caption-${parentId}`}
              value={caption}
              onChange={(event) => setCaption(event.target.value)}
              maxLength={200}
              className={inputClass}
            />
          </div>
          {message ? (
            <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-ok" : "text-danger"}`}>
              {message.text}
            </p>
          ) : null}
          <Button type="submit" kind="secondary" disabled={busy} aria-disabled={busy}>
            {busy ? "Adding…" : "Add photo"}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
