// The files of the chats that survive their project. Deleting a project keeps its chats (without a project), but with `purge` the runtime
// folder `<data>/projects/<pid>/` goes — and with it everything the chats left there: attachments, outputs (output files of subagents,
// scripts and results of dynamic workflows, monitor logs, reports), the scratch folder, the browser profiles with their logins. So before
// anything is removed, all of it is COPIED to the flat place, where every reader finds it (runs/runtime-location.js). The CLI sessions
// go their own way (runs/session-location.js). Caller: projectbox/erase.js.
//
//   keepChatFiles(projectId) → { chats: [{ chatId, relocated: [{ field, from, destination }] }], leftOut: [path], undo() }
//     COMPLETE OR NOT AT ALL: if one file cannot be read or written, it takes back what it created and throws with the path and the
//     reason — the caller then removes nothing. `undo()` does the same afterwards (another step failed).
//     Which chats: every chat with a row whose files lie here, whatever project it is in now (a chat that left the project moves its
//     files only with its next turn). From the flat place that turn takes them on (bringAlongChat). Files of a chat without a row are
//     leftovers and go with the folder.
//     Not copied: the MCP and Playwright configurations (written anew by every run), caches and lock files in the browser profiles.
//     Links, FIFOs and devices never move (as in runs/runtime-write.js: a link from a runtime folder must not land where B writes
//     without a check) — `leftOut` names them.
//     If a file already lies at the flat place, the younger one wins, on a tie the one there.
//
// ONLY WHEN NO CONTAINER OF THE PROJECT RUNS any more: then nobody changes the tree under the walk, and plain path calls that do not
// block the event loop are safe; no container ever mounts the flat place. The parts of the way in (`attachments`, the chat folder) are
// checked with lstat: a link the container once put there is not followed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { locationFor } from "./runtime-location.js";
import { SKIP_WHEN_CLONING } from "../browser-profiles.js";

const { promises: fsp, constants } = fs;
const PROFILE = /^chat-(.+?)(?:-agent-.+)?$/;
const own = (name) => name;
const ofProfile = (name) => (name.includes("-outerloop-") ? null : PROFILE.exec(name)?.[1] ?? null);
// Field of the location → the chat an entry belongs to (null: nobody's), and what is left out inside.
const FIELDS = [
  ["attachments", own], ["outputs", own], ["scratch", own],
  ["browserProfiles", ofProfile, SKIP_WHEN_CLONING], ["playwrightProfiles", ofProfile, SKIP_WHEN_CLONING],
];

const lstat = async (p) => { try { return await fsp.lstat(p); } catch (e) { if (e?.code === "ENOENT") return null; throw e; } };
const failed = (from, e) => (e?.from ? e : Object.assign(new Error(T`${from} could not be copied (${e?.code || e?.message || e})`), { from }));

async function copyFile(from, to, created) {
  const q = await fsp.lstat(from);
  const z = await lstat(to);
  if (z && !z.isFile()) throw Object.assign(new Error("not a file at the target"), { code: "EEXIST" });
  if (z && z.mtimeMs >= q.mtimeMs) return;
  const tmp = `${to}.keep-${crypto.randomBytes(6).toString("hex")}`;
  try {
    await fsp.copyFile(from, tmp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    await fsp.utimes(tmp, q.atimeMs / 1000, q.mtimeMs / 1000);
    await fsp.rename(tmp, to);
  } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  if (!z) created.push(to);
}

async function copyTree(from, to, { skip, created, leftOut }) {
  try {
    const z = await lstat(to);
    if (z && !z.isDirectory()) throw Object.assign(new Error("not a folder at the target"), { code: "EEXIST" });
    if (!z) { await fsp.mkdir(to); created.push(to); }
    for (const e of await fsp.readdir(from, { withFileTypes: true })) {
      if (skip?.has(e.name)) continue;
      const a = path.join(from, e.name), b = path.join(to, e.name);
      if (e.isDirectory()) await copyTree(a, b, { skip, created, leftOut });
      else if (e.isFile()) { try { await copyFile(a, b, created); } catch (err) { throw failed(a, err); } }
      else leftOut.push(a);
    }
  } catch (e) { throw failed(from, e); }
}

export async function keepChatFiles(projectId) {
  const here = locationFor({ projectId, converted: true });
  const flat = locationFor({});
  const created = [];
  const leftOut = [];
  const byChat = new Map();
  // Only what this call created, in reverse; a folder something else has been put into since stays.
  const undo = async () => { for (const p of created.splice(0).reverse()) await fsp.unlink(p).catch(() => fsp.rmdir(p)).catch(() => {}); };
  try {
    for (const [field, chatOf, skip] of FIELDS) {
      const st = await lstat(here[field]).catch((e) => { throw failed(here[field], e); });
      if (!st) continue;
      if (!st.isDirectory()) { leftOut.push(here[field]); continue; }
      const entries = await fsp.readdir(here[field], { withFileTypes: true }).catch((e) => { throw failed(here[field], e); });
      for (const e of entries) {
        const chatId = chatOf(e.name);
        if (!chatId || !store.getChat(chatId)) continue;
        const from = path.join(here[field], e.name), destination = path.join(flat[field], e.name);
        if (!e.isDirectory()) { if (!e.isFile()) leftOut.push(from); continue; }
        await fsp.mkdir(flat[field], { recursive: true });
        await copyTree(from, destination, { skip, created, leftOut });
        if (!byChat.has(chatId)) byChat.set(chatId, []);
        byChat.get(chatId).push({ field, from, destination });
      }
    }
  } catch (e) { await undo(); throw e; }
  return { chats: [...byChat].map(([chatId, relocated]) => ({ chatId, relocated })), leftOut, undo };
}
