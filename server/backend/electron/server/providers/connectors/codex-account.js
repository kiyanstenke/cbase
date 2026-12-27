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
//
// SEVERAL ACCOUNTS (../accounts.js): one mark each. A further account's login is read from its own folder and nowhere else, without
// following what a container may have put there (../account-folders.js readLogin). All of them write into the ONE folder of sessions, so
// when one is removed the time before that says nothing about the first one either (`codexAccountBegins`).
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { loginFile as furtherLogin, readLogin, usableLoginFolder } from "../account-folders.js";

const FIRST = "codex";
const short = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);

function claimsOf(idToken) {
  try { return JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8")) || {}; } catch { return {}; }
}
function markOf(auth) {
  const workspace = String(auth?.tokens?.account_id || "");
  const person = String(claimsOf(auth?.tokens?.id_token).sub || "");
  if (workspace || person) return short(`account:${workspace}/${person}`);
  return auth?.OPENAI_API_KEY ? short(`key:${auth.OPENAI_API_KEY}`) : "";
}

const loginFile = () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "auth.json");
/** The mark of the login in `file`: "" without one, null when the file cannot be read. */
export function codexAccountMark(file = loginFile()) {
  let auth;
  try { auth = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return e?.code === "ENOENT" ? "" : null; }
  return markOf(auth);
}
/** What the login of an account says about its owner: `{ address, plan, who }`, "" for what it does not say (an API key says nothing). `who` stands for this
 *  person in this workspace, and only where the login names both. */
export function codexIdentity(account = FIRST) {
  let auth = null;
  try { auth = account === FIRST ? JSON.parse(fs.readFileSync(loginFile(), "utf8")) : readLogin(account); } catch { /* signed out */ }
  const says = claimsOf(auth?.tokens?.id_token);
  return { address: String(says.email || ""), plan: String(says["https://api.openai.com/auth"]?.chatgpt_plan_type || ""), who: auth?.tokens?.account_id && says.sub ? markOf(auth) : "" };
}
/** The mark of a further account. */
function furtherMark(account) {
  const auth = readLogin(account);
  if (auth) return markOf(auth);
  if (!usableLoginFolder(account)) return "";
  return fs.lstatSync(furtherLogin(account), { throwIfNoEntry: false }) ? null : "";
}

// Where the last mark survives a restart, per account (providers/index.js puts the settings in; without it: only this process).
const NOWHERE = { read: () => null, write: () => {} };
let memory = NOWHERE;
const last = new Map(); // account → { file, mark, since }
export function setCodexAccountMemory(m) { memory = m || NOWHERE; last.clear(); }
function keep(account, state) {
  last.set(account, state);
  try { memory.write(state, account); } catch { /* applies in this process */ }
  return state;
}

/** → { mark, since }: who is signed in to this account now, and from when on (ms) measurements belong to it. */
export function codexAccountNow(now = Date.now(), account = FIRST) {
  if (!last.has(account)) {
    try { const kept = memory.read(account); if (typeof kept?.mark === "string") last.set(account, { file: String(kept.file || ""), mark: kept.mark, since: Number(kept.since) || 0 }); } catch { /* none kept */ }
  }
  const file = account === FIRST ? loginFile() : furtherLogin(account) || "";
  const before = last.get(account)?.file === file ? last.get(account) : null;
  const mark = (account === FIRST ? codexAccountMark(file) : furtherMark(account)) ?? before?.mark ?? "";
  if (before?.mark === mark) return before;
  return keep(account, { file, mark, since: before ? now : 0 });
}

/** Another account was removed: what stands in the rollouts up to now may be its, nothing of it counts for the first one. */
export const codexAccountBegins = (now = Date.now()) => { keep(FIRST, { ...codexAccountNow(now), since: now }); };
/** A further account goes. */
export function forgetCodexAccount(account) { keep(account, null); last.delete(account); }
