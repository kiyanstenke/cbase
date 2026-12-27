// The sign-ins of Claude Code and Codex made for cbase on this machine. They lie in the folder of the service (or, by their name, in the system's own store) and belong to
// the person who connected it. They stay over a disconnect, so that whoever connects again need not sign in again — but only for the same account of the
// same server: before anybody else is connected they go (state.js `signedFor`), and where that cannot be done nobody else is connected.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { signIns } from "./checks.js";
import { Programs } from "./programs.js";
import { output } from "./run-program.js";

/** Where the CLIs of this service keep what is theirs. */
export const homesOf = (service) => ({ CLAUDE_CONFIG_DIR: path.join(service, "cli", "claude"), CODEX_HOME: path.join(service, "cli", "codex") });
const holds = (dir) => { try { return fs.readdirSync(dir).length > 0; } catch { return false; } };
export const anySignIns = (service) => Object.values(homesOf(service)).some(holds);
/** Do the ones that lie here belong to somebody else than `user` on `server`? What nobody noted belongs to nobody known. */
export const ofOthers = (service, { signedFor }, { server, user }) => anySignIns(service) && !(signedFor?.server === server && signedFor.user === user);

/** Signs both out and removes what they kept, in the folder that is locked. → are they gone? */
export async function signOut(service) {
  const homes = homesOf(service), programs = new Programs({ service });
  // An access in the person's own environment is not one of these, and would be reported as one.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([n]) => !/^(ANTHROPIC|CLAUDE|OPENAI|CODEX)_/.test(n))), ...homes };
  for (const call of [programs.call("claude", ["auth", "logout"]), programs.call("codex", ["logout"])]) if (call) await output(call[0], call.slice(1), { env });
  for (const dir of Object.values(homes)) fs.rmSync(dir, { recursive: true, force: true });
  const now = await signIns({ programs, env, cwd: service });
  for (const dir of Object.values(homes)) fs.rmSync(dir, { recursive: true, force: true }); // asking them may have made it again
  return now.claude.signedIn !== true && now.codex.signedIn !== true;
}
