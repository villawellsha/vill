import { Card, PageHeading } from "@/components/ui";

export default function HomePage() {
  return (
    <>
      <PageHeading
        title="Places to rent"
        lead="Houses and apartments, commercial spaces, and beds in shared units."
      />
      <Card>
        <h2 className="font-medium">Listings are not open yet</h2>
        <p className="mt-1 text-sm text-muted">
          The site is being set up. Available places will be listed here, with search by area, type, price and
          move-in date.
        </p>
      </Card>
    </>
  );
}
