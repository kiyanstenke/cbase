// Which account the Codex login belongs to — and since when. Limits are per account: a live answer or a rollout of the
// account that was signed in before says nothing about the one signed in now.
//
// The mark is read from `$CODEX_HOME/auth.json` (default `~/.codex`): the workspace (`tokens.account_id`) together with
// the person (`sub` of the id token — two people of one workspace have limits of their own), or a fingerprint of the API
// key. A renewed token keeps both, so a renewal is not a change. Without the file the mark is "" (signed out, or a login
// the CLI keeps elsewhere); a file that cannot be read says nothing and leaves the last mark standing.
//
// A rollout names no account, so the change itself is remembered (`since`): what was written before it does not count.
// The first mark ever seen in a CODEX_HOME has `since: 0` — what is there then may well belong to it.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const short = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);

function personOf(idToken) {
  try { return String(JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8")).sub || ""); } catch { return ""; }
}

const loginFile = () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "auth.json");
/** The mark of the login in `file`: "" without one, null when the file cannot be read. */
export function codexAccountMark(file = loginFile()) {
  let auth;
  try { auth = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return e?.code === "ENOENT" ? "" : null; }
  const workspace = String(auth?.tokens?.account_id || "");
  const person = personOf(auth?.tokens?.id_token);
  if (workspace || person) return short(`account:${workspace}/${person}`);
  return auth?.OPENAI_API_KEY ? short(`key:${auth.OPENAI_API_KEY}`) : "";
}

// Where the last mark survives a restart (providers/index.js puts the settings in; without it: only this process).
let memory = { read: () => null, write: () => {} };
let last = null; // { file, mark, since }
export function setCodexAccountMemory(m) { memory = m || { read: () => null, write: () => {} }; last = null; }

/** → { mark, since }: the account signed in now, and from when on (ms) measurements belong to it. */
export function codexAccountNow(now = Date.now()) {
  if (!last) {
    try { const kept = memory.read(); if (typeof kept?.mark === "string") last = { file: String(kept.file || ""), mark: kept.mark, since: Number(kept.since) || 0 }; } catch { /* none kept */ }
  }
  const file = loginFile();
  const before = last?.file === file ? last : null;
  const mark = codexAccountMark(file) ?? before?.mark ?? "";
  if (before?.mark === mark) return before;
  last = { file, mark, since: before ? now : 0 };
  try { memory.write(last); } catch { /* applies in this process */ }
  return last;
}
