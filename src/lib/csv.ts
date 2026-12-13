// Reading and writing spreadsheet (CSV) files.

/** Splits CSV text into rows of cells. Handles quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ""));
}

export type Table = { headers: string[]; rows: { line: number; get: (...names: string[]) => string }[] };

/** Reads CSV with a header row. Column names are matched loosely ("Invoice #" = "invoice"). */
export function readTable(text: string): Table {
  const all = parseCsv(text);
  if (all.length === 0) return { headers: [], rows: [] };
  const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");
  const headers = all[0].map(norm);
  return {
    headers,
    rows: all.slice(1).map((cells, i) => ({
      line: i + 2,
      get: (...names: string[]) => {
        for (const n of names) {
          const at = headers.indexOf(norm(n));
          if (at >= 0 && cells[at]) return cells[at];
        }
        return "";
      },
    })),
  };
}

/** "$1,234.50" → 1234.5. Returns null when it isn't a number. */
export function parseMoney(s: string): number | null {
  const v = s.replace(/[$,\s]/g, "");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 100_000_000 ? n : null;
}

export function parseNumber(s: string): number | null {
  const v = s.replace(/[,\s]/g, "");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 1e12 ? n : null;
}

/** Accepts 2026-03-14, 3/14/2026 and 3/14/26. Returns YYYY-MM-DD or null. */
export function parseDate(s: string): string | null {
  let y: number, m: number, d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (hit) [y, m, d] = [+hit[1], +hit[2], +hit[3]];
  else {
    hit = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
    if (!hit) return null;
    [m, d, y] = [+hit[1], +hit[2], +hit[3]];
    if (y < 100) y += 2000;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1990 || y > 2100) return null;
  return dt.toISOString().slice(0, 10);
}

function cell(v: string | number | null | undefined): string {
  let s = v === null || v === undefined ? "" : String(v);
  // stop a spreadsheet from running text that starts like a formula
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export async function uploadedText(f: FormDataEntryValue | null, maxBytes = 2 * 1024 * 1024): Promise<string | null> {
  if (!(f instanceof File) || f.size === 0) return null;
  if (f.size > maxBytes) throw new Error("That file is too large. Keep spreadsheets under 2 MB.");
  return await f.text();
}
