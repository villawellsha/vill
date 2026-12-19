import Link from "next/link";

const LINKS = [
  { href: "/admin/finance", label: "What is owed" },
  { href: "/admin/finance/proofs", label: "Proofs to review" },
  { href: "/admin/finance/payments", label: "Payments and receipts" },
  { href: "/admin/finance/refunds", label: "Refunds" },
  { href: "/admin/finance/deposits", label: "Deposits" },
  { href: "/admin/finance/expenses", label: "Expenses" },
  { href: "/admin/finance/orders", label: "Online orders" },
  { href: "/admin/finance/webhooks", label: "Webhook events" },
  { href: "/admin/finance/ledger", label: "Ledger" },
];

/** Links between the finance screens. Wraps instead of scrolling sideways. */
export function FinanceNav() {
  return (
    <nav aria-label="Finance" className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
      {LINKS.map((link) => (
        <Link key={link.href} href={link.href} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
