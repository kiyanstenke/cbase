// The contract against the real service as a program (`node machine/main.js`), with the platform of the computer the test runs on: macOS
// on a developer's Mac, Linux in the CI. The cases are in ../contract-cases.mjs; the fake machine of the backend tests runs the same.
//
// Every service gets a home of its own; nothing of the person who runs the test is read or written.
//
// SABOTAGE (each seen red): `soft` sends SIGKILL (platform/posix-common.js) → "a soft end …"; the family without its descendants →
// "a soft end …", "after a crash …"; `fresh` without the gap → "a gap closes …"; a known key starts again (service.js) → "a start with
// a known key …"; delivery from 0 instead of the named position → "after a loss …"; `#fit` drops for a run → "a run whose journal …";
// the end of a connection ends every process → "after a loss …", "without a connection …"; no hello after the first loss → "no close
// code …"; a position beyond the journal closes the channel → "a position beyond …"; `stopAll` without "lost", or before the channel is closed
// → "an orderly end …"; no lock → "a second service …"; `family` not written, or not read by `#endAll` → "after a crash a child …"; `#lives`
// without `guess`, or `#endAll` with it → "what may still live …"; `#write` without its catch, `append` without its position, `#over` without
// waiting for `pending` → "a full disk …"; no question for free room → "with too little room …"; no sum in `#fit`, or `paused` without the
// one that keeps most → "all journals together …"; `mcp` not `acked` → "what nobody reads again …"; no life sign, or silence
// passed over → "life signs …"; no mark in the environment → "after a crash its mark …"; what works in the copy not ended → "remove …"; a second copy
// of a session left → "session …"; `copyId` not asked → "place …"; the size of a file not asked → "a file larger …"; the halves not
// cleared → "a crash in the middle of a file …"; `spawn` without its catch, or no longest key → "a start that cannot be …"; an error text as long as it
// comes → "an operation this version …"; `endpointOf` for every purpose, or with the key instead of the run → "the programs of a run …"; `turns` not in `welcome` → "a turn of the server …". A case whose event never comes hangs
// instead of failing: the gate ends the suite and names it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { CHANNEL_CASES, MEANING_CASES, runCase } from "../contract-cases.mjs";
import * as protocol from "../protocol.js";

const MAIN = fileURLToPath(new URL("../main.js", import.meta.url));
const FULL_DISK = new URL("full-disk.mjs", import.meta.url).href;

async function startMachine({ url, limits }) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-")));
  const full = path.join(home, "full-disk");
  let child;
  let over;
  const service = () => {
    const env = { ...process.env, HOME: home, USERPROFILE: home, ZDOTDIR: home, ANTHROPIC_API_KEY: "placeholder", CLAUDE_CONFIG_DIR: home, CBASE_TEST_FULL_DISK: full };
    for (const n of ["XDG_DATA_HOME", "XDG_STATE_HOME", "NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[n];
    const started = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "--import", FULL_DISK, MAIN, "--channel", url, "--limits", JSON.stringify(limits)], { env, stdio: ["ignore", "inherit", "inherit"] });
    return [started, new Promise((r) => started.once("exit", r))];
  };
  const run = () => { [child, over] = service(); };
  run();
  return {
    // The start time of a process is noted a moment after its start; a crash in between leaves it to the person (state "unknown").
    noted: async (ch, children = 0) => {
      const dir = path.join(home, fs.readdirSync(home, { recursive: true }).find((n) => path.basename(n) === "run"));
      const read = () => fs.readdirSync(dir).map((n) => { try { return JSON.parse(fs.readFileSync(path.join(dir, n, "about.json"), "utf8")); } catch { return null; } }).find((a) => a?.ch === ch);
      for (let a = read(); !a?.startedAt || (a.family || []).length < children; a = read()) await new Promise((r) => setImmediate(r));
    },
    crash: async ({ between = () => {}, limits: other = {} } = {}) => { child.kill("SIGKILL"); await over; await between(); Object.assign(limits, other); run(); },
    restart: async () => { child.kill("SIGTERM"); await over; run(); },
    second: () => service()[1],
    fullDisk: async (on) => { if (on) fs.writeFileSync(full, ""); else fs.rmSync(full); },
    close: async () => { child.kill("SIGTERM"); await over; fs.rmSync(home, { recursive: true, force: true }); },
  };
}

test("the real service keeps the contract", { concurrency: 4 }, async (t) => {
  await Promise.all(CHANNEL_CASES.map((c) => t.test(c.name, () => runCase(c, { WebSocketServer, startMachine }))));
});
for (const c of MEANING_CASES) test(c.name, () => c.run(protocol));
