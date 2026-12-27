// What an agent on a connected machine is told, is offered and can start is what there is for it there: no tool of this server in its prompts and
// descriptions, none that refuses because of the place, no model of a provider nobody is signed in to on that machine.
//
// SABOTAGE (each seen red):
//   runs/do-run.js without `machine: there` → "nothing it is told names …" (the turn)
//   mcp/offering.js without `lockedForMachine` → "nothing it is told names …" (the agent's rule about its shell)
//   mcp/visibility.js without cbase_codemap in MACHINE_LOCKED → "every tool it is offered has a way there"
//   mcp/visibility.js without cbase_service_update there → "no description …"
//   projects/context.js `writesThere` always null → "knowledge about a file …" (refused); projects/routes.js anchors all the same → the same (the anchor);
//   projects/context.js `EXISTS` without the bound of the folder → the same (the path beside it)
//   runs/do-run.js without `hostsAt` → "… no model of a provider …" (the prompt); runs/agents.js without it → the same (the refusal)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { TOOLS } from "../electron/mcp/catalog.js";
import { runEnvironment } from "../electron/mcp/lib.js";
import { offeringNames } from "../electron/mcp/offering.js";
import { MACHINE_LOCKED } from "../electron/mcp/visibility.js";
import { agentsOf } from "../electron/server/runs/agents.js";
import * as store from "../electron/server/store.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const PROJECT = "5a0b";
const cbase = (calls) => `USE-TOOLS ${JSON.stringify(calls.map(([tool, args]) => ({ server: "cbase", tool, args })))}`;
/** All an order was told: its system prompt, its arguments, its input. */
const told = (o) => { const i = o.argv.indexOf("--append-system-prompt-file"); return `${i < 0 ? "" : fs.readFileSync(o.argv[i + 1], "utf8")}\n${o.argv.join("\n")}\n${o.text}`; };
const own = (o) => /[\\/]run[\\/]+agent-/.test(JSON.stringify(o.argv));
const lockedIn = (text) => MACHINE_LOCKED.filter((name) => new RegExp(`\\b${name}\\b`).test(text));

for (const provider of ["claude", "codex"]) test(`${provider}: nothing it is told names what it has not got there, and no model of a provider nobody is signed in to`, () => withChatThere(provider, async (b) => {
  const [here, other] = provider === "claude" ? ["claude", "codex"] : ["codex", "claude"];
  store.saveMachine(MACHINE, { checks: { cli: { [here]: { signedIn: true }, [other]: { signedIn: false } } } });
  store.saveOpenRouterAccess?.({ apiKey: "of nobody" });
  await b.send("Delegate");
  await b.reached(1);
  await agentsOf(b.chat.id).start({ prompt: "Look", description: "Look" }, { parentToolUseId: "call-a" });
  await b.waitForTruthy(() => b.orders().some(own), "the agent");
  const [turn, agent] = [told(b.orders()[0]), told(b.orders().find(own))];
  assert.deepEqual([lockedIn(turn), lockedIn(agent)], [[], []]);
  assert.match(turn, /cbase_monitor with persistent: true/);
  assert.match(turn, new RegExp(`${here}::`));
  assert.doesNotMatch(turn, new RegExp(`${other}::|openrouter::`));
  await assert.rejects(agentsOf(b.chat.id).start({ prompt: "Look", model: "nobody::x" }, { parentToolUseId: "call-b" }), (e) => e.message.includes(`${here}::`) && !e.message.includes(`${other}::`));
  const { hosts } = await b.call("GET", `/api/chats/${b.chat.id}/communication?view=start`);
  assert.deepEqual(hosts.map((h) => h.id), [here]);
  for (const n of [1, 2, 3]) b.open(n);
  await b.waitForTruthy(() => b.orders().length === 3, "the report"); // else the bench ends beneath it
  await b.over();
}, { inProcess: true }));

test("no description of a tool that is offered there names one that is not", () => {
  const offered = new Set(offeringNames({ CBASE_MACHINE: "1", CBASE_MACHINES: "1", CBASE_SKILL_WRITE: "1", CBASE_LOGIN: "1", CBASE_SKILLS: "[\"a\"]", CBASE_INSTANCE: "~/machine-a" }));
  const text = (field) => JSON.stringify(typeof field === "function" ? field(runEnvironment()) : field);
  const names = TOOLS.filter((t) => offered.has(t.name)).flatMap((t) => lockedIn(text(t.description) + text(t.inputSchema)).map((name) => `${t.name} names ${name}`));
  assert.deepEqual(names, []);
});

/** The chat of the bench in a project of this server: the folder there is one of it. */
function inProject(b) {
  const here = path.join(b.root, "workspace", "shop");
  fs.mkdirSync(path.join(here, "src"), { recursive: true });
  store.addProject(b.ws.id, { id: PROJECT, name: "Shop", path: here, createdAt: 1 });
  store.changeMachineCopy(b.copy.id, { projectId: PROJECT });
  store.updateChat(b.chat.id, { projectId: PROJECT });
  store.updateChat(b.chat.id, { instance: `machine-${b.copy.id}` });
  return here;
}

for (const provider of ["claude", "codex"]) test(`${provider}: knowledge about a file that exists only there can be written, without an anchor of this server`, () => withChatThere(provider, async (b) => {
  const here = inProject(b);
  const git = (...args) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd: here });
  fs.writeFileSync(path.join(here, "src", "old.js"), "old");
  git("init", "-q"); git("add", "src/old.js"); git("commit", "-qm", "old");
  fs.mkdirSync(path.join(b.folder, "src"));
  fs.writeFileSync(path.join(b.folder, "src", "new.js"), "new");
  fs.writeFileSync(path.join(b.folder, "..", "beside.js"), "of somebody");
  const old = await b.call("POST", `/api/projects/${PROJECT}/context`, { category: "architecture", title: "Old lives in src", body: "b", codePaths: ["src/old.js"] });
  assert.equal(Object.keys(store.getProjectContext(PROJECT, old.id).lastVerified.commits).length, 1, "a writer here anchors");
  const entry = (codePaths, title) => ({ category: "architecture", title, summary: "s", body: "b", codePaths, force: true });
  b.open(1);
  await b.send(cbase([
    ["cbase_context_create", entry(["src/new.js", "src/old.js"], "New lives in src")],
    ["cbase_context_create", entry(["src/nowhere.js", "../beside.js"], "Nobody has it")],
    ["cbase_context_update", { id: String(old.id), codePaths: ["src/new.js"] }],
  ]));
  const [created, refused, updated] = await b.waitForTruthy(() => { const all = b.mcp().filter((m) => m.tool); return all.length === 3 && all; }, "all have answered");
  await b.over();
  assert.equal(created.isError, false, created.text);
  assert.match(JSON.parse(created.text).hint, /cbase_context_verify/);
  assert.equal(store.getProjectContext(PROJECT, JSON.parse(created.text).id).lastVerified, null);
  assert.equal(refused.isError, true);
  assert.match(refused.text, /src\/nowhere\.js, \.\.\/beside\.js/);
  assert.equal(updated.isError, false, updated.text);
  const now = store.getProjectContext(PROJECT, old.id);
  assert.deepEqual([now.codePaths, now.lastVerified], [["src/new.js"], null]);
}, { inProcess: true }));

test("every tool it is offered has a way there: none refuses because of the place", () => withChatThere("claude", async (b) => {
  inProject(b);
  for (let n = 1; n < 20; n++) b.open(n);
  await b.send(cbase([["cbase_agenda", {}]]));
  await b.answered("cbase_agenda");
  await b.over();
  const { tools } = b.mcp().find((m) => m.server === "cbase" && m.tools);
  const some = (s = {}) => (s.enum ? s.enum[0] : { string: "x", integer: 1, number: 1, boolean: false, array: [], object: {} }[s.type] ?? "x");
  const begins = ["cbase_agent", "cbase_monitor", "cbase_wakeup", "cbase_child_chat"]; // they would go on behind this test, and have tests of their own
  const calls = TOOLS.filter((t) => tools.includes(t.name) && !begins.includes(t.name)).map((t) => {
    const s = typeof t.inputSchema === "function" ? t.inputSchema(runEnvironment()) : t.inputSchema;
    return [t.name, Object.fromEntries((s.required || []).map((k) => [k, some(s.properties[k])]))];
  });
  assert.ok(calls.length > 30, String(calls.length));
  await b.send(cbase(calls));
  const answers = await b.waitForTruthy(() => { const all = b.mcp().filter((m) => m.tool && m.n === 2); return all.length === calls.length && all; }, "all have answered");
  assert.deepEqual(answers.filter((a) => /MACHINE_|connected machine|verbundenen Rechner|verbundenen Maschine/i.test(a.text)).map((a) => `${a.tool}: ${a.text.slice(0, 200)}`), []);
  await b.over();
}, { inProcess: true }));
