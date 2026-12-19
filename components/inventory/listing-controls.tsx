import { ActionButton } from "@/components/forms/action-button";
import { Facts } from "@/components/inventory/crumbs";
import { PhotoManager } from "@/components/inventory/photo-manager";
import { PublishedBadge } from "@/components/inventory/status-badge";
import { Card } from "@/components/ui";
import { publicEnv, supabaseConfigured } from "@/lib/env";
import { setPublishedAction } from "@/lib/inventory/actions";
import { publicPhotoUrl } from "@/lib/inventory/media";
import { formatPesos } from "@/lib/money";
import type { UnitMediaRow } from "@/lib/supabase/database.types";

type Terms = {
  monthly_rent_centavos: number | null;
  deposit_months: number;
  advance_months: number;
  holding_fee_centavos: number;
  bookable_online: boolean;
};

export function TermsCard({ terms }: { terms: Terms }) {
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-medium">Rent and fees</h2>
      <Facts
        rows={[
          ["Monthly rent", terms.monthly_rent_centavos === null ? "Not set" : formatPesos(terms.monthly_rent_centavos)],
          ["Deposit", `${terms.deposit_months} ${terms.deposit_months === 1 ? "month" : "months"}`],
          ["Advance", `${terms.advance_months} ${terms.advance_months === 1 ? "month" : "months"}`],
          ["Holding fee", terms.holding_fee_centavos === 0 ? "None" : formatPesos(terms.holding_fee_centavos)],
          ["Online booking", terms.bookable_online ? "Allowed" : "Not allowed"],
        ]}
      />
      <p className="text-xs text-muted">A change here applies to new leases and bookings only, never to an existing one, and is written to the audit log.</p>
    </Card>
  );
}

export function PublishCard({ kind, id, published, canEdit, note }: { kind: "unit" | "bed"; id: string; published: boolean; canEdit: boolean; note?: string }) {
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-medium">Public listing</h2>
      <p>
        <PublishedBadge published={published} />
      </p>
      <p className="text-sm text-muted">
        A published {kind} shows on the public site only while its status is Available, or On notice with a date. Publishing needs a photo, a monthly rent
        and a description.
        {note ? ` ${note}` : ""}
      </p>
      {canEdit ? (
        <ActionButton action={setPublishedAction} hidden={{ kind, id, published: published ? "false" : "true" }} kind={published ? "secondary" : "primary"}>
          {published ? "Unpublish" : "Publish"}
        </ActionButton>
      ) : null}
    </Card>
  );
}

export function PhotosCard({
  kind,
  id,
  media,
  canEdit,
  note,
}: {
  kind: "unit" | "bed";
  id: string;
  media: Pick<UnitMediaRow, "id" | "path" | "thumb_path" | "caption" | "is_cover">[];
  canEdit: boolean;
  note?: string;
}) {
  const base = supabaseConfigured() ? publicEnv().supabaseUrl : null;
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-medium">Photos</h2>
      {note ? <p className="text-sm text-muted">{note}</p> : null}
      <PhotoManager
        kind={kind}
        parentId={id}
        canEdit={canEdit}
        photos={media.map((photo) => ({
          id: photo.id,
          url: publicPhotoUrl(base, photo.thumb_path ?? photo.path),
          caption: photo.caption,
          isCover: photo.is_cover,
        }))}
      />
    </Card>
  );
}
