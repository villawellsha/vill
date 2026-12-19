import { Button, inputClass } from "@/components/ui";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/listings/search";
import type { ListingAreaRow } from "@/lib/supabase/database.types";

type Values = { area: string; type: string; min: string; max: string; move_in: string };

const EMPTY: Values = { area: "", type: "", min: "", max: "", move_in: "" };

/** A plain GET form: it works without JavaScript, and a search can be bookmarked or shared. */
export function SearchForm({ areas, values = EMPTY }: { areas: ListingAreaRow[]; values?: Values }) {
  const label = "mb-1 block text-sm font-medium";
  return (
    <form action="/search" method="get" role="search" aria-label="Find a place" className="rounded-lg border border-line bg-paper p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label htmlFor="search-area" className={label}>
            Area
          </label>
          <select id="search-area" name="area" defaultValue={areas.some((area) => area.area_slug === values.area) ? values.area : ""} className={inputClass}>
            <option value="">All areas</option>
            {areas.map((area) => (
              <option key={area.area_slug} value={area.area_slug}>
                {area.area}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="search-type" className={label}>
            Type
          </label>
          <select id="search-type" name="type" defaultValue={(CATEGORIES as readonly string[]).includes(values.type) ? values.type : ""} className={inputClass}>
            <option value="">All types</option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {CATEGORY_LABELS[category]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="search-min" className={label}>
            Lowest rent a month
          </label>
          <input id="search-min" name="min" inputMode="decimal" defaultValue={values.min} placeholder="Pesos" className={inputClass} />
        </div>
        <div>
          <label htmlFor="search-max" className={label}>
            Highest rent a month
          </label>
          <input id="search-max" name="max" inputMode="decimal" defaultValue={values.max} placeholder="Pesos" className={inputClass} />
        </div>
        <div>
          <label htmlFor="search-move-in" className={label}>
            Move-in date
          </label>
          <input id="search-move-in" name="move_in" type="date" defaultValue={values.move_in} className={inputClass} />
        </div>
      </div>
      <div className="mt-3">
        <Button type="submit">Search</Button>
      </div>
    </form>
  );
}
