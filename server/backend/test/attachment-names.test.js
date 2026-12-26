// The names of attachments (runtime/http.js uploadName, safeFileName, storedFileName), over the real routes with a scripted CLI.
//   (1) the person's own name comes back and stands in the message, in every script; the stored file keeps its letters and its extension, however long the name
//   (2) whatever was stored is found again, by the message, the download and the start of a workflow; also a file an older version stored
//   (3) no name leads out of the folder of the chat
//   (4) an attachment that is not there any more is said, and nothing is sent without it
//
// Sabotages, each seen red: the Latin letters alone, no NFC, the cut at 120 characters ⇒ (1); safeFileName for reading ⇒ (2); storedFileName without the basename ⇒ (3);
// `continue` in place of the refusal, in either route ⇒ (4).
//
// Run:  node --test --test-reporter=tap server/backend/test/attachment-names.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { attachmentLocation } from "../electron/server/runs/runtime-location.js";
import * as store from "../electron/server/store.js";
import { json, makeChat, makeWorkspace, ok, waitFor, withServer } from "./server-harness.mjs";

const upload = (base, chat, name, bytes = "content") => ok(`${base}/api/chats/${chat.id}/attachments?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: bytes });
const world = (fn) => withServer(async (b) => {
  const ws = await makeWorkspace(b.base, "AN", b.wsPath), chat = await makeChat(b.base, ws.id);
  const say = (text, attachments, chatId = chat.id) => json(`${b.base}/api/chats/${chatId}/message`, { method: "POST", body: JSON.stringify({ text, attachments }) });
  const promptOf = async (text) => (await waitFor(async () => b.turns().find((t) => t.text.includes(text)), `the turn "${text}"`)).text;
  await fn({ ...b, ws, chat, say, promptOf });
});

const CYRILLIC = "\u041e\u0442\u0447\u0451\u0442.docx", CHINESE = "\u62a5\u544a.pdf", ACCENT = "re\u0301sume\u0301.pdf"; // the last one decomposed, as a Mac stores it
const LONG = `${"The title of a paper ".repeat(12)}(final).pdf`, WIDE = `${"\u62a5".repeat(150)}.pdf`;

test("(1) (2) names in every script and of every length: shown as they are, stored with their extension, and they reach the agent", () => world(async ({ base, chat, say, promptOf }) => {
  const sent = [];
  for (const name of [CYRILLIC, CHINESE, ACCENT, LONG, WIDE, "a b (1)-x.txt"]) {
    const a = await upload(base, chat, name, `content of ${sent.length}`);
    assert.equal(a.name, name.normalize("NFC").length <= 200 ? name.normalize("NFC") : a.name, "the name is the person's");
    assert.ok(a.name.length <= 200 && a.file.endsWith(path.extname(name)), a.file);
    assert.ok(Buffer.byteLength(`${a.file}.txt`) <= 255, "room for the name on every disk");
    const down = await fetch(`${base}/api/chats/${chat.id}/attachments/${encodeURIComponent(a.file)}`);
    assert.deepEqual([down.status, await down.text()], [200, `content of ${sent.length}`], a.file);
    sent.push(a);
  }
  assert.deepEqual(sent.slice(0, 3).map((a) => a.file.replace(/^\w+-/, "")), [CYRILLIC, CHINESE, ACCENT.normalize("NFC")]);
  assert.deepEqual([sent[3].mime, sent[4].mime], ["application/pdf", "application/pdf"]);
  assert.ok(sent[0].artifactPath.endsWith(CYRILLIC), sent[0].artifactPath);
  // An older version stored up to 129 characters, and shortened to 120 when it read them.
  const old = `lx1abcde-${"x".repeat(115)}.pdfx`;
  assert.equal(old.length, 129);
  fs.writeFileSync(path.join(attachmentLocation(chat.id), old), "old");
  sent.push({ name: "old.pdf", file: old });
  assert.equal((await say("READ all of them", sent)).status, 202);
  const prompt = await promptOf("READ all of them");
  for (const a of sent) assert.ok(prompt.includes(path.join(attachmentLocation(chat.id), a.file)), `the agent hears of ${a.file}`);
  assert.deepEqual(store.messagesOf(chat.id, ["user"]).at(-1).attachments.map((a) => a.name), sent.map((a) => a.name));
}));

test("(3) no name leads out of the folder", () => world(async ({ base, root, chat, say }) => {
  fs.writeFileSync(path.join(root, "secret.txt"), "secret");
  for (const name of ["../../../secret.txt", "..\\..\\x.txt", "..", ".", "", "a\u0000b\u202e.txt", "con\ntrol.txt"]) {
    const a = await upload(base, chat, name);
    assert.equal(path.basename(a.file), a.file);
    assert.ok(fs.existsSync(path.join(attachmentLocation(chat.id), a.file)), a.file);
    assert.ok(!/[\u0000-\u001f\u202e]/.test(a.file + a.name) && a.name, JSON.stringify(a.name));
  }
  const there = path.relative(attachmentLocation(chat.id), path.join(root, "secret.txt"));
  assert.equal((await fetch(`${base}/api/chats/${chat.id}/attachments/${encodeURIComponent(there)}`)).status, 404);
  assert.equal((await fetch(`${base}/api/chats/${chat.id}/attachments/${encodeURIComponent("..")}`)).status, 404);
  assert.equal((await say("LOOK", [{ name: "secret.txt", file: there }])).status, 400);
}));

test("(4) an attachment that is gone: said, and nothing goes without it", () => world(async ({ base, ws, chat, say, turns }) => {
  const a = await upload(base, chat, "invoice.pdf");
  fs.rmSync(path.join(attachmentLocation(chat.id), a.file));
  const r = await say("PAY this", [a]);
  assert.equal(r.status, 400);
  assert.match(r.body.error, /invoice\.pdf/);
  const now = Date.now(), flow = { id: crypto.randomUUID(), workspaceId: ws.id, name: "Pay", createdAt: now, updatedAt: now };
  store.createWorkflow(flow);
  const run = await json(`${base}/api/chats/${chat.id}/workflow`, { method: "POST", body: JSON.stringify({ workflowId: flow.id, input: "PAY this", attachments: [a] }) });
  assert.deepEqual([run.status, /invoice\.pdf/.test(run.body.error)], [400, true], JSON.stringify(run.body));
  assert.deepEqual([store.messagesOf(chat.id, ["user"]).length, store.getWorkflowRun(chat.id) || null, turns().length], [0, null, 0], "nothing was stored or started");
}));
