// Where the CLIs look for a session that comes from the server. The machine calculates the place, because it depends on the real path of the
// folder here: Claude keeps `projects/<the folder as a name>/<id>.jsonl` with a folder `<id>/` beside it (long tool results), Codex
// `sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl`. The rule for the name is that of the server
// (server/backend/electron/server/runs/session-transfer.js, held together by machine/test/programs.test.mjs).
import fs from "node:fs";
import path from "node:path";
import { OpError } from "./files.js";
import { isRelative } from "./protocol.js";

const LONGEST = 200;
const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; return h; };
export function folderName(cwd) {
  const name = cwd.replace(/[^A-Za-z0-9]/g, "-");
  return name.length <= LONGEST ? name : `${name.slice(0, LONGEST)}-${Math.abs(hash(cwd)).toString(36)}`;
}
const refuse = (text) => { throw new OpError("OP_BAD", text); };
const below = (dir) => { try { return fs.readdirSync(dir, { recursive: true }).map((n) => n.split(path.sep).join("/")); } catch { return []; } };

/** The time in the id of a Codex thread (a UUID of version 7), as its files are named; any other id: now. */
function timeOf(sid) {
  const ms = /^[0-9a-f]{8}-[0-9a-f]{4}-7/i.test(sid) ? parseInt(sid.replaceAll("-", "").slice(0, 12), 16) : Date.now();
  return new Date(ms).toISOString().slice(0, 19).replaceAll(":", "-");
}

/**
 * → { root, rel, obsolete }: `rel` below `root` is where the file goes, `obsolete` are copies elsewhere that go once it is there. With two
 * copies under foreign names Claude finds neither, and with one it goes on writing under the old name.
 */
export function sessionPlace(homes, { provider, sid, cwd, rel }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(sid)) refuse(`not the id of a session: ${sid.slice(0, 80)}`);
  if (provider === "codex") {
    if (rel !== undefined) refuse("a session of Codex is one file");
    const root = path.join(homes.CODEX_HOME, "sessions");
    const mine = below(root).filter((n) => /(^|\/)rollout-[^/]*$/.test(n) && n.endsWith(`-${sid}.jsonl`)).sort();
    const time = timeOf(sid);
    return { root, rel: mine[0] || `${time.slice(0, 10).replaceAll("-", "/")}/rollout-${time}-${sid}.jsonl`, obsolete: mine.slice(1).map((n) => path.join(root, n)) };
  }
  let real;
  try { real = fs.realpathSync(cwd); } catch { throw new OpError("CWD_MISSING", `no such folder: ${cwd}`); }
  if (rel !== undefined && !isRelative(rel)) throw new OpError("PATH_FORBIDDEN", `not a relative name: ${rel}`);
  const root = path.join(homes.CLAUDE_CONFIG_DIR, "projects");
  const name = folderName(real);
  const others = rel === undefined ? below(root).filter((n) => n.endsWith(`/${sid}.jsonl`) && n.split("/").length === 2 && !n.startsWith(`${name}/`)) : [];
  return { root, rel: `${name}/${rel === undefined ? `${sid}.jsonl` : `${sid}/${rel}`}`, obsolete: others.flatMap((n) => [path.join(root, n), path.join(root, n.slice(0, -".jsonl".length))]) };
}
