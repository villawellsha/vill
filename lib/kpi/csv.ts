/**
 * CSV for the reports (SPEC §6.3). Pure, so it is tested without a database.
 * Money is written as plain pesos ("1234.50") so a spreadsheet can add it up.
 */
export type CsvKind = "text" | "date" | "money" | "number";
export type CsvColumn = { key: string; label: string; kind: CsvKind };
export type CsvRow = Record<string, string | number | null | undefined>;

/** 123450 → "1234.50". Integer maths only. */
export function centavosToPlain(centavos: number): string {
  const value = BigInt(Math.trunc(centavos));
  const absolute = value < BigInt(0) ? -value : value;
  return `${value < BigInt(0) ? "-" : ""}${absolute / BigInt(100)}.${(absolute % BigInt(100)).toString().padStart(2, "0")}`;
}

/**
 * One cell of text. A cell that a spreadsheet would run as a formula (it
 * starts with = + - @, a tab or a return) gets a leading apostrophe, so a
 * note typed by anyone can never run in the office's spreadsheet.
 */
export function csvText(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function cell(kind: CsvKind, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  if (kind === "money") return typeof value === "number" && Number.isFinite(value) ? centavosToPlain(value) : "";
  if (kind === "number") return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
  return csvText(String(value));
}

export function toCsv(columns: readonly CsvColumn[], rows: readonly CsvRow[]): string {
  const lines = [columns.map((column) => csvText(column.label)).join(",")];
  for (const row of rows) lines.push(columns.map((column) => cell(column.kind, row[column.key])).join(","));
  return `${lines.join("\r\n")}\r\n`;
}
