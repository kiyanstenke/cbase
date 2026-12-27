// The bench of the desk behind the window for connected machines (client/machine/desk.js): the real gateway, the real program of the service with the dummy of the
// signed starter (machine/test/), a throwaway home, and the package as a server would offer it. Replaced is what only a signed app has: who signed what.
// Nothing here reaches the system: no autostart, no question on the screen, no key of the system. Not a test file.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { came, withMachine } from "../../machine/test/bench.mjs";
import { withGateway } from "../../server/gateway/machine-bench.mjs";
import { createDesk } from "../machine/desk.js";
import { loadParts } from "../machine/parts.js";

const MAIN = fileURLToPath(new URL("../../machine/main.js", import.meta.url));
export const VERSION = JSON.parse(fs.readFileSync(new URL("../../machine/package.json", import.meta.url), "utf8")).version;
/** The desk drives the program where a package can lie at all; what does not need one is tested everywhere (machine-program.test.mjs). */
export const onlyMac = { skip: process.platform !== "darwin" && "there is a package for macOS alone" };
export const PLACES = [{ id: "ws", name: "Team", projects: [{ id: "project-1", name: "Shop" }, { id: "project-2", name: "Site" }] }];

/** Lays the package down that the gateway offers: the real program, started by a script in place of the signed one. */
export function offer(m, packages, { version = VERSION, target = `${process.platform}-${process.arch}` } = {}) {
  const root = fs.mkdtempSync(path.join(m.home, "pack-")), app = path.join(root, "cbase Machine.app", "Contents");
  for (const d of ["MacOS", "Resources/service"]) fs.mkdirSync(path.join(app, d), { recursive: true });
  fs.writeFileSync(path.join(app, "Resources", "service", "package.json"), JSON.stringify({ version }));
  fs.writeFileSync(path.join(app, "MacOS", "cbase-machine"), `#!/bin/sh
echo "$@" >> "${m.home}/commands"
export ZDOTDIR="${m.home}" CBASE_MACHINE_STARTER="${m.home}/starter" CBASE_FAKE_STARTER="${m.home}"
exec "${process.execPath}" --disable-warning=ExperimentalWarning "${MAIN}" "$@"
`, { mode: 0o755 });
  const bytes = execFileSync("tar", ["-czf", "-", "-C", root, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  fs.mkdirSync(packages, { recursive: true });
  fs.writeFileSync(path.join(packages, `${target}.tar.gz`), bytes);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  fs.writeFileSync(path.join(packages, `${target}.json`), JSON.stringify({ version, sha256, size: bytes.length }));
  fs.rmSync(root, { recursive: true, force: true });
  return { version, sha256, size: bytes.length };
}

/** `run(h)`: the desk of an app that stands at the gateway, signed in as ada. */
export const withDesk = (run, more = {}) => withGateway(({ gw, as, other, known, packages }) => withMachine(async (m) => {
  const parts = await loadParts();
  const h = {
    m, gw, as, other, known, packages, base: gw.base, who: as, signer: "ABCDE12345", signed: true, account: "ada", places: PLACES, change: {}, platform: {}, events: [], opened: [], asked: [], beforeRequest: null,
    commands: () => { try { return fs.readFileSync(path.join(m.home, "commands"), "utf8").trim().split("\n"); } catch { return []; } },
    /** What of a service lies in this home. */
    left: () => { try { return fs.readdirSync(m.paths.service).sort(); } catch { return null; } },
    says: (text) => fs.writeFileSync(path.join(m.home, "confirm.txt"), text),
    verbs: () => m.starter().map((c) => (c.verb === "autostart" ? `autostart ${c.args[0]}` : c.verb)),
    /** The system starts the service once it was told to: the dummy of the starter only notes that. */
    system: () => came(() => h.verbs().includes("autostart on")).then(() => { m.run(); }),
  };
  /** The machine connects and its service runs, without the desk: on every system, and with nothing of a package lying there. */
  h.byHand = async () => { const { pairing, secret } = (await h.as("POST", "/gw/machines/pairings", {})).json; await h.m.connect({ url: h.gw.base, pairing, secret }); m.run(); await came(() => { try { return m.state().begun; } catch { return false; } }); await m.ask({ do: "status" }); };
  const app = (more = {}) => createDesk({
    parts: async () => ({ ...parts, ...h.change, platform: { ...parts.platform, signer: async () => h.signer, verifyPackage: async () => h.signed, ...h.platform } }), account: async () => h.account, ...more,
    home: m.home, ownApp: "/nowhere/cbase", server: () => h.base, fetch: (...a) => fetch(...a),
    request: async (method, target, body) => {
      h.asked.push([method, target, body]);
      await h.beforeRequest?.(method, target);
      if (target === "/api/workspaces") return { status: 200, json: h.places };
      const { status, json } = await h.who(method, target, body);
      return { status, json };
    },
    emit: (event, data) => { h.events.push([event, data]); h.onEvent?.(event, data); }, openFolder: (f) => h.opened.push(f), pause: () => new Promise((r) => { setImmediate(r); }),
  });
  h.desk = app();
  /** The app was ended and started again. */
  h.again = (more) => { h.desk = app(more); return h.desk; };
  /** Connected, with the service running. */
  h.connected = async () => { offer(m, packages); await h.desk.call("look"); const over = h.desk.call("connect"); await h.system(); return over; };
  try { await run(h); } finally { await h.desk.drop(); }
}, { paired: false, at: { url: gw.base }, limits: { reportMs: 30 }, ...more }));
