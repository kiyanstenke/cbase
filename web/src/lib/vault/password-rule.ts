// The rule for the password that opens a vault, and the suggestion of five words. The server sees a proof and cannot judge a password, so
// every client applies the same rule: steps in server/gateway/README.md ("The password that opens a vault"), cases in the vectors
// (web/test/vault-password-rule.test.mjs). All lengths count code points. The two lists lie in web/public, byte for byte the gateway's.
import { randomBelow } from "./bytes.js";
import { PASSWORD_RULE as RULE, type PasswordFault } from "./contract.js";
import { VaultFault } from "./fault.js";

export type Lists = { words: string[]; common: Set<string>; longest: number };
/** The lists of a page: read once, and again after a failure. */
let lists: Promise<Lists> | null = null;
const linesOf = async (file: string): Promise<string[]> => {
  const r = await fetch(`/${file}`);
  const text = r.ok ? await r.text() : "";
  // A page instead of the file (a proxy, a fallback route) would make every password "not common".
  if (!text.endsWith("\n") || text.includes("<")) throw new VaultFault("LISTS");
  return text.split("\n").slice(0, -1);
};
export function loadLists(): Promise<Lists> {
  lists ??= Promise.all([linesOf(RULE.lists.words), linesOf(RULE.lists.common)]).then(([words, common]) => listsOf(words, common)).catch((e) => { lists = null; throw e; });
  return lists;
}
export const listsOf = (words: string[], common: string[]): Lists => ({ words, common: new Set(common), longest: Math.max(0, ...common.map((c) => c.length)) });

const ROWS = RULE.rows.flatMap((r) => [r, [...r].reverse().join("")]);
const ITEM = 0xf0000; // while collapsing, each different item of the list is one character of its own, from a plane nobody types in
/** What is left of a password once repeats, runs, years and items of the common list are taken together. */
export function collapsed(password: string, { common, longest }: Lists): string {
  const plain = password.normalize("NFKC").toLowerCase().replace(/[\u{f0000}-\u{fffff}]/gu, "#");
  const list = [...plain.replace(new RegExp(`(.{${RULE.itemLength},}?)\\1+`, "gsu"), "$1")];
  const found: string[] = [];
  let out = "";
  for (let i = 0; i < list.length;) {
    const rest = list.slice(i, i + longest).join("");
    const one = Math.max(/^(?:19|20)[0-9]{2}/.test(list.slice(i, i + 4).join("")) ? 4 : 0, ...ROWS.map((row) => {
      const from = row.indexOf(list[i]);
      let n = 0;
      if (from >= 0) while (i + n < list.length && from + n < row.length && list[i + n] === row[from + n]) n++;
      return n >= RULE.runLength ? n : 0;
    }));
    let item: number = longest;
    while (item >= RULE.itemLength && !(rest.length >= item && common.has(rest.slice(0, item)))) item--;
    if (item < RULE.itemLength) item = 0;
    if (!one && !item) { out += list[i]; i += 1; continue; }
    if (one >= item) { out += "#"; i += one; continue; }
    const name = rest.slice(0, item);
    if (!found.includes(name)) found.push(name);
    out += String.fromCodePoint(ITEM + found.indexOf(name));
    i += [...name].length;
  }
  for (let before = ""; before !== out;) { before = out; out = out.replace(/(.+?)\1+/gsu, "$1"); }
  return out.replace(/[\u{f0000}-\u{fffff}]/gu, "*".repeat(RULE.itemWeight));
}
/** The parts of the server's host name: everything between characters that are neither letter nor digit. */
export const hostParts = (host: string): string[] => host.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** `null` = good. `names`: the user name and the parts of the server's host name. */
export function passwordFault(password: string, names: string[], l: Lists): PasswordFault | null {
  const form = password.normalize("NFKC"), plain = form.toLowerCase();
  if ([...form].length < RULE.minLength) return "short";
  if (names.some((n) => [...n].length >= RULE.nameLength && plain.includes(n.toLowerCase()))) return "name";
  if (l.common.has(plain.replace(/[^\p{L}\p{N}]/gu, ""))) return "common";
  return [...collapsed(password, l)].length < RULE.minCollapsed ? "weak" : null;
}
/** Five words, each drawn evenly from the whole list. Throws for a list that is too short to be safe. */
export function suggestion(names: string[], l: Lists): string {
  if (new Set(l.words).size < RULE.wordCount) throw new VaultFault("LISTS");
  for (;;) {
    const password = Array.from({ length: RULE.words }, () => l.words[randomBelow(l.words.length)]).join(" ");
    if (passwordFault(password, names, l) === null) return password;
  }
}
