// A chat in a copy on the machine that goes on on the server while it is away, and a server that can be killed (machine-away-restart.test.js, machine-away-killed.test.js):
//   withServer(run)   b: the bench of machine-bench.mjs and id, instance (of the copy) · at() where the chat works · row() of the copy, `about` read · home() its folder here · there, project
//   SOON · NEVER      what a server begins with: away at once, and back at once or never
//   killedWhen(step, seen)   the server is killed on the way back as soon as `seen(b, oid)`, so at this step or right behind it: what the next one finds is either way a move half done
//   hints(b, word)    how often the history says it
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";
import { commit, git, newRepo, write } from "./machine-code-bench.mjs";

export const SOON = { CBASE_MACHINE_AWAY_MS: "1", CBASE_MACHINE_BACK_MS: "1" }, NEVER = { CBASE_MACHINE_AWAY_MS: "1", CBASE_MACHINE_BACK_MS: "86400000" };
/** A chat in a copy on the machine, with "go on on the server", and a server that can be killed. */
export const withServer = (run) => withChatThere("claude", async (b) => {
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
export const hints = (b, word) => b.query("SELECT text FROM messages WHERE chat_id = ? AND role = 'hint'", b.chatId).filter((m) => word.test(m.text)).length;
export const killedWhen = (step, seen) => withServer(async (b) => {
  b.wire.cut();
  await b.crash({ env: NEVER });
  await waitForTruthy(() => b.at() === null, "the chat is on the server");
  await b.server.reached(1);
  const oid = commit(b.home(), "here.txt", "1\n");
  write(b.home(), "a.txt", "open here\n");
  b.server.open(1);
  await b.over();
  await b.crash({ env: SOON });
  b.wire.mend();
  await waitForTruthy(() => seen(b, oid), step);
  await b.crash({ env: SOON });
  await waitForTruthy(() => b.at() === b.instance && !b.row().about.away, "the chat is back");
  assert.deepEqual([git(b.there, "rev-parse", "HEAD"), git(b.there, "status", "--porcelain"), git(b.there, "for-each-ref", "--format=%(refname:short)", "refs/heads")], [oid, "M a.txt", "main"]);
  assert.equal(hints(b, /ist wieder verbunden/), 1);
  await b.say("Go on");
  await b.reached(2);
  assert.match(b.orders()[1].text, /is connected again/);
  b.open(2);
  await b.over();
});
