"use client";

import * as React from "react";
import { CloseIcon, SearchIcon } from "@/components/icons";

/** Phones: a search button that opens a full-width search row under the header. */
export function HeaderSearch() {
  const [open, setOpen] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="mobile-search"
        aria-label={open ? "Close search" : "Search products"}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-muted"
      >
        {open ? <CloseIcon /> : <SearchIcon />}
      </button>
      {open && (
        <form id="mobile-search" action="/shop" role="search" className="absolute inset-x-0 top-full border-b border-border bg-background px-4 py-3" onSubmit={() => setOpen(false)}>
          <label htmlFor="mobile-search-input" className="sr-only">
            Search products
          </label>
          <div className="flex gap-2">
            <input
              ref={input}
              id="mobile-search-input"
              name="q"
              type="search"
              enterKeyHint="search"
              placeholder="Search honey, soap, coffee…"
              className="h-12 min-w-0 flex-1 rounded-full border border-input bg-card px-5 text-base placeholder:text-muted-foreground"
            />
            <button type="submit" className="h-12 rounded-full bg-secondary px-5 text-sm font-semibold text-secondary-foreground">
              Search
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
