// A chat that works on a connected machine and the team (chats/team.js, chats/child-chats.js `sibling` and `project`, machines/child-place.js `asks`).
//   (1) at every provider: it comes into a team, starts a chat beside itself, reports what it made there, and is taken out: its folder there stays as it is
//   (2) at every provider: a machine the project of the child may use and that of the starter may not: the person is asked, in a chat that runs without asking too, every time;
//       after a no there is no child. The card says which chat, which project, which machine. Beside itself too, and with a folder it is ONE card
//   (3) a starter that may use the machine itself asks nobody
// Counter-tests (sabotage ⇒ red): `asks` never set => (2); set always => (3); the project left out of the card of a folder => (2)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { readMessage, isMessage } from "../electron/server/runs/message-marker.js";
import { openRequests } from "../electron/server/runs/permissions.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { NOTHING, PROVIDERS, grantOf, knows, machineRow, withParent } from "./machine-child-bench.mjs";
import { commit, newRepo, write } from "./machine-code-bench.mjs";

const got = (id) => store.messagesOf(id, ["user"]).filter((m) => isMessage(m.text)).map((m) => readMessage(m.text));
for (const p of PROVIDERS) test(`(1) ${p}: a chat on a machine comes into a team, starts one beside itself, reports its work`, () => withParent(p, async (b) => {
  const lead = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  store.updateChat(lead.id, { title: "Lead", projectId: b.now().projectId });
  store.addMessage(lead.id, "user", "x");
  const { dir, copy } = await b.copied({ "a.txt": "1\n" });
  write(dir, "open.txt", "open\n");
  const r = await b.ask("PUT", `/api/chats/${b.here.id}/parent`, { parentId: lead.id, role: "ROLE-R" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([b.now().instance, b.now().parentChatId, fs.existsSync(path.join(dir, "open.txt"))], [`machine-${copy.id}`, lead.id, true]);
  const said = await b.wants({ sibling: true, title: "Beside" }, b);
  assert.ok(!said.isError, said.text);
  const beside = store.childChatIds(lead.id).map((x) => store.getChat(x)).find((c) => c.id !== b.here.id);
  assert.equal(beside.parentChatId, lead.id);
  assert.equal(beside.instance, b.now().instance, "it works where the starter works");
  await waitForTruthy(() => got(lead.id).some((m) => m.text.includes("New cart")), "the parent hears of it");
  await b.rest();
  commit(dir, "a.txt", "2\n");
  const rep = await b.wants({ action: "report", state: "done", text: "MACHINE-RESULT" }, b);
  assert.ok(!rep.isError, rep.text);
  await b.rest();
  await waitForTruthy(() => got(lead.id).some((m) => m.text.includes("MACHINE-RESULT")), "the report");
  assert.equal(got(lead.id).filter((m) => m.text.includes("MACHINE-RESULT")).length, 1);
  await b.rest();
  assert.equal((await b.ask("PUT", `/api/chats/${b.here.id}/parent`, { parentId: null })).status, 200);
  assert.deepEqual([b.now().instance, fs.existsSync(path.join(dir, "open.txt"))], [`machine-${copy.id}`, true]);
  await b.rest();
}));

const books = (b) => { const at = path.join(b.root, "workspace", "books"); fs.mkdirSync(at, { recursive: true }); newRepo(at, { "book.txt": "book\n" }); store.addProject(b.ws.id, { id: "b00c5000", name: "Books", path: at, createdAt: 2 }); };
/** What the person reads on the card that stands there. */
const cardText = async (b) => { await b.card(); return JSON.parse(store.messagesOf(b.here.id, ["approval"]).at(-1).text).description; };
const onlyBooks = (b) => knows(b, machineRow(b, MACHINE, "MacBook", { grants: [grantOf(b, { kind: "project", ref: "b00c5000", name: "p" })] }));

for (const p of PROVIDERS) test(`(2) ${p}: through the project of the child onto a machine the own project may not use: only with a word of the person`, () => withParent(p, async (b) => {
  newRepo(b.project, { "a.txt": "1\n" }); books(b); await onlyBooks(b);
  const wish = { task: "Look", title: "Reader", wake: "never", machine: "MacBook", project: "Books" };
  let answer = b.wants(wish);
  const card = await cardText(b);
  for (const word of ["Reader", "Books", "MacBook"]) assert.ok(card.includes(word), card);
  assert.deepEqual(b.children(), []);
  await b.decide("deny");
  const no = await answer;
  assert.ok(/may not use "MacBook".*did not allow it/.test(no.text), no.text);
  assert.deepEqual(b.left().children, NOTHING.children);
  await b.rest();
  answer = b.wants(wish);
  await b.decide("allow");
  const yes = await answer;
  assert.ok(!yes.isError, yes.text);
  assert.deepEqual([b.children().length, b.children()[0].projectId], [1, "b00c5000"]);
  await b.rest();
}));

test("(2) beside itself, with a folder, and behind a card nobody waits for any more", () => withParent("claude", async (b) => {
  newRepo(b.project, { "a.txt": "1\n" }); books(b); await onlyBooks(b);
  const lead = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  store.addMessage(lead.id, "user", "x");
  assert.equal((await b.ask("PUT", `/api/chats/${b.here.id}/parent`, { parentId: lead.id })).status, 200);
  let answer = b.wants({ task: "x", title: "Beside", machine: "MacBook", project: "Books", sibling: true });
  await b.card();
  assert.deepEqual(store.childChatIds(lead.id), [b.here.id]);
  await b.decide("allow");
  assert.ok(!(await answer).isError);
  assert.equal(store.childChatIds(lead.id).length, 2);
  await b.rest();
  const { folder } = b.notes();
  answer = b.wants({ task: "x", title: "There", wake: "never", machine: "MacBook", folder, project: "Books" });
  const card = await cardText(b);
  assert.ok(card.includes(folder) && card.includes("There") && card.includes("Books"), card);
  await b.decide("allow");
  assert.ok(!(await answer).isError);
  assert.deepEqual([openRequests(b.here.id).length, b.children().length], [0, 1], "one card");
  await b.rest();
  answer = b.asks({ task: "x", title: "Never", wake: "never", machine: "MacBook", project: "Books" });
  await b.card();
  await onlyBooksGone(b);
  await b.decide("allow");
  await b.rest();
  assert.equal(b.children().length, 1, "the project may not use the machine any more: asked again behind the card");
}));
const onlyBooksGone = (b) => knows(b, machineRow(b, MACHINE, "MacBook", { grants: [] }));

test("(3) whose own project may use the machine asks nobody", () => withParent("claude", async (b) => {
  newRepo(b.project, { "a.txt": "1\n" }); books(b);
  const said = await b.wants({ task: "x", title: "Reader", wake: "never", machine: "MacBook", project: "Books" });
  assert.ok(!said.isError, said.text);
  assert.deepEqual([openRequests(b.here.id).length, b.children().length], [0, 1]);
  await b.rest();
}));
