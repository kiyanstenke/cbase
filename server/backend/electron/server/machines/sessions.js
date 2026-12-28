// The session of a chat between this server and a machine. The CLI there writes it; here lies a mirror per machine — a CLI home like any other
// (runs/session-location.js `sessionHomes`), so a chat that comes back finds its session by the same rule as everywhere: the newest copy counts.
//   laySession(inst, { provider, sid }, pushing)   before a turn there: if the newest copy lies elsewhere, it goes to the machine and into the mirror
//   bringSession(inst, provider, sid)              what the CLI there wrote since, into the mirror
// A copy that came from the machine is as old as its arrival here, never as the clock of the machine says.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { machineMirror, sessionHomes } from "../runs/session-location.js";
import { claudeCopies, codexCopies, pullClaudeSession, pullCodexRollout, sessionSlug } from "../runs/session-transfer.js";
import { laySessionThere } from "./channel.js";
import { filesFrom } from "./program-there.js";

const TAIL = 4096; // there/belongings.cjs reads as much
function tailOf(file, end) {
  const bytes = Buffer.alloc(Math.min(TAIL, end));
  const fd = fs.openSync(file, "r");
  try { fs.readSync(fd, bytes, 0, bytes.length, end - bytes.length); } finally { fs.closeSync(fd); }
  return crypto.createHash("sha256").update(bytes).digest("hex");
}
const filesBelow = (dir) => (dir && fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/")) : []);

const inMirror = (home, provider, sid) => (provider === "claude" ? claudeCopies(sid, [home]) : codexCopies(sid, [home])).sort((a, b) => b.mtimeMs - a.mtimeMs)[0] || null;

/** `unsure`: an earlier handover may not have arrived whole. → did something go? */
export async function laySession(inst, { provider, sid }, { unsure = false, begins = () => {} } = {}) {
  const home = machineMirror(inst.machineId, provider);
  const { claude, codex } = sessionHomes();
  const pulled = provider === "claude" ? pullClaudeSession({ sid, destination: home, cwd: inst.root, sources: claude }) : pullCodexRollout({ threadId: sid, destination: home, sources: codex });
  if (pulled.status === "missing" || (pulled.status === "present" && !unsure)) return false;
  begins();
  const lay = (file, rel) => laySessionThere(inst.machineId, { provider, sid, cwd: inst.root, ...(rel ? { rel } : {}) }, fs.readFileSync(file));
  const folder = provider === "claude" ? path.join(path.dirname(pulled.target), sid) : null;
  for (const rel of filesBelow(folder)) await lay(path.join(folder, ...rel.split("/")), rel);
  await lay(pulled.target); // last: with it older copies there go
  return true;
}

const ROLLOUT = /^\d{4}\/\d\d\/\d\d\/rollout-[A-Za-z0-9.:_-]+\.jsonl$/;
const relative = (rel) => rel.split("/").every((p) => p && p !== "." && p !== ".." && !p.includes("\\") && !p.includes("\0"));

/** `wanted()` false: a turn has begun elsewhere meanwhile, and nothing that still comes is written. */
export async function bringSession(inst, provider, sid, wanted = () => true) {
  const home = machineMirror(inst.machineId, provider);
  const copy = inMirror(home, provider, sid);
  const own = provider === "claude" ? copy?.file ?? path.join(home, "projects", sessionSlug(inst.root), `${sid}.jsonl`) : null;
  const folder = own && path.join(path.dirname(own), sid);
  const placeOf = (rel) => {
    if (provider === "codex") {
      if (!ROLLOUT.test(rel) || !rel.endsWith(`-${sid}.jsonl`)) throw new Error(`not a session file: ${String(rel).slice(0, 200)}`);
      return path.join(home, "sessions", rel);
    }
    if (rel === "") return own;
    if (!relative(rel)) throw new Error(`not a file of a session: ${String(rel).slice(0, 200)}`);
    return path.join(folder, ...rel.split("/"));
  };
  const had = provider === "codex" ? (copy ? [[path.relative(path.join(home, "sessions"), copy.file).split(path.sep).join("/"), copy.file]] : [])
    : [...(copy ? [["", own]] : []), ...filesBelow(folder).map((rel) => [rel, path.join(folder, ...rel.split("/"))])];
  const have = had.map(([rel, file]) => { const { size } = fs.statSync(file); return [rel, size, tailOf(file, size)]; });
  const { short } = await filesFrom(inst, { do: "session", provider, sid, have }, {
    begin(f) {
      if (!wanted()) return null;
      const file = placeOf(f.rel);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      return `${file}.part`;
    },
    each(f, part) {
      if (!wanted()) { fs.rmSync(part, { force: true }); return; }
      const file = placeOf(f.rel);
      if (!f.from) { fs.renameSync(part, file); return; }
      fs.appendFileSync(file, fs.readFileSync(part));
      fs.rmSync(part, { force: true });
    },
  });
  if (short) throw new Error(`the session ${sid} changed while it was read`);
}
