// Reading and writing CSV files that Excel can open and save.

export type CsvRecord = { cells: string[]; line: number };

/**
 * Parses CSV text. Copes with a byte-order mark, Windows or Unix line endings,
 * quoted fields (with "" for a quote and line breaks inside quotes) and blank
 * lines. `line` is the 1-based line where each record starts.
 */
export function parseCsv(text: string): CsvRecord[] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;

  const endRecord = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== "")) records.push({ cells: cells.map((c) => c.trim()), line: recordLine });
    cells = [];
    cell = "";
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (ch === ",") {
      cells.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || cells.length > 0) endRecord();
  return records;
}

export type CsvCell = string | number | { excelText: string };

/** Stops Excel from running a text cell as a formula. */
export function neutralise(text: string): string {
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

function quote(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function encodeCell(cell: CsvCell): string {
  if (typeof cell === "number") return String(cell);
  if (typeof cell === "object") {
    // Digits that must stay text (leading zeros): written as ="0012", which
    // Excel shows as 0012. Anything else is treated as ordinary text.
    return /^\d+$/.test(cell.excelText) ? quote(`="${cell.excelText}"`) : quote(neutralise(cell.excelText));
  }
  return quote(neutralise(cell));
}

/** UTF-8 with a byte-order mark and Windows line endings, for Excel. */
export function toCsv(rows: CsvCell[][]): string {
  return "﻿" + rows.map((row) => row.map(encodeCell).join(",")).join("\r\n") + "\r\n";
}
