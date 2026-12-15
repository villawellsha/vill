export type Unit = "peso" | "percent" | "count";
export type Direction = "up" | "down";
export type Category = "revenue" | "cost" | "pipeline" | "ops";
export type Kind = "entered" | "derived";
export type Aggregation = "sum" | "average";
export type Placement = "scorecard" | "ops" | "none";

export const UNITS: readonly Unit[] = ["peso", "percent", "count"];
export const DIRECTIONS: readonly Direction[] = ["up", "down"];
export const CATEGORIES: readonly Category[] = ["revenue", "cost", "pipeline", "ops"];
export const AGGREGATIONS: readonly Aggregation[] = ["sum", "average"];
export const PLACEMENTS: readonly Placement[] = ["scorecard", "ops", "none"];

export const CATEGORY_LABEL: Record<Category, string> = { revenue: "Revenue", cost: "Costs", pipeline: "Pipeline", ops: "Operations" };

export type Metric = {
  id: number;
  key: string;
  name: string;
  help: string | null;
  unit: Unit;
  /** up = higher is better */
  direction: Direction;
  category: Category;
  kind: Kind;
  aggregation: Aggregation;
  placement: Placement;
  target: number | null;
  alarm_weeks: number | null;
  sort: number;
  active: boolean;
  /** feeds a derived metric, so it cannot be archived */
  system: boolean;
  /** SPEC-07: the suite app this metric is pulled from; null or absent = typed by hand. */
  source_app?: string | null;
};

/** A value is a number or missing (null). Missing is never turned into zero. */
export type Value = number | null;

/** Everything the calculation layer needs, read from the database once per request. */
export type Dataset = {
  metrics: Metric[];
  /** metric key -> week -> entered value */
  values: Map<string, Map<string, number>>;
  /** metric key -> week -> target for that week */
  overrides: Map<string, Map<string, number>>;
  /** week -> owner's note */
  notes: Map<string, string>;
  /** SPEC-07: week -> source app -> why the last automatic pull failed, in plain words. */
  pullFailures?: Map<string, Map<string, string>>;
};
