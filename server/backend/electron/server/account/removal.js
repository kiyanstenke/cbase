// What of an account goes behind its row: its login and its folders. Two ways for the login:
//   signOut     the CLI's own logout, which revokes it at the provider: for the removal by its person (accounts-routes.js, which says why the row goes first)
//   dropLogin   deleted on this computer alone: for a sign-in that is refused (sign-in.js, which says why the provider must not hear of it)
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { DIRS } from "../app-state.js";
import { readLogin, removeAccountFolders, usableLoginFolder } from "../providers/account-folders.js";
import { accountProvider, isFirstAccount } from "../providers/accounts.js";
import { cleanCodexEnv, codexBin } from "../providers/connectors/codex.js";
import { forgetCodexAccount } from "../providers/connectors/codex-account.js";
import { codexHome, removeCodexHomes, removeLoginFile } from "../providers/connectors/codex-home.js";
import { forgetCodexLimits } from "../providers/connectors/codex-limits.js";
import { healOwnCodexLogin } from "../providers/connectors/codex-login.js";
import { forgetAccountKind } from "../providers/index.js";
import { claudeAuth, dropClaudeLogin } from "./usage.js";

/** `codex logout`; `{ ok, output }`. */
export const signOutCodex = (account) => new Promise((resolve) => {
  const first = isFirstAccount(account);
  if (!first && !usableLoginFolder(account)) return resolve({ ok: true, output: "" });
  execFile(codexBin(), ["logout"], { timeout: 15_000, ...(first ? {} : { env: cleanCodexEnv(account) }) }, (err, stdout, stderr) => {
    const output = `${stdout || ""}${stderr || ""}`.trim();
    // Of the first one `codex logout` deletes only the LINK: the shared login goes too, every project is signed out.
    try { if (first) healOwnCodexLogin(); else removeLoginFile(account); resolve({ ok: !err, output }); } catch (e) { resolve({ ok: false, output: `${output}\n${e?.message || e}`.trim() }); }
    // The remembered account kind belongs to the login that is gone. It is stored in the settings and would take two models away from the next
    // (maybe key) account for no reason. Unknown means show everything.
    forgetAccountKind("codex", account);
  });
});

/** Signs an account out with its CLI, or throws with what the CLI said. */
export async function signOut(id) {
  if (accountProvider(id) === "codex") { const { ok, output } = await signOutCodex(id); if (!ok) throw new Error(output); return; }
  const { err } = await claudeAuth(["auth", "logout"], id);
  if (err) throw err;
}

/** Deletes the login of an account here, without a CLI and so without a word to the provider. Throws when it is still there; "keychain": it stays there (usage.js). */
export async function dropLogin(id) {
  if (!isFirstAccount(id)) removeLoginFile(id);
  if (accountProvider(id) === "claude") return dropClaudeLogin(id);
  fs.rmSync(path.join(codexHome(id), "auth.json"), { force: true }); // the link, or the plain file the sign-in has put in its place
  // For the first one the missing link says: signed out. The login the projects share goes with it.
  if (isFirstAccount(id) && healOwnCodexLogin() === "error") throw new Error("the login the projects share could not be deleted");
  forgetAccountKind("codex", id);
}

/** The login and the folders of a further account whose row is gone. `refused`: it was made for a sign-in that was refused. */
export async function clearAway(id, { refused = false } = {}) {
  const provider = accountProvider(id);
  const step = async (what, fn) => { try { await fn(); } catch (e) { console.error(`[accounts] ${id} is removed, but ${what} is left: ${e?.message || e}`); } };
  if (refused) await step("its login", () => dropLogin(id));
  else if (provider === "codex" || (provider === "claude" && (readLogin(id) || (process.platform === "darwin" && usableLoginFolder(id))))) await step("its login may still be valid", () => signOut(id));
  if (provider === "codex") {
    await step("a Codex home in a project", () => {
      let projects = [];
      try { projects = fs.readdirSync(path.join(DIRS.data, "projects")); } catch { /* none */ }
      const failed = removeCodexHomes(id, projects);
      if (failed.length) throw new Error(failed.join("; "));
    });
    forgetCodexAccount(id);
    forgetCodexLimits(id);
  }
  await step("a folder of its login", () => removeAccountFolders(id));
}
