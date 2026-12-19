import Link from "next/link";
import { PageHeading } from "@/components/ui";

export default function NotFound() {
  return (
    <>
      <PageHeading title="Page not found" lead="The address may be mistyped, or the page may have moved." />
      <Link href="/" className="text-brand underline underline-offset-2">
        Go to the home page
      </Link>
    </>
  );
}
