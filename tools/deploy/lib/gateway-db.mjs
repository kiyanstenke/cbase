// The gateway's own database on the host (`<root>/data/gateway.db`), as the deploy tool reads and copies it — with SQLite, never with
// `cp`: the gateway writes while we look. The Node for it is the one the running gateway runs on, `remote.node` where none runs.
//
// THE COPY. `deployGateway` puts the gateway code aside before it replaces it. The code alone is no way back: the new gateway changes the
// database at its first start, and an older one cannot sign in who has moved on. So every copy is a pair with one name, taken in one call:
//   <root>/backups/gateway-<date>-<time>/     the code
//   <root>/backups/gateway-<date>-<time>.db   the database (VACUUM INTO: one moment, whole, without deleted rows), readable for its owner alone
// The last `remote.keepReleases` pairs stay. A copy of the code without a database is from before this rule and is never touched.
// Guard: tools/deploy/gateway-rollout.test.mjs.
import { config } from "../config.mjs";
import { sshAct, sshProbe } from "./ssh.mjs";
import * as log from "../../check/lib/log.mjs";

const dbFile = () => `${config.remote.root}/data/gateway.db`;
const backups = () => `${config.remote.root}/backups`;
// Both programs stand in '…' behind ssh: no single quote in them. `node -e <program> a b` ⇒ process.argv[1], [2].
const OPEN = 'const{DatabaseSync}=require("node:sqlite");const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec("PRAGMA busy_timeout=20000");';
const COPY = `try{${OPEN}db.prepare("VACUUM INTO ?").run(process.argv[2]);}`
  + 'catch(e){require("node:fs").rmSync(process.argv[2],{force:true});console.error("gateway.db cannot be copied, nothing was replaced: "+e.message);process.exit(1);}';
const VAULTS = `${OPEN}const t=db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get("vaults");`
  + 'console.log("VAULTS="+JSON.stringify(t?db.prepare("SELECT u.username AS n FROM vaults v JOIN users u ON u.id=v.user_id ORDER BY n").all().map((r)=>r.n):[]));';
const program = (script, ...args) => `"$node" --no-warnings -e '${script}' ${args.join(" ")}`;
// `inde[x]`: otherwise pgrep finds the shell that runs this.
const NODE = () => [
  `pid=$(pgrep -f '${config.remote.root}/gateway/inde[x].js' | head -1 || true)`,
  'node=$(readlink "/proc/$pid/exe" 2>/dev/null || true)',
  `[ -x "$node" ] || node=${config.remote.node}`,
];

/** Puts code and database aside as one pair. Throws when either cannot be copied — nothing is replaced then. */
export async function backUpGateway() {
  const r = await sshAct([
    ...NODE(),
    `name=${backups()}/gateway-$(date +%Y%m%d-%H%M%S)`,
    `if [ -e ${dbFile()} ]; then (umask 077; ${program(COPY, dbFile(), '"$name.db"')}); echo "copied $name.db"; else echo no-database; fi`,
    `cp -a ${config.remote.root}/gateway "$name"`,
  ].join("\n"));
  if (r.skipped) return;
  const file = /^copied (.+)$/m.exec(r.stdout)?.[1];
  if (file) log.info(`Gateway code and database put aside: ${file} and the folder of the same name`);
  else log.warn(`No database at ${dbFile()} — only the gateway code was put aside.`);
}

const PAIR = /^gateway-\d{8}-\d{6}\.db$/;
/** Pure: which names under backups/ go — the oldest pairs beyond `keep`. */
export function pairsToRemove(names, keep) {
  const all = names.filter((n) => PAIR.test(n)).sort();
  return all.slice(0, Math.max(0, all.length - keep)).flatMap((n) => [n, n.slice(0, -".db".length)]);
}
export async function pruneGatewayBackups(keep = config.remote.keepReleases) {
  const r = await sshProbe(`ls -1 ${backups()}`);
  const drop = pairsToRemove(r.stdout.split("\n").map((s) => s.trim()), keep);
  if (!drop.length) return;
  log.detail(`old copies of the gateway removed: ${drop.filter((n) => !n.endsWith(".db")).join(", ")}`);
  await sshAct(`rm -rf ${drop.map((n) => `${backups()}/${n}`).join(" ")}`);
}

/** The names of the accounts with a password vault, or `{ unknown }`. A database from before 0.16 has none. */
export async function accountsWithVault() {
  const r = await sshProbe([...NODE(), program(VAULTS, dbFile())].join("\n"));
  try { return { names: JSON.parse(/^VAULTS=(.+)$/m.exec(r.stdout)[1]) }; } catch {
    return { unknown: r.stderr.trim().split("\n").filter((l) => /error/i.test(l))[0]?.slice(0, 160) || `exit ${r.code}` };
  }
}
