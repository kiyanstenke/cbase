// The packages of the service for connected machines, as the deploy laid them down (tools/deploy) in ONE folder next to the gateway:
//   <os>-<arch>.json     { version, sha256, size }
//   <os>-<arch>.tar.gz   the signed package
//   install.sh           what the terminal runs, one function called in its last line; here it only gets its values in front
// Read on every request: a deploy lays down new ones while the gateway runs. The gateway vouches for nothing here, the machine checks the
// signature of what it gets. The one place at the server that chooses something by the operating system of a machine.
import fs from "node:fs";
import path from "node:path";

const NAME = /^([a-z0-9_]{1,16}-[a-z0-9_]{1,16})\.json$/;

export function machinePackages(dir) {
  /** `{ version, sha256, size }`, null when there is none, or none that is whole. */
  function manifest(target) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, `${target}.json`), "utf8"));
      const whole = /^\d+\.\d+\.\d+[0-9A-Za-z.+-]{0,20}$/.test(m.version) && /^[0-9a-f]{64}$/.test(m.sha256) && fs.statSync(path.join(dir, `${target}.tar.gz`)).size === m.size;
      return whole ? { version: m.version, sha256: m.sha256, size: m.size } : null;
    } catch { return null; }
  }
  const targets = () => { try { return fs.readdirSync(dir).map((f) => NAME.exec(f)?.[1]).filter((t) => t && manifest(t)).sort(); } catch { return []; } };
  return {
    targets,
    /** What the desktop app needs to load one and to say its size before: `[{ target, version, sha256, size }]`. Which one is its own it says itself. */
    offers: () => targets().map((target) => ({ target, ...manifest(target) })),
    forPlatform({ os, arch }) { const m = manifest(`${os}-${arch}`); return m && { version: m.version, sha256: m.sha256 }; },
    /** The opened file `{ fd, size }` with this checksum, or null. Opened before anything is said, so a swap in between changes nothing. */
    open(sha256) {
      const target = targets().find((t) => manifest(t).sha256 === sha256);
      try { const fd = fs.openSync(path.join(dir, `${target}.tar.gz`), "r"); return { fd, size: fs.fstatSync(fd).size }; } catch { return null; }
    },
    /** `origin`: this server, as the caller reached it. */
    script(origin) {
      const list = targets().map((t) => { const m = manifest(t); return `${t} ${m.version} ${m.sha256} ${m.size}`; });
      let install = null;
      try { install = list.length ? fs.readFileSync(path.join(dir, "install.sh"), "utf8").replace(/^#!.*\n/, "") : null; } catch { /* not laid down */ }
      return `#!/bin/sh\n# Connects this machine to cbase.\nCBASE_SERVER='${origin}'\nCBASE_PACKAGES='${list.join("\n")}'\n${install ?? NONE}`;
    },
  };
}
const NONE = `cbase_machine() {
  echo "$CBASE_SERVER has no package for connecting machines yet. Nothing was changed." >&2
  exit 1
}
cbase_machine
`;
