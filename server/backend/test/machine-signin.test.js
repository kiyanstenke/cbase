// Setting up and signing in to the CLIs on a connected machine, from cbase: before anything is allowed there, and without an access ever coming here.
//
// SABOTAGE (each seen red):
//   terminal.js gives a command there the environment of this server → "signing in …" (the machine takes no such start before a permission)
//   machines/routes.js `remote` passed over → "signing in …"; `setup` without `refusalOf` → "what is stopped or away …"
//   machines/routes.js setUp without `say("failed")` → "setting up …"
//   vault/routes.js without the refusal → "an agent there cannot ask …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { machineLock } from "../electron/server/machines/gate.js";
import * as store from "../electron/server/store.js";
import { subscribeTerminal, terminalExists } from "../electron/server/terminal.js";
import { setLoginBrowser } from "../electron/server/vault/seam.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const grants = (b) => [{ grant: "all", kind: "workspace", ref: b.ws.id, name: "all", confirmed: true }];
const ask = async (b, what, body, id = MACHINE) => {
  const r = await fetch(`${b.base}/api/machines/${id}/${what}`, { method: "POST", headers: { "Content-Type": "application/json", Connection: "close" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const terminals = (b) => b.machine.frames().filter((f) => f.t === "start" && f.purpose === "terminal");
const over = (id) => new Promise((r) => { if (!subscribeTerminal(id, { write: () => true, end: r, on() {}, once() {} })) r(); });
const signedIn = () => store.getMachine(MACHINE).checks.cli;

test("signing in runs in a terminal there before anything is allowed; the machine says who is signed in, and the chats go on", () => withChatThere("claude", async (b) => {
  fs.writeFileSync(path.join(b.machine.home, "signed-out"), "");
  await ask(b, "checks", {});
  await b.waitForTruthy(() => signedIn()?.claude.signedIn === false, "nobody is signed in there");
  const { status, body: { terminal } } = await ask(b, "signin", { provider: "claude" });
  assert.equal(status, 201);
  await over(terminal.id);
  assert.equal(terminalExists(terminal.id), false);
  await b.waitForTruthy(() => signedIn().claude.signedIn === true, "the machine has measured again");
  assert.equal(signedIn().claude.account, "a@example.com");
  for (const o of [{ provider: "codex" }, { provider: "codex", remote: true }]) await over((await ask(b, "signin", o)).body.terminal.id);
  assert.deepEqual(terminals(b).map((f) => [f.program, ...f.args]), [["claude", "auth", "login"], ["codex", "login"], ["codex", "login", "--device-auth"]]);
  assert.deepEqual(terminals(b).map((f) => f.env), [{}, {}, {}]);
  await b.known({ grants: grants(b) });
  assert.equal(machineLock(b.chat.id, "turn"), null);
}, { inProcess: true, grants: false }));

test("setting up says how it ended, and only one runs at a time", () => withChatThere("claude", async (b) => {
  const setup = async () => (await b.call("GET", "/api/machines")).machines[0].setup;
  assert.equal(await setup(), null);
  b.wire.hold();
  const both = [await ask(b, "setup", { what: "lsp" }), await ask(b, "setup", { what: "lsp" })];
  assert.deepEqual([both[0].status, both[1].body.code], [202, "MACHINE_BUSY"]);
  b.wire.flow();
  const end = await b.waitForTruthy(async () => { const s = await setup(); return s.state !== "running" && s; }, "it is over");
  assert.deepEqual([end.what, end.state, Boolean(end.error)], ["lsp", "failed", true], "nothing is offered to the machine of a test");
}, { inProcess: true }));

test("what is stopped or away, and what nobody knows, is refused with a code", () => withChatThere("claude", async (b) => {
  assert.equal((await ask(b, "signin", { provider: "openrouter" })).status, 400);
  assert.equal((await ask(b, "setup", { what: "everything" })).status, 400);
  assert.equal((await ask(b, "signin", { provider: "claude" }, "nobody")).body.code, "MACHINE_GONE");
  await b.known({ state: "stopped" });
  for (const [what, body] of [["signin", { provider: "claude" }], ["setup", { what: "lsp" }]]) assert.equal((await ask(b, what, body)).body.code, "MACHINE_STOPPED", what);
  assert.deepEqual(terminals(b), []);
}, { inProcess: true }));

test("an agent there cannot ask for a sign-in in the browser of this server", () => withChatThere("claude", async (b) => {
  setLoginBrowser({ measure: () => assert.fail("nobody is asked"), fill: () => assert.fail("nobody is asked") });
  await b.send("Sign in somewhere");
  await b.reached(1);
  process.env.CBASE_CONTAINER = "1"; // behind a gateway, where a person could answer
  try {
    const r = await fetch(`${b.base}/api/chats/${b.chat.id}/login`, { method: "POST", headers: { "Content-Type": "application/json", Connection: "close" }, body: JSON.stringify({ reason: "to test" }) });
    assert.deepEqual([r.status, (await r.json()).code], [409, "MACHINE_PLACE"]);
  } finally { delete process.env.CBASE_CONTAINER; setLoginBrowser(null); }
  b.open(1);
  await b.over();
}, { inProcess: true }));
