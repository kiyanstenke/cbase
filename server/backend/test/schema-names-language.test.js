// The field and operation names of the tools stay the same in every language. An error of a shared route goes to a model as well, and a
// translated name ("basis" for `base`, "rueckholen" for `retrieve`) names a field its schema does not know.
//
// The names come from the schemas of ALL tools (mcp/catalog.js). In a key of the German table a name counts as quoted when it stands in
// backticks or leads the sentence as the thing complained about ("base: …", "steps must be …", "id is missing"); it must then stand in the
// German text letter by letter.
//
// COUNTER-TESTS (each shown red, then restored): `basis` for `base` back in one German text => red; `rueckholen` for `retrieve` => red.
import assert from "node:assert/strict";
import test from "node:test";

import { TOOLS } from "../electron/mcp/catalog.js";
import { runEnvironment } from "../electron/mcp/lib.js";
import { DE } from "../electron/server/i18n-de.js";

const names = new Set();
(function collect(schemas) {
  for (const s of schemas) {
    if (!s || typeof s !== "object") continue;
    for (const [name, field] of Object.entries(s.properties || {})) { names.add(name); collect([field]); }
    collect([s.items, ...(s.anyOf || [])]);
  }
})(TOOLS.map((t) => (typeof t.inputSchema === "function" ? t.inputSchema(runEnvironment()) : t.inputSchema)));

const LEADING = /^([A-Za-z_]+)(?=:| "\{\}"(?::| names)| (?:must|is missing|is required|is neither|names|\(true)\b)/;
const quoted = (key) => [...[...key.matchAll(/`([A-Za-z_]+)`/g)].map((m) => m[1]), LEADING.exec(key)?.[1]].filter((n) => names.has(n));

test("a field name of a tool is the same word in the German text", () => {
  const found = Object.entries(DE).flatMap(([key, text]) => quoted(key).map((name) => ({ name, key, text })));
  assert.ok(found.some((f) => f.name === "base") && found.some((f) => f.name === "retrieve"), "anchor: the errors of the copy tools were not found in the table");
  for (const { name, key, text } of found) {
    assert.match(text, new RegExp(`(?<![\\p{L}_])${name}(?![\\p{L}_])`, "u"), `"${name}" is translated: ${key} → ${text}`);
  }
});
