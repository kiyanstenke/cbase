// German is a complete translation: every key the code asks for (web t()/tr(), server T(), iOS L(), the vault window's t()/say()) has a German entry.
// The rules and the reading live in ./translations.mjs.
//
// COUNTER-TEST (built in): a small tree whose code asks for one key the German file lacks reports exactly that key, on
// each side; with the entry present it reports nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { web, server, ios, client } from "./translations.mjs";

const show = (r) => r.missing.map(([k, at]) => `${at}  ${JSON.stringify(k).slice(0, 120)}`);

test("web: no key without a German entry", () => { const r = web(); assert.ok(r.used > 4000, `only ${r.used} calls read`); assert.deepEqual(show(r), []); });
test("server: no key without a German entry", () => { const r = server(); assert.ok(r.used > 1800, `only ${r.used} calls read`); assert.deepEqual(show(r), []); });
test("iOS: no key without a German entry", () => { const r = ios(); assert.ok(r.used > 3500, `only ${r.used} calls read`); assert.deepEqual(show(r), []); });

test("desktop: no key without a German entry, and no entry without a key", () => { const r = client(); assert.ok(r.used > 200, `only ${r.used} calls read`); assert.deepEqual(show(r), []); assert.deepEqual(r.unused, []); });

test("counter-test: a key the German file lacks is reported on every side", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-tr-"));
  const put = (p, c) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), c); };
  try {
    put("web/src/lib/i18n-de.ts", 'export const DE: Record<string, string> = {\n  "Known": "Bekannt",\n};\n');
    put("web/src/a.tsx", 'export const A = () => <p>{t("Known")}{t("Not there")}{tr("Also missing##ctx")}{t("—")}{t(n === 1 ? "One" : (many || "Several"))}</p>;\n');
    put("server/backend/electron/server/i18n-de.js", 'export const DE = {\n  "Known {}": "Bekannt {0}",\n};\n');
    put("server/backend/electron/server/a.js", 'const x = 1; export const a = [T`Known ${x}`, T("Missing here"), T`Missing ${x} too`, T(x ? "Known {}" : "Missing in a choice")];\n');
    put("mobile/CbaseMobile/Kit/LocDEBase.swift", 'let de: [String: String] = [\n    "Known": "Bekannt",\n]\n');
    put("mobile/CbaseMobile/A.swift", 'let a = L("Known")\nlet b = L("Gone")\n');
    put("client/vault/i18n-de.js", 'export const DE = {\n  "Known": "Bekannt",\n  "Nobody asks": "Niemand fragt",\n};\n');
    put("client/vault/a.js", 'const a = [t("Known"), say("Lost {x}", { x: 1 })];\n');
    put("client/autofill/b.js", 'const b = say("At a form");\n');
    put("client/machine/i18n-de.js", 'export const DE = {\n  "Its own": "Eigenes",\n  "Left over": "Rest",\n};\n');
    put("client/machine/page.js", 'const c = [t("Its own"), t("Known")];\n');
    put("client/i18n-de.js", 'export const DE = {\n  "Edit": "Bearbeiten",\n};\n');
    put("client/main.js", 'const e = [say("Edit"), say("Reload")];\n');
    put("client/menu.js", 'export const f = (say) => say("Undo");\n');
    put("client/machine.js", 'const d = say("In the main process");\n');
    const keys = (r) => r.missing.map(([k]) => k);
    assert.deepEqual(keys(web(root)), ["Not there", "Also missing##ctx", "One", "Several"]);
    assert.deepEqual(keys(server(root)), ["Missing here", "Missing {} too", "Missing in a choice"]);
    assert.deepEqual(keys(ios(root)), ["Gone"]);
    assert.deepEqual([keys(client(root)), client(root).unused], [["Reload", "Undo", "Lost {x}", "At a form", "Known", "In the main process"], ["Nobody asks", "Left over"]]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
