"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import type { PickerItem } from "@/lib/items";
import { withUnit } from "@/lib/qty";
import { cn } from "@/lib/utils";

export type PickerHandle = { focus: () => void };

/**
 * Type-to-search by SKU or name. On a phone the list is one tap per item; on a
 * keyboard, arrows move and Enter picks. `alwaysOpen` keeps the list visible
 * so the first tap on the page can already be an item.
 */
export const ItemPicker = React.forwardRef<PickerHandle, {
  items: PickerItem[];
  onPick: (item: PickerItem) => void;
  alwaysOpen?: boolean;
  label: string;
  emptyText: React.ReactNode;
}>(function ItemPicker({ items, onPick, alwaysOpen = false, label, emptyText }, ref) {
  const [query, setQuery] = React.useState("");
  const [focused, setFocused] = React.useState(false);
  const [highlight, setHighlight] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const id = React.useId();
  React.useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }));

  const q = query.trim().toLowerCase();
  const matches = q ? items.filter((i) => i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q)) : items;
  const open = alwaysOpen || focused || q !== "";
  const current = Math.min(highlight, Math.max(0, matches.length - 1));

  const pick = (item: PickerItem) => {
    setQuery("");
    setHighlight(0);
    onPick(item);
  };

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <Input
        ref={inputRef}
        id={id}
        type="search"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        autoComplete="off"
        enterKeyHint="search"
        placeholder="Type a name or SKU"
        className="h-12 text-base"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setHighlight(0);
        }}
        onFocus={() => setFocused(true)}
        // Delay so a tap on a row lands before the list closes.
        onBlur={() => window.setTimeout(() => setFocused(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setHighlight(Math.min(current + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHighlight(Math.max(current - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (matches[current]) pick(matches[current]);
          } else if (e.key === "Escape") {
            setQuery("");
          }
        }}
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label="Matching items" className="mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-card">
          {matches.length === 0 ? (
            <li className="px-3 py-3 text-sm text-muted-foreground">{items.length === 0 ? emptyText : `No item matches “${query.trim()}”. Check the spelling or try the SKU.`}</li>
          ) : (
            matches.map((item, index) => (
              <li key={item.id} role="option" aria-selected={index === current}>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(item)}
                  className={cn(
                    "flex min-h-12 w-full items-center justify-between gap-3 border-b border-border px-3 py-2 text-left last:border-b-0",
                    index === current && (focused || q !== "") ? "bg-accent" : "hover:bg-muted",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{item.name}</span>
                    <span className="block text-xs text-muted-foreground">{item.sku}</span>
                  </span>
                  <span className="shrink-0 text-right text-sm tabular text-muted-foreground">{withUnit(item.qty, item.unit)}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
});
