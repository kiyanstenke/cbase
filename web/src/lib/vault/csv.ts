// Logins from a file another password manager wrote, read on this device: Chrome (Edge, Brave), Firefox, Safari and the Passwords app,
// 1Password, Bitwarden — and any other table once a person has said which column is which. Columns are found by their names, never by
// their place. Nothing here talks to the server. Guard: web/test/vault-csv.test.mjs.
import { LIMITS } from "./contract.js";
import type { Secret } from "./crypto.js";
import { siteFrom, siteText } from "./sites.js";
import { totpFrom, totpLink, type Totp } from "./totp.js";

// ── The text ──
/** The bytes of a file as text. `sure`: the bytes say so themselves — strict UTF-8, or UTF-16 with its mark. Everything else is taken for the
 *  old encoding of Windows, in which every byte is some letter: a person has to look whether they are the right ones. A letter that cannot be
 *  read is never replaced: a password with "\uFFFD" in it is lost without anybody noticing. `null`: no text. */
export function fileText(bytes: Uint8Array): { text: string; sure: boolean } | null {
  const by = (name: string) => { try { return new TextDecoder(name, { fatal: true }).decode(bytes); } catch { return null; } };
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  const text = by(wide ?? "utf-8");
  if (text !== null) return text.includes("\0") ? null : { text, sure: true };
  const old = wide ? null : by("windows-1252");
  return old === null || old.includes("\0") ? null : { text: old, sure: false };
}

/** Words with letters outside of ASCII, for a person to look at: from the columns a person may see, the password and the code never. */
export function doubtful(rows: string[][], columns: Columns): string[] {
  const shown = [columns.username, columns.note, columns.url].filter((c): c is number => c !== null && c !== columns.password && c !== columns.totp);
  const words = shown.flatMap((c) => rows.flatMap((r) => (r[c] ?? "").split(/\s+/).filter((w) => /[^\x00-\x7f]/.test(w))));
  return [...new Set(words.map((w) => w.slice(0, 40)))].slice(0, 6);
}

// ── The table ──
/** The quotation marks do not fit together: `line` is the one of the text in which the cell begins. */
export class BrokenTable extends Error { constructor(readonly line: number) { super("BROKEN_TABLE"); this.name = "BrokenTable"; } }
/** RFC 4180 with what real files do: quoted line breaks, doubled quotes, any line end, a byte order mark, `;` or a tab instead of the comma.
 *  A cell whose quotation mark is never closed, or that goes on behind the closing one, comes from a program that does not double them: from
 *  there on nobody can tell where a login ends, and the ones behind it would vanish in one cell. Nothing of such a file is read. */
export function parseCsv(file: string): string[][] {
  const text = file.replace(/^\uFEFF/, "");
  const first = text.slice(0, (/[\r\n]/.exec(text.replace(/"(?:[^"]|"")*"/g, (q) => "x".repeat(q.length))) ?? { index: text.length }).index);
  const plain = first.replace(/"(?:[^"]|"")*"/g, "");
  const cut = [",", ";", "\t"].map((c) => ({ c, n: plain.split(c).length })).reduce((a, b) => (b.n > a.n ? b : a)).c;
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, started = false, closed = false, line = 1, opened = 1;
  const endRow = () => { row.push(cell); if (row.length > 1 || row[0] !== "") rows.push(row); row = []; cell = ""; started = closed = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\r" || (c === "\n" && text[i - 1] !== "\r")) line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; closed = true; }
    } else if (c === '"' && !started) { quoted = true; started = true; opened = line; }
    else if (c === cut) { row.push(cell); cell = ""; started = closed = false; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; endRow(); }
    else if (closed) throw new BrokenTable(opened);
    else { cell += c; started = true; }
  }
  if (quoted) throw new BrokenTable(opened);
  if (cell !== "" || row.length) endRow();
  return rows;
}

// ── The columns ──
export const FIELDS = ["url", "username", "password", "note", "totp"] as const;
export type Field = (typeof FIELDS)[number];
/** The place of each column, null = the file has none. */
export type Columns = Record<Field, number | null> & { kind: number | null; /** The website column is one that holds lists. */ list: boolean; /** Next to a column of user names: it fills in where that one is empty. */ email: number | null };
const NAMES: Record<Field | "kind", string[]> = {
  url: ["url", "login_uri", "website", "web site", "websites", "urls", "uri", "site", "address"],
  username: ["username", "login_username", "user name", "user", "login", "email"],
  password: ["password", "login_password"],
  note: ["note", "notes", "comment", "comments", "extra"],
  totp: ["otpauth", "login_totp", "one-time password", "one time password", "totp", "otp", "otp url", "otpurl", "otpsecret", "2fa"],
  kind: ["type"],
};
/** Columns whose cell may hold several addresses. In every other one a cell is one address, whatever stands in it. */
const LISTS = ["login_uri", "urls", "websites"];
/** Columns that say nothing a login could miss: its name in the other manager, the folder it lay in, marks, numbers and times. EVERY other
 *  column that is not taken over and holds something is named, known or not: the person is told to delete the file. */
const HARMLESS = ["name", "title", "folder", "group", "grouping", "category", "vault", "collections", "tags", "favorite", "favourite", "fav", "archived", "reprompt", "type", "guid", "uuid", "id", "httprealm", "formactionorigin",
  "timecreated", "timelastused", "timepasswordchanged", "createtime", "modifytime", "created", "modified", "last modified", "updated", "date created", "date modified"];
const plainName = (h: string) => h.trim().toLowerCase();
export const isList = (name: string): boolean => LISTS.includes(plainName(name));
/** Whether the first row names the columns: two known names and no website. Otherwise it is a login, and nobody may see it as a list of names —
 *  one known word is no proof, "login" and "admin" are user names, too. */
export function hasHeader(first: string[]): boolean {
  const names = first.map(plainName), known = Object.values(NAMES).flat();
  return new Set(names.filter((n) => known.includes(n))).size > 1 && !first.some((c) => siteFrom(c) !== null);
}
/** Something of a column a person can tell it by, without a header: only what is plainly the address of a website, in every row. Any other
 *  cell may be a password. */
export function sampleOf(rows: string[][], column: number): string {
  const cells = rows.slice(0, 50).map((r) => (r[column] ?? "").trim()).filter(Boolean);
  const site = cells.length && cells.every((c) => /^https?:\/\//i.test(c) && siteFrom(c) !== null) ? siteFrom(cells[0]) : null;
  return site ? siteText(site) : "";
}
/** The columns by the names in the first row; `complete`: website and password are among them, so nobody has to be asked. */
export function columnsOf(header: string[]): { columns: Columns; complete: boolean } {
  const names = header.map(plainName);
  const at = (f: Field | "kind") => { for (const n of NAMES[f]) { const i = names.indexOf(n); if (i >= 0) return i; } return null; };
  const columns: Columns = { url: at("url"), username: at("username"), password: at("password"), note: at("note"), totp: at("totp"), kind: at("kind"), list: false, email: null };
  columns.list = columns.url !== null && isList(header[columns.url]);
  const email = names.indexOf("email");
  if (email >= 0 && email !== columns.username) columns.email = email;
  return { columns, complete: columns.url !== null && columns.password !== null };
}

// ── The logins ──
/** Why a row cannot be taken. `app`: a login of a phone app; `kind`: a card, a note, an identity; `empty`: neither password nor code. */
export type Skip = "no-website" | "app" | "kind" | "empty" | "username" | "password" | "note";
/** What a row that is taken holds and the vault does not get: addresses that are no website or too many, a code nobody can read, and every
 *  other cell with something in it, by the name of its column (its number, from 1, where the file names none). */
export type Left = { sites: string[]; code: boolean; columns: (string | number)[] };
export type Found = { row: number; sites: string[]; username: string; secret: Secret; left: Left };
export type Parsed = { logins: Found[]; skipped: { row: number; name: string; why: Skip }[] };
const oneLine = (s: string) => !/\p{Cc}/u.test(s) && isWellFormed(s);
const isWellFormed = (s: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
/** An address nobody takes, for the list of what is left out: without a name and password in it and without its query. */
const named = (s: string): string => s.replace(/\/\/[^/@]*@/, "//").replace(/[?#].*$/s, "").slice(0, 80);
/** What a note may hold: line breaks and tabs, no other control characters. */
export const cleanNote = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\t\n]/gu, "");
/** A name as it stands in an address without its scheme: with an ending of letters, four numbers, or this machine. */
const HOST = /^([^\s/@:?#]+\.[a-z][^\s/@:.?#]*|\d{1,3}(\.\d{1,3}){3}|localhost)(:\d+)?(\/|$)/i;
/** The websites of one cell. It is ONE address: a comma belongs to it, and what stands behind a comma never becomes a website a password is
 *  bound to. Only in a column that holds lists a cell is taken apart, and only where a comma or a line break is followed by a scheme and is not
 *  itself a part of the address before it. What is not taken is named. */
function sitesOf(cell: string, list: boolean): { sites: string[]; left: string[]; app: boolean } {
  const pieces: string[] = [];
  for (const p of list ? cell.split(/[,\n]\s*(?=[a-z][a-z0-9+.-]*:\/\/)/i) : [cell]) {
    if (pieces.length && /[?#]/.test(pieces.at(-1)!)) pieces.push(`?${p}`); else pieces.push(p);
  }
  const left: string[] = [], sites = new Set<string>();
  // Bitwarden joins addresses with a comma, also one typed without `https://`: it cannot be told from the path of the one before it, so it is
  // bound to nothing, but it is named.
  if (list) for (const p of pieces) if (!p.startsWith("?")) left.push(...p.split(",").slice(1).map((x) => x.trim()).filter((x) => HOST.test(x) && !/^[^/]*\.(html?|php|aspx?|jsp)$/i.test(x) && siteFrom(x)));
  let app = false;
  for (const p of pieces) {
    const text = p.trim(), site = text.startsWith("?") ? null : siteFrom(text);
    if (site && sites.size < LIMITS.sites) sites.add(site);
    else if (text && !(site && sites.has(site))) { left.push(text.replace(/^\?/, "")); app ||= /^(android|ios|androidapp|iosapp):/i.test(text); }
  }
  return { sites: [...sites], left, app };
}
/** `header`: null = the first row is a login, too. */
export function loginsFrom(rows: string[][], columns: Columns, header: string[] | null): Parsed {
  const out: Parsed = { logins: [], skipped: [] }, taken = new Set([...FIELDS, "kind" as const].map((f) => columns[f]));
  const harmless = (at: number) => HARMLESS.includes(plainName(header?.[at] ?? ""));
  rows.forEach((cells, i) => {
    const row = i + (header ? 2 : 1), of = (f: Field | "kind" | "email") => { const at = columns[f]; return at === null ? "" : cells[at] ?? ""; };
    const url = of("url").trim(), username = of("username").trim() || of("email").trim(), password = of("password"), code = of("totp").trim(), note = cleanNote(of("note")).trim();
    const skip = (why: Skip) => { out.skipped.push({ row, name: siteFrom(url) ?? named(url), why }); };
    if (columns.kind !== null && of("kind").trim() && plainName(of("kind")) !== "login") return skip("kind");
    const { sites, left, app } = sitesOf(url, columns.list);
    if (!sites.length) return skip(app ? "app" : "no-website");
    const totp = code ? totpFrom(code) : null;
    if (!password && !totp) return skip("empty");
    if (username.length > LIMITS.username || !oneLine(username)) return skip("username");
    if (password.length > LIMITS.password || !oneLine(password)) return skip("password");
    if (note.length > LIMITS.note || !isWellFormed(note)) return skip("note");
    // The one check that nothing disappears: over the cells of the row, not over the columns somebody thought of.
    const untold = cells.flatMap((cell, at) => (!cell.trim() || taken.has(at) || harmless(at) || (at === columns.email && cell.trim() === username) ? [] : [header?.[at]?.trim().slice(0, 40) || at + 1]));
    out.logins.push({ row, sites, username, secret: { password, note, totp }, left: { sites: left.map(named), code: !!code && !totp, columns: untold } });
  });
  return out;
}

// ── Against the vault ──
/** `same`: everything of it is there already. `lacks`: the user name and the password are, at one of its websites at least, without the other
 *  ones (`sites`), the code or the note of the file (`adds`, to the login `into`). `differs`: they are, with another code or note. `other`: the
 *  user name is, with another password. `twice`: a row further up in the file is the same.
 *
 *  A row is compared with what the rows above it will have added to the vault by then: two notes for one login are one note and one that differs. */
export type Compared = Found & { state: "new" | "same" | "lacks" | "differs" | "other" | "twice"; into: string | null; adds: ("site" | "code" | "note")[]; missing: string[]; differs: ("code" | "note")[] };
type Held = { id: string; sites: string[]; username: string; secret: Secret };
const sameCode = (a: Totp | null, b: Totp | null) => JSON.stringify(a) === JSON.stringify(b);
export function compared(logins: Found[], held: Held[]): Compared[] {
  const known = new Map<string, Held[]>(), seen = new Map<string, Secret[]>();
  const place = (site: string, username: string) => `${site}\n${username.toLowerCase()}`;
  const know = (h: Held, sites: string[]) => { for (const s of sites) { const k = place(s, h.username); known.set(k, [...(known.get(k) ?? []), h]); } };
  for (const h of held) know({ ...h, secret: { ...h.secret } }, h.sites);
  return logins.map((l) => {
    const { password, note, totp } = l.secret, here = l.sites.map((s) => known.get(place(s, l.username)) ?? []);
    const alike = here.map((hs) => hs.filter((h) => h.secret.password === password)), there = alike.flat();
    const row = (state: Compared["state"], more: Partial<Compared> = {}): Compared => ({ ...l, into: null, adds: [], missing: [], differs: [], ...more, state });
    const self = JSON.stringify([l.sites, l.username, password]), before = seen.get(self) ?? [];
    seen.set(self, [...before, l.secret]);
    if (before.some((b) => (!note || b.note === note) && (!totp || sameCode(b.totp, totp)))) return row("twice");
    // At every website either this very password or nobody of that name: then it is one login that knows some of its websites only.
    if (!there.length || here.some((hs, i) => hs.length && !alike[i].length)) return row(here.some((hs) => hs.length) ? "other" : "new");
    const missing = l.sites.filter((_, i) => !here[i].length), adds: Compared["adds"] = missing.length ? ["site"] : [], differs: ("code" | "note")[] = [];
    if (totp && !there.some((h) => sameCode(h.secret.totp, totp))) (there.some((h) => h.secret.totp) ? differs : adds).push("code");
    if (note && !there.some((h) => h.secret.note === note)) (there.some((h) => h.secret.note) ? differs : adds).push("note");
    if (adds.length) {
      const into = there[0];
      if (adds.includes("code")) into.secret.totp = totp;
      if (adds.includes("note")) into.secret.note = note;
      know(into, missing);
      return row("lacks", { into: into.id, adds, missing, differs });
    }
    return row(differs.length ? "differs" : "same", { differs });
  });
}

// ── A file of one's own ──
const quoted = (s: string) => (/[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** One line per website: other password managers know one address per login. */
export function csvOf(all: { sites: string[]; username: string; secret: { password: string; note: string; totp: Totp | null } }[]): string {
  const lines = all.flatMap((l) => l.sites.map((site) => [site, l.username, l.secret.password, l.secret.note, l.secret.totp ? totpLink(l.secret.totp, l.username || site) : ""].map(quoted).join(",")));
  return `${["url,username,password,note,otpauth", ...lines].join("\r\n")}\r\n`;
}
