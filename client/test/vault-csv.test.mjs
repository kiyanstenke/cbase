// The reader of the desktop app for the files of other password managers (client/vault/csv.js) against the cases every client shares:
// server/gateway/vault-csv-cases.json, written from the reader of the web client. What happens with the logins afterwards: vault-import.test.mjs.
//
// The promise and what breaks it (each seen red, in memory, by the test below): this reader makes of every case what the web client makes of it. Sabotages: an alias
// of a column that only one of the two knows; a list cut at every comma; user names compared by case; bytes read without strictness; one known word taken for a header;
// a login of this machine as http; a row that is not compared with the ones above it.
//
// Run:  node --test client/test/vault-csv.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CASES_FILE, csvCases } from "../../web/test/fixtures/vault-csv-cases.mjs";
import * as reader from "../vault/csv.js";

const VAULT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "vault");
const HELD = JSON.parse(fs.readFileSync(CASES_FILE, "utf8"));
const same = (m) => assert.deepEqual(JSON.parse(JSON.stringify(csvCases(m, HELD))), HELD);

test("the cases every client shares", (t) => {
  for (const part of ["letters", "files", "byHand", "sites", "compared"]) assert.ok(HELD[part].length > 1, part);
  same(reader);
  t.diagnostic(`${Object.values(HELD).filter(Array.isArray).flat().length} cases`);
});

test("sabotages: each wrong reader is noticed", async () => {
  const source = fs.readFileSync(path.join(VAULT, "csv.js"), "utf8").replace(/from "\.\/([^"]+)"/g, (_, f) => `from "${pathToFileURL(path.join(VAULT, f)).href}"`);
  for (const [from, to] of [
    ['"otpsecret", ', ""], ["list ? cell.split(/[,\\n]\\s*(?=[a-z][a-z0-9+.-]*:\\/\\/)/i) : [cell]", "cell.split(/[,\\n]\\s*/)"], ["${username.toLowerCase()}", "${username}"], ["{ fatal: true }", "{ fatal: false }"],
    [".size > 1 &&", ".size > 0 &&"], [": `https://${text}`", ": `${/^localhost/.test(text) ? \"http\" : \"https\"}://${text}`"], ["know(into, missing);", ""], ['if (adds.includes("note")) into.secret.note = note;', ""],
  ]) {
    assert.ok(source.includes(from), `not there any more: ${from}`);
    const wrong = await import(`data:text/javascript,${encodeURIComponent(source.replace(from, () => to))}`);
    assert.throws(() => same(wrong), { code: "ERR_ASSERTION" }, `not noticed: ${from}`);
  }
});
