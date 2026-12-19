import { PAYMENT_METHOD_LABELS, formatReceiptNumber } from "@/lib/billing/constants";
import { formatManilaDateTime } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import type { ReceiptRow } from "@/lib/supabase/database.types";

/**
 * A receipt, printed from the row as it was issued (rule 38): the lines and
 * the business details are the snapshot taken then, never today's values.
 */
export function ReceiptView({ receipt }: { receipt: Pick<ReceiptRow, "number" | "issued_at" | "issued_to" | "amount_centavos" | "method" | "lines" | "business"> }) {
  const business = receipt.business ?? {};
  const lines = Array.isArray(receipt.lines) ? receipt.lines : [];
  return (
    <article className="rounded-lg border border-line bg-paper p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b border-line pb-3">
        <div className="min-w-0">
          <p className="text-lg font-semibold">{business.business_name || "Receipt"}</p>
          {business.business_address ? <p className="whitespace-pre-line text-sm text-muted">{business.business_address}</p> : null}
          {business.business_contact ? <p className="text-sm text-muted">{business.business_contact}</p> : null}
          {business.business_email ? <p className="break-all text-sm text-muted">{business.business_email}</p> : null}
          {business.business_tax_details ? <p className="text-sm text-muted">{business.business_tax_details}</p> : null}
        </div>
        <div className="text-sm">
          <p className="font-medium">Receipt {formatReceiptNumber(receipt.number)}</p>
          <p className="text-muted">{formatManilaDateTime(receipt.issued_at)} (Manila time)</p>
        </div>
      </header>
      <p className="mt-3 text-sm">
        Received from <span className="font-medium">{receipt.issued_to || "the tenant"}</span> · {PAYMENT_METHOD_LABELS[receipt.method]}
      </p>
      <dl className="mt-3 divide-y divide-line text-sm">
        {lines.map((line, index) => (
          <div key={index} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="min-w-0">{line.description}</dt>
            <dd className="shrink-0 tabular-nums">{formatPesos(line.amount_centavos)}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 py-2 font-medium">
          <dt>Total received</dt>
          <dd className="shrink-0 tabular-nums">{formatPesos(receipt.amount_centavos)}</dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-muted">This receipt is a record of payment. It is not a tax invoice.</p>
    </article>
  );
}
