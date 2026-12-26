// The rule for the password that opens a vault, as the web applies it (web/src/lib/vault/password-rule.ts), against the cases of the
// gateway's vectors.
//   (1) every case: what is left of the password and the reason it is refused for; the parts of a host name
//   (2) the two lists in web/public are the gateway's files, byte for byte
//   (3) a suggestion is five words of the list that the rule takes; none from a short list
//   (4) a page in place of the list (a proxy, a fallback route) is no list: it throws, and the next try reads again
// Sabotages (in memory, each red): the step order · an item counted as one character · code units instead of code points · the user name
// not looked for · no check of what came instead of a list.
//
// Run:  node --test web/test/vault-password-rule.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { REPO, served, vaultLib, VECTORS as V } from "./fixtures/vault-lib.mjs";

const { M, drop } = await vaultLib();
after(drop);
const lines = (name) => served(name).split("\n").slice(0, -1);
const LISTS = M.listsOf(lines("vault-words.txt"), lines("vault-common-passwords.txt"));
const wrongCases = (m) => V.passwordRule.cases.filter((c) => m.collapsed(c.password, LISTS) !== c.collapsed || m.passwordFault(c.password, V.passwordRule.names, LISTS) !== c.fault).map((c) => c.password);

test("(1) every case of the vectors: what is left, and the reason", () => {
  assert.deepEqual(wrongCases(M), []);
  assert.deepEqual(new Set(V.passwordRule.cases.map((c) => c.fault)), new Set([null, ...M.PASSWORD_RULE.reasons]), "every reason occurs");
  for (const { host, parts } of V.passwordRule.hosts) assert.deepEqual(M.hostParts(new URL(`https://${host}`).hostname), parts, host);
});

test("(2) the lists in web/public are the gateway's, byte for byte, and the ones of the vectors", () => {
  for (const [name, { file, sha256, count }] of Object.entries(V.passwordRule.lists)) {
    const bytes = fs.readFileSync(path.join(REPO, "web/public", file));
    assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), sha256, `${file}: copy server/gateway/${file} to web/public`);
    assert.equal(lines(file).length, count);
    assert.equal(M.PASSWORD_RULE.lists[name], file);
  }
});

test("(3) a suggestion: five words of the list that the rule takes; none from a short list", () => {
  for (let i = 0; i < 50; i++) {
    const words = M.suggestion(["maintainer"], LISTS).split(" ");
    assert.equal(words.length, 5);
    assert.ok(words.every((w) => LISTS.words.includes(w)));
  }
  assert.throws(() => M.suggestion([], M.listsOf(LISTS.words.slice(1), [])), { code: "LISTS" });
  assert.throws(() => M.suggestion([], M.listsOf(Array(9000).fill("tulip"), [])), { code: "LISTS" });
});

test("(4) a page in place of the list is no list, and a failed read is tried again", async () => {
  const old = globalThis.fetch;
  let answer = () => new Response("<html>\n", { status: 200 });
  globalThis.fetch = async (url) => answer(String(url));
  try {
    await assert.rejects(M.loadLists(), { code: "LISTS" });
    answer = () => new Response("", { status: 404 });
    await assert.rejects(M.loadLists(), { code: "LISTS" });
    answer = (url) => new Response(served(url.slice(1)));
    const l = await M.loadLists();
    assert.equal(l.words.length, V.passwordRule.lists.words.count);
    answer = () => { throw new Error("asked twice"); };
    assert.equal(await M.loadLists(), l);
  } finally { globalThis.fetch = old; }
});

test("sabotages: each wrong rule is told from the right one", async () => {
  for (const change of [
    ["*\".repeat(RULE.itemWeight)", "*\""],
    ["[...form].length < RULE.minLength", "form.length < RULE.minLength"],
    ["plain.includes(n.toLowerCase())", "false"],
    ["if (one >= item)", "if (one > item)"],
    [String.raw`list = [...plain.replace(new RegExp(${"`"}(.{${"$"}{RULE.itemLength},}?)\\1+${"`"}, "gsu"), "$1")]`, "list = [...plain]"],
  ]) {
    const { M: wrong, drop: gone } = await vaultLib({ replace: { "lib/vault/password-rule.ts": [change] } });
    try { assert.notDeepEqual(wrongCases(wrong), [], `unnoticed: ${change[0]}`); } finally { gone(); }
  }
});
