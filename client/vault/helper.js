// Calls the Secure Enclave helper (client/native/vault-key.swift). Everything goes through its stdin and stdout: arguments are readable
// for every process on this Mac. It is started for one question and ends with it; the Touch ID prompt lives exactly as long.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";

const COMMANDS = ["probe", "create", "agree", "browser-key", "copy", "clear"];
/** These wait for a person. */
const PROMPTS = ["agree", "browser-key"];
export function vaultHelper(file) {
  const prompts = new Set();
  function ask(command, given = {}) {
    if (!COMMANDS.includes(command)) throw new Error(`no such command: ${command}`);
    return new Promise((resolve) => {
      if (!file || !fs.existsSync(file)) { resolve({ error: "unavailable" }); return; }
      const child = spawn(file, [command], { stdio: ["pipe", "pipe", "ignore"] });
      const parts = [];
      if (PROMPTS.includes(command)) prompts.add(child);
      child.on("error", () => { prompts.delete(child); resolve({ error: "unavailable" }); });
      child.stdin.on("error", () => { /* it ended without reading; "close" says how */ });
      child.stdout.on("data", (d) => parts.push(d));
      child.on("close", () => {
        prompts.delete(child);
        const raw = Buffer.concat(parts);
        let answer = null;
        try { answer = JSON.parse(raw.toString("utf8")); } catch { /* stopped by us, or a key file CryptoKit gives up on */ }
        for (const p of [raw, ...parts]) p.fill(0);
        resolve(answer ?? { error: child.killed ? "cancelled" : command === "agree" ? "gone" : "unavailable" });
      });
      child.stdin.end(JSON.stringify(given));
    });
  }
  return {
    /** Whether a finger can open something here: "ready" · "locked" · "unset" · "none". */
    async state() {
      const r = await ask("probe");
      return r.error || !r.secureEnclave ? "none" : r.biometry;
    },
    create: () => ask("create"),
    agree: ({ blob, publicKey, reason }) => ask("agree", { blob, publicKey, reason }),
    /** What `browser` locks its passwords and cookies with, `{ key }`. The helper itself asks the person, and after that macOS does. */
    browserKey: ({ browser, lang }) => ask("browser-key", { browser, lang }),
    copy: (text) => ask("copy", { text }),
    clear: (change) => ask("clear", { change }),
    /** The app ends: there is no time left to wait for. */
    clearNow(change) { if (file && fs.existsSync(file)) spawnSync(file, ["clear"], { input: JSON.stringify({ change }), stdio: ["pipe", "ignore", "ignore"], timeout: 2_000 }); },
    /** Takes an open question to the person off the screen. */
    stop() { for (const c of prompts) c.kill(); },
  };
}

export const COPY_MS = 60_000;
/** What was copied from the vault is taken off the clipboard after a minute, unless something else was copied since. One for the app: the
 *  minute goes on when the window closes, and `quit` ends it when the app does. */
export function vaultClipboard(helper, { later = setTimeout, stop = clearTimeout, now = Date.now } = {}) {
  let last = null; // { change, timer, at }
  let busy = 0, stuck = false; // copies and clearings under way; the last clearing did not work
  const during = async (work) => { busy++; try { return await work; } finally { busy--; } };
  async function clear() {
    const { change, timer } = last;
    stop(timer);
    last = null;
    stuck = !!(await during(helper.clear(change)))?.error;
  }
  return {
    async copy(text) {
      const { change, error } = await during(helper.copy(text));
      if (error) return false;
      stop(last?.timer);
      stuck = false;
      last = { change, at: now(), timer: later(clear, COPY_MS) };
      return true;
    },
    /** The minute goes by the clock: while the Mac slept no timer ran. */
    async wake() { if (last && now() - last.at >= COPY_MS) await clear(); },
    /** Whether something of the vault may still stand there. For so long the page of the server gets no look at the clipboard (main.js). */
    holds: () => last !== null || busy > 0 || stuck,
    quit() { if (last) { stop(last.timer); helper.clearNow(last.change); last = null; } },
  };
}
