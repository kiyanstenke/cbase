// CSV and TSV for the viewer's table (spec "Datei-Viewer" E3). Pure: parsing (RFC 4180 quoting — a quoted field may hold the delimiter,
// a line break and "" for a quote), finding the delimiter, sorting (numbers as numbers, then text in the reader's order, empty cells
// last in either direction) and filtering. The drawing is components/viewer/TableView.tsx.

export type Table = { header: string[]; rows: string[][]; delimiter: string; ragged: boolean };

const CANDIDATES = [",", ";", "\t", "|"];

/** The delimiter: from the extension (.tsv is tab), else the candidate that splits the first lines most evenly. */
export function sniffDelimiter(text: string, path = ""): string {
  if (/\.(tsv|tab)$/i.test(path)) return "\t";
  const lines = text.split(/\r?\n/, 20).filter((l) => l.trim());
  let best = ",", score = 0;
  for (const d of CANDIDATES) {
    const counts = lines.map((l) => splitLine(l, d).length);
    if (!counts.length || counts[0] < 2) continue;
    const same = counts.filter((c) => c === counts[0]).length;
    const s = same * 100 + counts[0];
    if (s > score) { score = s; best = d; }
  }
  return best;
}

/** One line without line breaks inside quotes (only for sniffing). */
function splitLine(line: string, d: string): string[] {
  return parseRows(line, d, 1)[0] ?? [];
}

/** All rows; at most `limit` rows (the rest is not parsed). */
export function parseRows(text: string, d: string, limit = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const n = text.length;
  if (text.charCodeAt(0) === 0xfeff) i = 1; // BOM
  while (i < n) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field.trim() === "") { field = ""; quoted = true; i++; continue; }
    if (c === d) { row.push(field); field = ""; i++; continue; }
    if (c === "\r" || c === "\n") {
      row.push(field); field = "";
      rows.push(row); row = [];
      if (rows.length >= limit) return rows;
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

/** The table: the first row is the header; rows are padded or cut to its width (`ragged` says that happened). */
export function parseTable(text: string, path = ""): Table {
  const delimiter = sniffDelimiter(text, path);
  const all = parseRows(text, delimiter).filter((r) => !(r.length === 1 && r[0] === ""));
  const header = all[0] ?? [];
  let ragged = false;
  const width = Math.max(header.length, 1);
  const rows = all.slice(1).map((r) => {
    if (r.length === width) return r;
    ragged = true;
    return r.length > width ? r.slice(0, width) : [...r, ...Array(width - r.length).fill("")];
  });
  return { header: header.length ? header : [""], rows, delimiter, ragged };
}

const NUMBER = /^[+-]?(?:\d{1,3}(?:[,.' ]\d{3})+|\d+)(?:[.,]\d+)?(?:e[+-]?\d+)?%?$/i;

/** A cell as a number, or null. "1,234.5", "1.234,5", "12 %" and "-3e2" count. `decimalComma` (the column's convention, see
 *  `decimalCommaIn`) settles a cell that reads both ways: "12.000" is twelve thousand in a column of "99,5". */
export function numeric(cell: string, decimalComma?: boolean): number | null {
  const s = cell.trim().replace(/\s?%$/, "%");
  if (!s || !NUMBER.test(s)) return null;
  let v = s.replace(/%$/, "").replace(/['\s]/g, "");
  const lastComma = v.lastIndexOf(","), lastDot = v.lastIndexOf(".");
  // Undefined convention and a cell like "1,234" or "12.000": a thousands separator (an integer), never a decimal of three places.
  const comma = decimalComma ?? (AMBIGUOUS.test(s) ? lastDot >= 0 && lastComma < 0 : lastComma > lastDot);
  if (comma) v = v.replace(/\./g, "").replace(",", "."); // 1.234,5
  else v = v.replace(/,/g, ""); // 1,234.5
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

const COMMA_DECIMAL = /^[+-]?\d{1,3}(?:\.\d{3})*,\d+\s?%?$|^[+-]?\d+,\d+\s?%?$/;
const DOT_DECIMAL = /^[+-]?\d{1,3}(?:,\d{3})*\.\d+\s?%?$|^[+-]?\d+\.\d+\s?%?$/;
const AMBIGUOUS = /^[+-]?\d{1,3}(?:[.,]\d{3})+$/; // "12.000", "1,234": thousands either way, or a decimal

/** Whether a column writes the decimal with a comma: it has cells that can only be read so ("99,5") and none that can only be read
 *  with a dot ("3.25"); a cell like "12.000" decides nothing. Undefined: the column does not say. */
export function decimalCommaIn(cells: string[]): boolean | undefined {
  let comma = 0, dot = 0;
  for (const raw of cells.slice(0, 2000)) {
    const c = raw.trim();
    if (!c || AMBIGUOUS.test(c)) continue;
    if (COMMA_DECIMAL.test(c)) comma++;
    else if (DOT_DECIMAL.test(c)) dot++;
  }
  if (comma && !dot) return true;
  if (dot && !comma) return false;
  return undefined;
}

/** Row order (indexes into `rows`) sorted by one column; stable. */
export function sortOrder(rows: string[][], column: number, direction: "asc" | "desc", collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })): number[] {
  const sign = direction === "asc" ? 1 : -1;
  const decimalComma = decimalCommaIn(rows.map((r) => r[column] ?? ""));
  const keys = rows.map((r) => { const c = r[column] ?? ""; return { c, n: numeric(c, decimalComma), empty: c.trim() === "" }; });
  const order = rows.map((_, i) => i);
  order.sort((a, b) => {
    const x = keys[a], y = keys[b];
    if (x.empty !== y.empty) return x.empty ? 1 : -1; // empty last, both directions
    let d: number;
    if (x.n !== null && y.n !== null) d = x.n - y.n;
    else if (x.n !== null) d = -1; // numbers before text
    else if (y.n !== null) d = 1;
    else d = collator.compare(x.c, y.c);
    return d === 0 ? a - b : d * sign;
  });
  return order;
}

/** Rows (indexes, in the given order) that contain the query in any cell, case and accents folded. */
export function filterOrder(rows: string[][], order: number[], query: string, folded?: string[]): number[] {
  const q = fold(query.trim());
  if (!q) return order;
  if (folded) return order.filter((i) => folded[i].includes(q));
  return order.filter((i) => rows[i].some((c) => fold(c).includes(q)));
}

/** Every row's cells folded once and joined (the filter's index: a 20 MiB table is not normalized again on every key). */
export function foldRows(rows: string[][]): string[] {
  return rows.map((r) => fold(r.join("\u0000")));
}

export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
