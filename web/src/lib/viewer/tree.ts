// JSON, YAML and TOML as a tree for the viewer (spec "Datei-Viewer" E3). Pure: parsing into one value, the children of a node with a cap
// (a huge array shows its first entries and "N more"), the address of a node (`$.a[3].b`, copied by a click) and which nodes stand open
// at first. YAML and TOML parsers come from the caller (they are loaded only when such a file opens); JSON needs none.

export type TreeFormat = "json" | "yaml" | "toml";
export type Parsers = { yaml?: (text: string) => unknown; toml?: (text: string) => unknown };

export function treeFormat(path: string): TreeFormat {
  if (/\.(ya?ml)$/i.test(path)) return "yaml";
  if (/\.toml$/i.test(path)) return "toml";
  return "json";
}

/** Strips comments and trailing commas (JSONC, as tsconfig and VS Code settings are written) outside strings. */
export function stripJsonComments(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "/" && text[i + 1] === "/") { while (i < n && text[i] !== "\n") i++; continue; }
    if (c === ",") {
      // A trailing comma (before "}" or "]", past blanks and comments) goes — decided here, outside strings.
      let j = i + 1;
      for (;;) {
        while (j < n && /\s/.test(text[j])) j++;
        if (text[j] === "/" && text[j + 1] === "/") { while (j < n && text[j] !== "\n") j++; continue; }
        if (text[j] === "/" && text[j + 1] === "*") { const e = text.indexOf("*/", j + 2); j = e < 0 ? n : e + 2; continue; }
        break;
      }
      if (text[j] === "}" || text[j] === "]") { i++; continue; }
    }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
    out += c;
    i++;
  }
  return out;
}

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };

export function parseStructured(text: string, format: TreeFormat, parsers: Parsers = {}): Parsed {
  try {
    if (format === "json") {
      try { return { ok: true, value: JSON.parse(text) }; }
      catch { return { ok: true, value: JSON.parse(stripJsonComments(text)) }; }
    }
    const p = format === "yaml" ? parsers.yaml : parsers.toml;
    if (!p) return { ok: false, error: `no ${format} parser` };
    return { ok: true, value: p(text) };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message ?? e).split("\n")[0] };
  }
}

export type NodeType = "object" | "array" | "string" | "number" | "boolean" | "null" | "date" | "other";

export function nodeType(v: unknown): NodeType {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return "array";
  if (v instanceof Date) return "date";
  switch (typeof v) {
    case "object": return "object";
    case "string": return "string";
    case "number": case "bigint": return "number";
    case "boolean": return "boolean";
    default: return "other";
  }
}

export const isBranch = (v: unknown) => { const t = nodeType(v); return t === "object" || t === "array"; };

export function childCount(v: unknown): number {
  if (Array.isArray(v)) return v.length;
  if (nodeType(v) === "object") return Object.keys(v as object).length;
  return 0;
}

/** The first `limit` children as [key, value]; an array's keys are numbers. */
export function childrenOf(v: unknown, limit: number): Array<[string | number, unknown]> {
  if (Array.isArray(v)) return v.slice(0, limit).map((x, i) => [i, x]);
  if (nodeType(v) === "object") return Object.entries(v as object).slice(0, limit);
  return [];
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** The address of a child below a parent address: `$.name`, `$["a b"]`, `$[3]`. */
export function childPath(parent: string, key: string | number): string {
  if (typeof key === "number") return `${parent}[${key}]`;
  return IDENT.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;
}

/** A leaf as text (strings quoted, as in JSON). */
export function leafText(v: unknown): string {
  const t = nodeType(v);
  if (t === "string") return JSON.stringify(v);
  if (t === "date") return (v as Date).toISOString();
  if (t === "null") return "null";
  return String(v);
}

/** Branches for "Expand all": every branch while the rows drawn stay within `budget` (each open branch draws up to `page` children). */
export function expandable(root: unknown, budget = 3000, page = 200): Set<string> {
  const open = new Set<string>();
  let drawn = 0;
  const queue: Array<[unknown, string]> = [[root, "$"]];
  while (queue.length) {
    const [v, at] = queue.shift() as [unknown, string];
    if (!isBranch(v)) continue;
    const n = Math.min(childCount(v), page);
    if (drawn + n > budget) break;
    open.add(at);
    drawn += n;
    for (const [k, c] of childrenOf(v, page)) queue.push([c, childPath(at, k)]);
  }
  return open;
}

/** Addresses open at first: the root and its branches down to `depth`, but no more than `budget` nodes drawn. */
export function initiallyOpen(root: unknown, depth = 2, budget = 400): Set<string> {
  const open = new Set<string>();
  let drawn = 0;
  const walk = (v: unknown, at: string, d: number) => {
    if (!isBranch(v) || d > depth) return;
    const n = childCount(v);
    if (drawn + n > budget && at !== "$") return;
    open.add(at);
    drawn += n;
    for (const [k, c] of childrenOf(v, 200)) walk(c, childPath(at, k), d + 1);
  };
  walk(root, "$", 1);
  return open;
}
