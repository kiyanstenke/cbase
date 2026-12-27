// The language servers come to a machine because a person says so (machines/setup.js, machine/programs.js): they are loaded there, it can be cancelled,
// a lost connection changes nothing about it, and why it failed is said. The npm of this machine is a dummy: it lays down fake servers, or stands
// still until its connection to the test ends.
//
// SABOTAGE (each seen red):
//   machines/language.js   nobody told that they are there → "the way in …"
//   machines/setup.js      the cancelling not told to the machine → "cancelled …" (hangs); forgotten with the connection → "the
//                          connection breaks …"; npm's own words, or those of the service → "why it failed …"
//   machines/routes.js     the set-up not dropped with a stop → "everything stopped …"
//   machine/service.js     the set-up not ended with the service → "the connection breaks …"
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { once } from "node:events";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { FAKE, withServersThere } from "./machine-lsp-bench.mjs";

const FILES = { "a.ts": "FAILED;\n" };
/** The npm reads `npm.json` beside the lists anew each time: { hold: port } | { fail: text } | {}. */
const brought = (home) => {
  const [sealed, npm] = [path.join(home, "sealed"), path.join(home, "npm-cli.cjs")];
  fs.mkdirSync(path.join(sealed, "lsp"), { recursive: true });
  for (const n of ["package.json", "package-lock.json"]) fs.writeFileSync(path.join(sealed, "lsp", n), "{}");
  fs.writeFileSync(path.join(sealed, "sizes.json"), JSON.stringify({ lsp: { version: "abc", bytes: 9, download: 30_400_000 } }));
  fs.writeFileSync(npm, `const fs = require("node:fs"), path = require("node:path");
    const o = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(home, "npm.json"))}, "utf8"));
    const lay = () => { const f = "node_modules/typescript-language-server/lib/cli.mjs"; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ${JSON.stringify(`import ${JSON.stringify(FAKE)};`)}); };
    if (o.fail) { console.error(o.fail); process.exit(1); }
    if (o.hold) require("node:net").connect(o.hold, "127.0.0.1").on("end", () => { lay(); process.exit(0); }).on("error", () => process.exit(3)).resume(); else lay();`);
  return { sealed, npm };
};
const withLists = (run) => withServersThere(async (b, lsp) => {
  const npm = (o) => fs.writeFileSync(path.join(b.machine.home, "npm.json"), JSON.stringify(o));
  const setup = async () => (await b.call("GET", "/api/machines")).machines[0].setup;
  const laid = () => { try { return fs.readdirSync(path.join(b.machine.home, "service", "programs")); } catch { return []; } };
  await b.call("POST", `/api/machines/${b.MACHINE}/checks`);
  const seat = net.createServer().listen(0, "127.0.0.1");
  await once(seat, "listening");
  try { await run(b, lsp, { npm, setup, laid, seat, way: `/api/machines/${b.MACHINE}/setup` }); } finally { seat.close(); }
}, { files: FILES, scripts: {}, brought });

test("the way in from the editor: missing, set up by a click, and every open view asks again without one", () => withLists(async (b, lsp, { npm, setup, way }) => {
  assert.equal((await lsp("diagnostics", { file: "a.ts" })).reason, "missing");
  const before = (await b.state("a.ts"));
  assert.deepEqual([before.state, before.machine.offered, before.machine.download, before.machine.setup], ["missing", true, 30_400_000, null]);
  const stream = await fetch(`${b.base}/api/events`);
  let told = "";
  const listening = (async () => { for await (const part of stream.body.pipeThrough(new TextDecoderStream())) told += part; })().catch(() => {});
  npm({});
  await b.call("POST", way, { what: "lsp" });
  await waitForTruthy(async () => (await setup())?.state === "done", "it is set up");
  assert.match(told, /"lsp\/diagnostic_refresh"/);
  assert.equal((await b.state("a.ts")).state, "off");
  assert.equal((await lsp("diagnostics", { file: "a.ts" })).diagnostics?.length, 1);
  await stream.body.cancel().catch(() => {});
  void listening;
}));

test("cancelled: the npm there ends, nothing of it stays, and it can begin again", () => withLists(async (b, lsp, { npm, setup, laid, seat, way }) => {
  npm({ hold: seat.address().port });
  await b.call("POST", way, { what: "lsp" });
  const [there] = await once(seat, "connection");
  assert.equal((await b.state("a.ts")).machine.setup.state, "running");
  await assert.rejects(b.call("POST", way, { what: "codex" }), (e) => e.answer.code === "MACHINE_BUSY");
  const gone = once(there.resume(), "close");
  await Promise.all([b.call("DELETE", way), gone]);
  assert.deepEqual([await setup(), laid()], [null, []]);
  assert.equal((await b.state("a.ts")).state, "missing");
  await b.call("DELETE", way); // nothing runs
  npm({});
  await b.call("POST", way, { what: "lsp" });
  await waitForTruthy(async () => (await setup())?.state === "done", "it is set up");
}));

test("the connection breaks meanwhile: it goes on there, and how it ends is said all the same; one that ended with the service begins again", () => withLists(async (b, lsp, { npm, setup, laid, seat, way }) => {
  npm({ hold: seat.address().port });
  await b.call("POST", way, { what: "lsp" });
  const [first] = await once(seat, "connection");
  b.wire.cut();
  await waitForTruthy(async () => !(await b.call("GET", "/api/machines")).machines[0].connected, "it is away");
  assert.equal((await setup()).state, "running");
  const again = once(seat, "connection");
  await b.machine.restart();
  b.wire.mend();
  const [second] = await again;
  assert.notEqual(first, second);
  second.end();
  await waitForTruthy(async () => (await setup())?.state === "done", "it is set up");
  assert.equal(laid().length, 1, "whole, and nothing beside it");
}));

test("everything stopped on the machine while it is away: the set-up is over, and nobody begins it again", () => withLists(async (b, lsp, { npm, setup, seat, way }) => {
  npm({ hold: seat.address().port });
  await b.call("POST", way, { what: "lsp" });
  await once(seat, "connection");
  await b.known({ state: "stopped" });
  assert.equal(await setup(), null);
  await b.known({ state: "ok" });
  assert.equal(await setup(), null);
}));

test("why it failed is said in the words of a person, and nothing half stays", () => withLists(async (b, lsp, { npm, setup, laid, way }) => {
  for (const [said, words] of [["npm error code ENOSPC", /zu wenig Platz/], ["npm error code ENOTFOUND", /Registry von npm/], ["npm error code EINTEGRITY", /nicht das, was cbase kennt/], ["npm error code EODD", /^Das ließ sich auf .+ nicht einrichten\. Dort hieß es: .*EODD/], [null, /^cbase Machine auf .+ wurde nicht aus seinem Paket installiert/]]) {
    npm({ fail: said });
    await b.call("POST", way, { what: said ? "lsp" : "codex" }); // of codex this service brings no list
    const end = await waitForTruthy(async () => { const s = await setup(); return s.state !== "running" && s; }, String(said));
    assert.deepEqual([end.state, laid()], ["failed", []]);
    assert.match(end.error, words);
    assert.equal((await b.state("a.ts")).machine.setup.error, end.error);
  }
}));
