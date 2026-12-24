// The files of the chats that survive their project. Deleting a project keeps its chats (without a project), but with `purge` the runtime
// folder `<data>/projects/<pid>/` goes — and with it everything the chats left there: attachments, outputs (output files of subagents,
// scripts and results of dynamic workflows, monitor logs, reports), the scratch folder, the browser profiles with their logins. So before
// anything is removed, all of it is put to the flat place, where every reader finds it (runs/runtime-location.js). The CLI sessions
// go their own way (runs/session-location.js). Caller: projectbox/erase.js.
//
//   keepChatFiles(projectId) → { chats: [{ chatId, relocated: [{ field, from, destination }] }], leftOut: [path], behind: [text],
//                                undo(), catchUp() }
//     HARD LINKS where the volume allows it, otherwise copies: the folder goes afterwards, and nobody writes the files any more. So a
//     full disk does not keep a project from being deleted — which is when someone wants the space.
//     ATTACHMENTS AND OUTPUTS complete or not at all: if one file cannot be read or written, it takes back what it created and throws
//     with the path and the reason — the caller then removes nothing. `undo()` does the same afterwards (another step failed).
//     SCRATCH AND BROWSER PROFILES as well as possible: whatever a tool put there (the data folder of a database with a foreign owner)
//     must not make a project undeletable. `behind` names what could not be kept, with the reason.
//     `catchUp()`: right before the folder goes, the same once more — what has been written since (a browser that was still open) is
//     younger and comes along. Throws like the first pass, without taking anything back.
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
const STRICT = new Set(["attachments", "outputs"]);

const lstat = async (p) => { try { return await fsp.lstat(p); } catch (e) { if (e?.code === "ENOENT") return null; throw e; } };
const failed = (from, e) => (e?.from ? e : Object.assign(new Error(T`${from} could not be copied (${e?.code || e?.message || e})`), { from }));

async function keepFile(from, to, { created, last }) {
  const q = await fsp.lstat(from);
  const z = await lstat(to);
  if (z && !z.isFile()) throw Object.assign(new Error("not a file at the target"), { code: "EEXIST" });
  if (z && z.ino === q.ino && z.dev === q.dev) return;
  // The time of a copy is only as exact as utimes sets it.
  if (z && (z.mtimeMs >= q.mtimeMs || (z.size === q.size && q.mtimeMs - z.mtimeMs < 1))) return;
  await fsp.access(from, constants.R_OK); // a link would also succeed for a file nobody can read afterwards
  const tmp = `${to}.keep-${crypto.randomBytes(6).toString("hex")}`;
  const link = () => fsp.link(from, tmp);
  const copy = async () => {
    await fsp.copyFile(from, tmp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    await fsp.utimes(tmp, q.atimeMs / 1000, q.mtimeMs / 1000);
  };
  try {
    // A file already there is not taken back by undo(): as long as that can happen rather a copy, a link would change with the project.
    const [first, second] = z && !last ? [copy, link] : [link, copy];
    await first().catch(async (e) => { await fsp.rm(tmp, { force: true }); await second().catch((e2) => { throw second === copy ? e2 : e; }); });
    await fsp.rename(tmp, to);
  } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  if (!z) created.push(to);
}

// `how.miss(path, error)`: throws (strict) or notes what stays behind.
async function keepTree(from, to, how) {
  try {
    const entries = await fsp.readdir(from, { withFileTypes: true });
    const z = await lstat(to);
    if (z && !z.isDirectory()) throw Object.assign(new Error("not a folder at the target"), { code: "EEXIST" });
    if (!z) { await fsp.mkdir(to); how.created.push(to); }
    for (const e of entries) {
      if (how.skip?.has(e.name)) continue;
      const a = path.join(from, e.name), b = path.join(to, e.name);
      if (e.isDirectory()) await keepTree(a, b, how);
      else if (e.isFile()) { try { await keepFile(a, b, how); } catch (err) { how.miss(a, err); } }
      else how.leftOut.add(a);
    }
  } catch (e) { how.miss(from, e); }
}

export async function keepChatFiles(projectId) {
  const here = locationFor({ projectId, converted: true });
  const flat = locationFor({});
  const created = [];
  const leftOut = new Set();
  const behind = new Map(); // path → reason
  const byChat = new Map();
  // Only what this call created, in reverse; a folder something else has been put into since stays.
  const undo = async () => { for (const p of created.splice(0).reverse()) await fsp.unlink(p).catch(() => fsp.rmdir(p)).catch(() => {}); };
  const pass = async (last) => {
    behind.clear();
    for (const [field, chatOf, skip] of FIELDS) {
      const miss = (p, e) => { const f = failed(p, e); if (STRICT.has(field)) throw f; behind.set(f.from, f.message); };
      let entries;
      try {
        const st = await lstat(here[field]);
        if (!st) continue;
        if (!st.isDirectory()) { leftOut.add(here[field]); continue; }
        entries = await fsp.readdir(here[field], { withFileTypes: true });
        await fsp.mkdir(flat[field], { recursive: true });
      } catch (e) { miss(here[field], e); continue; }
      for (const e of entries) {
        const chatId = chatOf(e.name);
        if (!chatId || !store.getChat(chatId)) continue;
        const from = path.join(here[field], e.name), destination = path.join(flat[field], e.name);
        if (!e.isDirectory()) { if (!e.isFile()) leftOut.add(from); continue; }
        await keepTree(from, destination, { skip, created, leftOut, miss, last });
        if (!byChat.has(chatId)) byChat.set(chatId, new Map());
        byChat.get(chatId).set(from, { field, from, destination });
      }
    }
  };
  try { await pass(false); } catch (e) { await undo(); throw e; }
  return {
    get chats() { return [...byChat].map(([chatId, m]) => ({ chatId, relocated: [...m.values()] })); },
    get leftOut() { return [...leftOut]; },
    get behind() { return [...behind.values()]; },
    undo, catchUp: () => pass(true),
  };
}
