// The gateway is rolled out on its own (`--gateway`), backend and web page without it. Since 0.16 the three no longer go together in every
// combination, and both wrong ones are said BEFORE anything is changed:
//
//   gatewayGuard   a NEW backend at an OLD gateway (`server`/`all` without `--gateway`): agents ask for sign-ins that nobody can confirm or
//                  decline, the routes are missing; or nobody says which projects have logins of their own, and the browsers of projects
//                  keep no sign-in, in a workspace from before the update none at all. Below API level GATEWAY_LEVEL_NEEDED, without what GATEWAY_DOES_NEEDED names, or unknown: stop, and name
//                  the call that is right. Other code at a sufficient level: only the row of `status` as a warning.
//   pageLock       an OLD web page at a NEW gateway (`rollback server` restores the page of its release and leaves the gateway alone): that
//                  page sends the readable password, which the gateway refuses for every account with a password vault. Stops when there
//                  is one, or when that cannot be read, and names them; only WITH_LOCKED_OUT_TOGGLE goes on, never --force or --yes.
//
// The level is what the RUNNING gateway answers on /gw/info; if it does not answer, the one in its code on the host. Whether a page signs
// in with a proof is read from the page itself (the address it asks first): the release id says nothing about it, and the page of a
// release can be older than its backend (`./deploy server` alone takes over the one before).
// Guards: tools/deploy/gateway-rollout.test.mjs, tools/deploy/rollback-locks.test.mjs.
import path from "node:path";
import { REPO, config } from "../config.mjs";
import { rsyncUp, sshProbe } from "./ssh.mjs";
import { accountsWithVault } from "./gateway-db.mjs";
import { gatewayRow } from "./gateway-stand.mjs";

/** What this backend needs of the gateway: the routes of the password vault and of its sign-ins (VERSIONING.md, level 3). */
export const GATEWAY_LEVEL_NEEDED = 3;
/** And what it has to do for it (server/gateway/build-info.js FOR_BACKENDS), with what happens without. */
export const GATEWAY_DOES_NEEDED = Object.freeze({ "owned-logins": "it does not say which projects have logins of their own, so the browsers of projects would keep no sign-in, and none at all would in a workspace that has projects and was used before" });
/** The address a page asks before it signs in with a proof (server/gateway/vault-contract.js SIGN_IN_ROUTES.start). */
export const PROOF_PAGE_MARK = "/gw/login/start";
export const WITH_LOCKED_OUT_TOGGLE = "--rollback-locks-out-vaults";
const LABEL = "Gateway on the host";

/** Pure: `{ level, does, from }` out of the two answers; `level` null = unknown, `does` as FOR_BACKENDS. */
export function levelFrom(info, code) {
  try {
    const { api: { level }, forBackends } = JSON.parse(info);
    if (Number.isInteger(level)) return { level, does: Array.isArray(forBackends) ? forBackends : [], from: "it answers" };
  } catch { /* not running, or nothing this tool knows */ }
  const said = /\bAPI_LEVEL\s*=\s*Object\.freeze\(\{\s*level:\s*(\d+)/.exec(code)?.[1];
  const does = [...(/\bFOR_BACKENDS\s*=\s*Object\.freeze\(\[([^\]]*)\]/.exec(code)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  return said ? { level: Number(said), does, from: "its code, it does not answer" } : { level: null, does, from: "it does not answer, and its code says nothing" };
}
export async function gatewayLevel() {
  const info = await sshProbe(`curl -sS --max-time 5 http://127.0.0.1:${config.remote.gatewayPort}/gw/info`);
  const code = await sshProbe(`cat ${config.remote.root}/gateway/build-info.js`);
  return levelFrom(info.stdout, code.stdout);
}

/** The row for the head of the run; throws when the run would leave this backend at a gateway that is too old. In a dry run a red row. */
export async function gatewayGuard({ targets, gateway, dry = false }) {
  if (!targets.includes("server")) return null;
  if (gateway) return [LABEL, "rolled out too (--gateway)", null];
  const { level, does, from } = await gatewayLevel();
  const tooLow = level === null || level < GATEWAY_LEVEL_NEEDED, missing = Object.keys(GATEWAY_DOES_NEEDED).filter((what) => !does.includes(what));
  if (tooLow || missing.length) {
    const call = `./deploy ${["web", "server", "client"].every((t) => targets.includes(t)) ? "all" : targets.join(" ")} --gateway`;
    const reason = `${tooLow ? `API level ${level ?? "unknown"} (${from}), this backend needs ${GATEWAY_LEVEL_NEEDED}: agents would ask for sign-ins that nobody can confirm or decline`
      : `too old for this backend (${from}): ${missing.map((what) => GATEWAY_DOES_NEEDED[what]).join("; ")}`}. Roll the gateway out too: ${call}`;
    if (dry) return [LABEL, `a real run would abort here: ${reason}`, "bad"];
    throw new Error(`${LABEL}: ${reason}. Nothing was built or changed; --force does not override this.`);
  }
  // The same dry run as deployGateway and status.
  return gatewayRow(await rsyncUp(`${path.join(REPO, "server/gateway")}/`, `${config.remote.root}/gateway/`, { dryRunOnly: true, extraExcludes: ["data", "secrets"] }));
}

const listed = (names) => (names.length > 20 ? `${names.slice(0, 20).join(", ")} and ${names.length - 20} more` : names.join(", "));

/** Before a rollback to `target` → `{ row, refusal }`; `refusal` empty = go on. `accepted`: WITH_LOCKED_OUT_TOGGLE. */
export async function pageLock({ target, accepted = false }) {
  const label = "Sign-in after the rollback";
  const dir = `${config.remote.root}/releases/${target}/web-out`;
  const page = (await sshProbe(`if [ ! -d ${dir} ]; then echo none; else rc=0; grep -rqF -- '${PROOF_PAGE_MARK}' ${dir} || rc=$?; case $rc in 0) echo proof;; 1) echo readable;; esac; fi`)).stdout.trim(); // nothing: unknown
  if (page === "none") return { row: [label, "the web page stays, the release has none", "ok"], refusal: "" };
  if (page === "proof") return { row: [label, "the web page of the release signs in with a proof", "ok"], refusal: "" };
  const { level } = await gatewayLevel();
  if (level !== null && level < GATEWAY_LEVEL_NEEDED) return { row: [label, `the gateway still takes the readable password (API level ${level})`, "ok"], refusal: "" };
  const { names, unknown } = await accountsWithVault();
  if (names && !names.length) return { row: [label, "the web page of the release sends the readable password; no account has a password vault, so everyone still gets in", "warn"], refusal: "" };
  const who = names ? `${names.length} account(s) with a password vault: ${listed(names)}` : `every account with a password vault — who has one cannot be read (${unknown})`;
  if (accepted) return { row: [label, `${WITH_LOCKED_OUT_TOGGLE}: no longer possible on the web and in the desktop app for ${who}`, "warn"], refusal: "" };
  return {
    row: [label, `no longer possible for ${who}`, "bad"],
    refusal: `The web page of release ${target} ${page === "readable" ? "sends" : "may send (it could not be read)"} the readable password, and the gateway, which a rollback of the server leaves as it is, refuses that. ` +
      `Nobody of these could sign in on the web or in the desktop app any more: ${who}. The page would say "Login failed" to the right password, and every attempt makes the vault ask for a new one; ` +
      "whoever is signed in stays signed in. Way out: repair forward; or take the gateway and its database back first (DEPLOY.md, \"Rollback\"); " +
      `or ${WITH_LOCKED_OUT_TOGGLE} (you accept it until you roll forward) — --force and --yes do not override it`,
  };
}
