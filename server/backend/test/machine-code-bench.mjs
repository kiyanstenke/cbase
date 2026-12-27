// The bench of the code ways (machine-code*.test.js): a project on the server with more than one repository, a chat that works there, and a machine that
// may work for its workspace. `run(b)`; b: the bench of machine-bench.mjs and
//   project             its folder on the server · ask(method, path, body) → { status, body }
//   git(dir, ...args)   → its output, trimmed; with an identity and a time of its own · write(dir, name, text)
//   commit(dir, name, text, message?) → the commit of this one file
//   go(body)            POST place of the chat: a copy on the machine · ready() waits until it stands there → { copy, dir }
//   copied(files)       one repository of these files and its copy, ready → { copy, dir, home: its commit } · back(body) · fetchNow() → { status, body }
//   dirOf(copy)         where this computer keeps the working folder of a copy
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CODE_LIMITS } from "../electron/server/machines/code-way.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

Object.assign(CODE_LIMITS, { free: 0, freeHere: 0 }); // not a question to the disk of whoever runs the tests
export const PROJECT = "5a0b";
const WHO = { GIT_AUTHOR_NAME: "P", GIT_AUTHOR_EMAIL: "p@example.invalid", GIT_COMMITTER_NAME: "P", GIT_COMMITTER_EMAIL: "p@example.invalid", GIT_AUTHOR_DATE: "@1700000000 +0000", GIT_COMMITTER_DATE: "@1700000000 +0000", GIT_CONFIG_GLOBAL: "/dev/null" };
export const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { env: { ...process.env, ...WHO }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }).trim();
export const write = (dir, name, text) => { const p = path.join(dir, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
export const read = (dir, name) => fs.readFileSync(path.join(dir, name), "utf8");
export function newRepo(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  for (const [name, text] of Object.entries(files)) write(dir, name, text);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "first");
}
/** Writes a file and commits it → its commit */
export const commit = (dir, name, text, message = name) => { write(dir, name, text); git(dir, "add", "-A", "--", name); git(dir, "commit", "-qm", message); return git(dir, "rev-parse", "HEAD"); };
/** Everything of a folder that a reader could notice: status, refs, index and the bytes of its files, `.git` aside. */
export function stateOf(dir) {
  const files = {};
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === ".git") continue; const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else files[r] = e.isSymbolicLink() ? `-> ${fs.readlinkSync(path.join(d, e.name))}` : fs.readFileSync(path.join(d, e.name), "latin1"); } };
  walk(dir, "");
  return JSON.stringify([git(dir, "status", "--porcelain=v2", "--branch", "--untracked-files=all"), git(dir, "for-each-ref", "refs/heads", "refs/tags", "refs/remotes"), git(dir, "ls-files", "-s"), files]);
}

const MODELS = { claude: "claude-haiku-4-5-20251001", codex: "gpt-5.6-sol", openrouter: "openrouter::m1" };
/** `o`: provider of the chat, and the options of withChatThere. */
export const withProject = (run, { provider = "claude", ...o } = {}) => withChatThere(provider, async (b) => {
  const ask = async (method, p, body) => {
    const r = await fetch(`${b.base}${p}`, { method, headers: { "Content-Type": "application/json", Connection: "close" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() };
  };
  await ask("PUT", "/api/machines/known", { machines: [{ id: MACHINE, name: "MacBook", platform: { os: "darwin", arch: "arm64", name: "macOS" }, version: "1", maxChats: 3, state: "ok", stopId: null, lastSeenAt: 1, createdAt: 1,
    grants: [{ grant: "g", kind: "workspace", ref: b.ws.id, name: "w", confirmed: true, approved: false }] }] });
  const project = path.join(b.root, "workspace", "shop");
  fs.mkdirSync(project, { recursive: true });
  store.addProject(b.ws.id, { id: PROJECT, name: "Shop", path: project, createdAt: 1 });
  const here = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider, model: MODELS[provider], permissionMode: "bypassPermissions" });
  store.updateChat(here.id, { title: "New cart", projectId: PROJECT });
  const now = () => store.getChat(here.id);
  const dirOf = (copy) => b.machine.local(copy.root);
  const ready = async () => {
    const copy = await waitForTruthy(() => { const c = store.listMachineCopies({ chatId: here.id }).filter((x) => x.kind === "copy").at(-1); return c && c.state !== "building" && c; }, "the copy stands or failed");
    return { copy, dir: copy.state === "ready" ? dirOf(copy) : null };
  };
  /** The copy of a project with one repository of these files, ready. */
  const copied = async (files = { "a.txt": "1\n2\n3\n4\n5\n6\n7\n8\n9\n" }) => {
    newRepo(project, files);
    const r = await ask("POST", `/api/chats/${here.id}/place`, { place: MACHINE });
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    const { copy, dir } = await ready();
    if (!dir) throw new Error(copy.error);
    return { copy, dir, home: git(project, "rev-parse", "HEAD") };
  };
  await run({
    ...b, copied, ask, project, here, now, ready, dirOf, go: (body = {}, id = here.id) => ask("POST", `/api/chats/${id}/place`, { place: MACHINE, ...body }),
    back: (body = {}) => ask("POST", `/api/chats/${here.id}/place`, { place: "server", ...body }),
    fetchNow: () => ask("POST", `/api/chats/${here.id}/machine/fetch`, {}),
    hints: () => store.listMessages(here.id).filter((m) => m.role === "hint").map((m) => m.text),
  });
}, { inProcess: true, ...o });
