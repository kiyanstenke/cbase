// The server ends in the middle of a move nobody asked for (machines/away.js `awayAgain`), and the model that thinks on the server (OpenRouter) makes both ways.
//
// SABOTAGE of machines/away.js (each seen red): awayAgain without arriveHere, or without settle → "the server ends right after …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, withAway } from "./machine-away-bench.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";
import { commit, git, newRepo } from "./machine-code-bench.mjs";
import { bash, modelOf, resultsIn } from "./machine-openrouter-bench.mjs";

const SOON = { CBASE_MACHINE_AWAY_MS: "1", CBASE_MACHINE_BACK_MS: "1" }, NEVER = { CBASE_MACHINE_AWAY_MS: "1", CBASE_MACHINE_BACK_MS: "86400000" };
/** A chat in a copy on the machine, with "go on on the server", and a server that can be killed. */
const withServer = (run) => withChatThere("claude", async (b) => {
  const dir = path.join(b.root, "workspace", "shop");
  fs.mkdirSync(dir, { recursive: true });
  newRepo(dir, { "a.txt": "1\n" });
  const project = await b.projectWithoutInstance({ name: "Shop", path: dir });
  const chat = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, projectId: project.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  await b.known();
  await b.call("POST", `/api/chats/${chat.id}/place`, { place: MACHINE });
  const at = () => b.query("SELECT instance FROM chats WHERE id = ?", chat.id)[0].instance || null;
  const instance = await waitForTruthy(at, "its copy stands");
  const id = instance.slice("machine-".length);
  const row = () => { const [r] = b.query("SELECT * FROM machine_copies WHERE id = ?", id); return { ...r, about: JSON.parse(r.about) }; };
  const home = () => JSON.parse(b.query("SELECT info FROM chat_worktrees WHERE chat_id = ?", chat.id)[0].info).dir;
  await b.call("PUT", `/api/chats/${chat.id}/machine/away`, { whenAway: "server" });
  const say = (text) => b.call("POST", `/api/chats/${chat.id}/message`, { text });
  await say("Work");
  await b.reached(1);
  await run({ ...b, id, instance, at, row, home, say, chatId: chat.id, there: b.machine.local(row().root), project: dir });
}, { both: true });
const hints = (b, word) => b.query("SELECT text FROM messages WHERE chat_id = ? AND role = 'hint'", b.chatId).filter((m) => word.test(m.text)).length;

test("a new server counts from its own start, goes on with the move, and later brings the chat back, each said once", () => withServer(async (b) => {
  const seen = commit(b.there, "late.txt", "there\n");
  b.wire.cut();
  await b.crash({ env: NEVER });
  await waitForTruthy(() => b.at() === null, "the chat is on the server");
  await b.server.reached(1);
  assert.equal(b.server.orders().length, 1);
  assert.ok(b.server.orders()[0].text.includes("Work"), b.server.orders()[0].text);
  const oid = commit(b.home(), "here.txt", "1\n");
  await b.crash({ env: SOON });
  await b.server.reached(2); // the turn here goes on like any other
  b.wire.mend();
  b.server.open(2);
  await waitForTruthy(() => b.at() === b.instance, "the chat is back");
  assert.equal(git(b.there, "rev-parse", "HEAD"), oid);
  assert.equal(git(b.there, "rev-parse", "main"), seen);
  assert.deepEqual([hints(b, /ist weg/), hints(b, /ist wieder verbunden/), b.row().about.away], [1, 1, undefined]);
}));

test("the server ends right after the chats were to leave: the next one binds them, ends their turn there and tells them once", () => withServer(async (b) => {
  b.wire.cut();
  await b.crash({ env: NEVER });
  await waitForTruthy(() => b.at() === null && !Object.keys(b.row().about.away.owed).length, "it has left");
  await b.server.reached(1);
  // As the row stands after `depart` and before the first chat is bound.
  const { about } = b.row();
  const before = b.server.orders().length;
  b.change("UPDATE machine_copies SET about = ? WHERE id = ?", JSON.stringify({ ...about, away: { ...about.away, state: "going", owed: { [b.chatId]: { turn: true, order: "This is what you were working on; your memory may not have it:\n\nWork", work: [] } } } }), b.id);
  b.change("UPDATE chats SET instance = ? WHERE id = ?", b.instance, b.chatId);
  await b.crash({ env: NEVER });
  await waitForTruthy(() => b.at() === null && b.row().about.away.state === "here" && !Object.keys(b.row().about.away.owed).length, "the next server has done it");
  await waitForTruthy(() => b.server.orders().length > before, "and the agent goes on");
  assert.ok(b.server.orders().at(-1).text.includes("is not connected"), b.server.orders().at(-1).text);
  for (let n = 1; n <= 5; n++) b.server.open(n);
  await b.over();
}));

test("openrouter: its command there is cut off, the loop goes on here with its own memory, and there again", () => {
  const rounds = [];
  const { seen, engine } = modelOf((request) => rounds.shift() ?? (request, null));
  return withAway(async (b) => {
    const text = (n) => JSON.stringify(seen[n].messages);
    rounds.push({ tools: [bash("touch begun; sleep 600")] });
    await b.say("Work");
    await waitForTruthy(() => fs.existsSync(path.join(b.dir, "begun")), "its command runs there");
    await b.goes();
    rounds.push({ tools: [bash("pwd; echo 1 > here.txt")] }, { text: "done here" });
    b.clock.pass(AWAY_MS);
    const home = await b.onServer();
    await waitForTruthy(() => seen.length >= 3, "it has worked here");
    await b.over();
    assert.ok(text(1).includes("is not connected") && text(1).includes("was cut off"), text(1).slice(-3000));
    assert.ok(Object.values(resultsIn(seen[2])).some((r) => r.includes(fs.realpathSync(home))), "the command runs in the folder here");
    await b.comes();
    b.clock.pass(BACK_MS);
    await b.back();
    assert.equal(fs.readFileSync(path.join(b.dir, "here.txt"), "utf8"), "1\n");
    rounds.push({ tools: [bash("pwd")] });
    const n = seen.length;
    await b.say("Go on");
    await waitForTruthy(() => seen.length >= n + 2, "it has worked there");
    assert.ok(Object.values(resultsIn(seen[n + 1])).some((r) => r.includes(path.basename(b.dir))));
    await b.over();
  }, { provider: "openrouter", engine, files: { "a.txt": "1\n" } });
});
