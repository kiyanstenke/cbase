// The rule for the password that opens a vault, and the suggestion of five words. The server sees only a proof and cannot judge a password,
// so every client applies the same rule; steps and order: server/gateway/README.md, "The password that opens a vault". Cases:
// `passwordRule` of the vectors (client/test/vault-crypto.test.mjs). All lengths count code points.
import crypto from "node:crypto";
import fs from "node:fs";
import { LIST_SHA, PASSWORD_RULE } from "./sheet.js";

const { itemLength, itemWeight, runLength, rows, lists } = PASSWORD_RULE;
const ROWS = rows.flatMap((r) => [r, [...r].reverse().join("")]);

// The bundle carries both lists beside this file (client/package.json); in the working tree they stand at their one source.
function listOf(name) {
  const beside = new URL(lists[name], import.meta.url);
  const raw = fs.readFileSync(fs.existsSync(beside) ? beside : new URL(`../../server/gateway/${lists[name]}`, import.meta.url));
  if (crypto.createHash("sha256").update(raw).digest("hex") !== LIST_SHA[name]) throw new Error(`${lists[name]} is not the agreed list`);
  return raw.toString("utf8").split("\n").slice(0, -1);
}
let common = null, longest = 0;
function commonList() {
  if (!common) { common = new Set(listOf("common")); longest = Math.max(...[...common].map((c) => c.length)); }
  return common;
}

/** At `list[i]`: how many characters a year or a run along a row takes from here, 0 = none. */
function runAt(list, i) {
  let best = /^(?:19|20)[0-9]{2}/.test(list.slice(i, i + 4).join("")) ? 4 : 0;
  for (const row of ROWS) {
    const from = row.indexOf(list[i]);
    if (from < 0) continue;
    let n = 1;
    while (i + n < list.length && from + n < row.length && list[i + n] === row[from + n]) n++;
    if (n >= runLength && n > best) best = n;
  }
  return best;
}
/** The longest item of the common list that begins here, "" = none. */
function itemAt(list, i) {
  const rest = list.slice(i, i + longest).join("");
  for (let n = Math.min(longest, rest.length); n >= itemLength; n--) if (common.has(rest.slice(0, n))) return rest.slice(0, n);
  return "";
}
/** What is left of a password. A unit is one character, a year or a run ("#"), or an item, which stands for three ("***"). */
export function collapsed(password) {
  commonList();
  const plain = password.normalize("NFKC").toLowerCase().replace(/[\u{f0000}-\u{fffff}]/gu, "#"); // that plane stands for items below
  const list = [...plain.replace(new RegExp(`(.{${itemLength},}?)\\1+`, "gsu"), "$1")];
  const items = new Map(); // item → its one character while repetitions are looked for
  let out = "";
  for (let i = 0; i < list.length;) {
    const run = runAt(list, i), item = itemAt(list, i);
    if (run && run >= item.length) { out += "#"; i += run; continue; }
    if (!item) { out += list[i]; i += 1; continue; }
    if (!items.has(item)) items.set(item, String.fromCodePoint(0xf0000 + items.size));
    out += items.get(item);
    i += [...item].length;
  }
  for (let before = null; before !== out;) { before = out; out = out.replace(/(.+?)\1+/gsu, "$1"); }
  return out.replace(/[\u{f0000}-\u{fffff}]/gu, "*".repeat(itemWeight));
}

/** The parts of the server's host name that a password must not contain. */
export const hostParts = (host) => host.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** `null` = good, else one of PASSWORD_RULE.reasons. `names`: the user name and the parts of the host name. */
export function passwordFault(password, names = []) {
  const form = password.normalize("NFKC"), plain = form.toLowerCase();
  if ([...form].length < PASSWORD_RULE.minLength) return "short";
  if (names.some((n) => [...n].length >= PASSWORD_RULE.nameLength && plain.includes(n.toLowerCase()))) return "name";
  if (commonList().has(plain.replace(/[^\p{L}\p{N}]/gu, ""))) return "common";
  return [...collapsed(password)].length < PASSWORD_RULE.minCollapsed ? "weak" : null;
}
/** Five words, each drawn evenly from the whole list; drawn again if the rule refuses them. */
export function suggestion(names = []) {
  const words = listOf("words");
  if (new Set(words).size < PASSWORD_RULE.wordCount) throw new Error("the word list is too short to suggest a password from");
  for (;;) {
    const password = Array.from({ length: PASSWORD_RULE.words }, () => words[crypto.randomInt(words.length)]).join(" ");
    if (passwordFault(password, names) === null) return password;
  }
}
