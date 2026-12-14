import type { Metadata } from "next";
import {
  ActionForm,
  CheckboxField,
  FormMessage,
  SelectField,
  SubmitButton,
  TextField,
  TextareaField,
} from "@/components/admin/form";
import { RowCheckbox, RowInput } from "@/components/admin/rows";
import { EmptyState, Notice, PageHeader, PlaceholderBadge } from "@/components/admin/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getContent } from "@/lib/repo/content";
import { listReviews } from "@/lib/repo/reviews";
import { OCCASIONS, occasionLabel, type Review } from "@/lib/types";
import {
  deleteReviewAction,
  saveAboutAction,
  saveBadgesAction,
  saveFaqsAction,
  saveGalleryAction,
  saveHeroAction,
  saveLocationAction,
  saveReviewAction,
  saveStatsAction,
  toggleReviewAction,
} from "../actions";

export const metadata: Metadata = { title: "Content" };

const SECTIONS = [
  ["reviews", "Reviews"],
  ["stats", "Stats"],
  ["badges", "Trust badges"],
  ["about", "About"],
  ["faqs", "FAQs"],
  ["gallery", "Gallery"],
  ["location", "Location"],
  ["hero", "Hero image"],
] as const;

function Section({ id, title, description, children }: { id: string; title: string; description?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 rounded-lg border bg-card p-4 md:p-5">
      <h2 className="font-sans text-xl font-semibold">{title}</h2>
      {description ? <p className="mt-1 mb-4 text-sm text-muted-foreground">{description}</p> : <div className="mb-4" />}
      {children}
    </section>
  );
}

const OCCASION_OPTIONS = [{ value: "", label: "Not specified" }, ...OCCASIONS.map((o) => ({ value: o.slug as string, label: o.singular as string }))];
const RATING_OPTIONS = [5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n} ${n === 1 ? "star" : "stars"}` }));

function ReviewFields({ review }: { review?: Review }) {
  const k = review ? `-${review.id}` : "-new";
  return (
    <>
      <TextField id={`guest_name${k}`} name="guest_name" label="Guest name" defaultValue={review?.guest_name} />
      <SelectField id={`occasion${k}`} name="occasion" label="Occasion" defaultValue={review?.occasion ?? ""} options={OCCASION_OPTIONS} />
      <TextareaField id={`text${k}`} name="text" label="What they said" defaultValue={review?.text} className="sm:col-span-2" />
      <SelectField id={`rating${k}`} name="rating" label="Rating" defaultValue={review?.rating ?? 5} options={RATING_OPTIONS} />
      <div>
        <CheckboxField id={`published${k}`} name="published" label="Published" defaultChecked={review ? review.published : true} />
        <CheckboxField
          id={`is_placeholder${k}`}
          name="is_placeholder"
          label="Placeholder (not a real review)"
          defaultChecked={review ? review.is_placeholder : false}
        />
      </div>
    </>
  );
}

export default async function ContentPage() {
  const reviews = await listReviews();
  const stats = await getContent("stats");
  const badges = await getContent("badges");
  const about = await getContent("about");
  const faqs = await getContent("faqs");
  const gallery = await getContent("gallery");
  const location = await getContent("location");
  const hero = await getContent("hero_image");

  return (
    <>
      <PageHeader title="Content" description="The words, reviews and photos on the public website." />
      <Notice className="mb-5">
        <strong>Placeholders never appear on the live site.</strong> Reviews and stats marked “Placeholder” are hidden from the production
        website; if none are real yet, that section simply does not show. Replace them with real ones and untick “Placeholder”. Never
        publish an invented review or number.
      </Notice>

      <nav aria-label="Content sections" className="mb-5 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="flex min-h-11 items-center text-accent underline underline-offset-4">
            {label}
          </a>
        ))}
      </nav>

      <div className="space-y-6">
        <Section id="reviews" title="Reviews" description="Only published, non-placeholder reviews show on the live site.">
          {reviews.length === 0 ? (
            <EmptyState title="No reviews yet." className="mb-4">
              <span>Add a real guest&apos;s words below, with their permission.</span>
            </EmptyState>
          ) : (
            <ul className="mb-5 space-y-3">
              {reviews.map((r) => (
                <li key={r.id} className="rounded-md border p-3" data-review={r.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">
                      {r.guest_name}
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        · {r.occasion ? occasionLabel(r.occasion) : "No occasion"} · {r.rating}/5
                      </span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {r.is_placeholder ? <PlaceholderBadge /> : null}
                      <Badge variant={r.published ? "confirmed" : "completed"}>{r.published ? "Published" : "Hidden"}</Badge>
                    </div>
                  </div>
                  <p className="mt-1 text-sm">{r.text}</p>
                  <div className="mt-2 flex flex-wrap items-start gap-2">
                    <form action={toggleReviewAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <Button type="submit" variant="outline" size="sm" aria-pressed={r.published}>
                        {r.published ? "Unpublish" : "Publish"}
                      </Button>
                    </form>
                    <form action={deleteReviewAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <Button type="submit" variant="ghost" size="sm" aria-label={`Delete review by ${r.guest_name}`}>
                        Delete
                      </Button>
                    </form>
                    <details className="basis-full">
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm text-accent underline underline-offset-4">Edit this review</summary>
                      <ActionForm action={saveReviewAction} hidden={{ id: r.id }} className="mt-2 grid gap-3 sm:grid-cols-2">
                        <ReviewFields review={r} />
                        <div className="space-y-2 sm:col-span-2">
                          <FormMessage />
                          <SubmitButton variant="outline">Save review</SubmitButton>
                        </div>
                      </ActionForm>
                    </details>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <h3 className="mb-2 font-sans text-base font-semibold">Add a review</h3>
          <ActionForm action={saveReviewAction} className="grid gap-3 sm:grid-cols-2">
            <ReviewFields />
            <div className="space-y-2 sm:col-span-2">
              <FormMessage />
              <SubmitButton variant="outline">Add review</SubmitButton>
            </div>
          </ActionForm>
        </Section>

        <Section id="stats" title="Stats" description="Short numbers for the proof band, e.g. “120+ events hosted”. Only use numbers you can back up.">
          <ActionForm action={saveStatsAction} className="space-y-3">
            {stats.length === 0 ? <p className="text-sm text-muted-foreground">No stats yet. Add the first one below.</p> : null}
            {[...stats, null].map((s, i) => (
              <div key={i} className="grid items-center gap-2 border-b pb-3 sm:grid-cols-[8rem_1fr_auto_auto]">
                <RowInput name="value" index={i} label={`Stat ${i + 1} number`} defaultValue={s?.value} placeholder={s ? undefined : "New: number"} />
                <RowInput name="label" index={i} label={`Stat ${i + 1} label`} defaultValue={s?.label} placeholder={s ? undefined : "New: label"} />
                <RowCheckbox name="placeholder" index={i} label="Placeholder" defaultChecked={s?.is_placeholder} />
                {s ? <RowCheckbox name="remove" index={i} label="Remove" /> : <span />}
              </div>
            ))}
            <FormMessage />
            <SubmitButton variant="outline">Save stats</SubmitButton>
          </ActionForm>
        </Section>

        <Section id="badges" title="Trust badges" description="Short reassurances shown near the reviews. Only claim what is true every time.">
          <ActionForm action={saveBadgesAction} className="space-y-3">
            <TextareaField id="badges-text" name="badges" label="Badges" hint="One per line, up to 8." defaultValue={badges.join("\n")} rows={4} />
            <FormMessage />
            <SubmitButton variant="outline">Save badges</SubmitButton>
          </ActionForm>
        </Section>

        <Section
          id="about"
          title="About"
          description={
            about.is_placeholder ? (
              <>
                <PlaceholderBadge /> This copy still contains placeholder lines. Rewrite it, then untick the box.
              </>
            ) : (
              "The place, the host and what is included."
            )
          }
        >
          <ActionForm action={saveAboutAction} className="space-y-3">
            <TextField name="heading" label="Heading" defaultValue={about.heading} />
            <TextareaField name="body" label="About the place" defaultValue={about.body} rows={6} hint="Leave a blank line between paragraphs." />
            <TextareaField name="host" label="About the host" defaultValue={about.host} rows={3} />
            <TextareaField name="included" label="What every booking includes" hint="One per line." defaultValue={about.included.join("\n")} rows={4} />
            <CheckboxField name="is_placeholder" label="Still contains placeholder text" defaultChecked={about.is_placeholder} />
            <FormMessage />
            <SubmitButton variant="outline">Save about section</SubmitButton>
          </ActionForm>
        </Section>

        <Section id="faqs" title="FAQs" description="Answer the questions that stop people from booking. To add one, fill in the last blank row.">
          <ActionForm action={saveFaqsAction} className="space-y-3">
            {faqs.length === 0 ? <p className="text-sm text-muted-foreground">No FAQs yet. Add the first one below.</p> : null}
            {[...faqs, null].map((f, i) => (
              <div key={i} className="space-y-2 border-b pb-3">
                <RowInput name="q" index={i} label={`Question ${i + 1}`} defaultValue={f?.q} placeholder={f ? undefined : "New question"} />
                <RowInput name="a" index={i} label={`Answer ${i + 1}`} defaultValue={f?.a} multiline placeholder={f ? undefined : "Answer"} />
                {f ? <RowCheckbox name="remove" index={i} label="Remove this question" /> : null}
              </div>
            ))}
            <FormMessage />
            <SubmitButton variant="outline">Save FAQs</SubmitButton>
          </ActionForm>
        </Section>

        <Section
          id="gallery"
          title="Gallery"
          description="Paths under /images or full URLs. Put the files in public/images (see its README for the shot list). Every image needs a description for screen readers."
        >
          <ActionForm action={saveGalleryAction} className="space-y-3">
            {gallery.length === 0 ? <p className="text-sm text-muted-foreground">No gallery images yet. Add the first one below.</p> : null}
            {[...gallery, null].map((g, i) => (
              <div key={i} className="grid items-center gap-2 border-b pb-3 sm:grid-cols-[1fr_1fr_auto_auto]">
                <RowInput name="src" index={i} label={`Image ${i + 1} path or URL`} defaultValue={g?.src} placeholder={g ? undefined : "New: /images/photo.jpg"} />
                <RowInput name="alt" index={i} label={`Image ${i + 1} description`} defaultValue={g?.alt} placeholder={g ? undefined : "What the photo shows"} />
                <RowCheckbox name="placeholder" index={i} label="Placeholder" defaultChecked={g?.is_placeholder} />
                {g ? <RowCheckbox name="remove" index={i} label="Remove" /> : <span />}
              </div>
            ))}
            <FormMessage />
            <SubmitButton variant="outline">Save gallery</SubmitButton>
          </ActionForm>
        </Section>

        <Section id="location" title="Location notes" description="Shown next to the map on the home and contact pages.">
          <ActionForm action={saveLocationAction} className="space-y-3">
            <TextareaField name="directions" label="How to get there" defaultValue={location.directions} rows={4} />
            <TextareaField name="parking" label="Parking note" defaultValue={location.parking} rows={2} />
            <TextField name="map_query" label="Map search text" hint="What the embedded map searches for, usually the full address." defaultValue={location.map_query} />
            <FormMessage />
            <SubmitButton variant="outline">Save location notes</SubmitButton>
          </ActionForm>
        </Section>

        <Section
          id="hero"
          title="Hero image"
          description={
            hero.includes("-placeholder.") ? (
              <>
                <PlaceholderBadge /> The home page still shows the placeholder image. Supply one wide photo of the villa.
              </>
            ) : (
              "The large photo at the top of the home page."
            )
          }
        >
          <ActionForm action={saveHeroAction} className="space-y-3">
            <TextField name="hero_image" label="Image path or URL" defaultValue={hero} />
            <FormMessage />
            <SubmitButton variant="outline">Save hero image</SubmitButton>
          </ActionForm>
        </Section>
      </div>
    </>
  );
}
