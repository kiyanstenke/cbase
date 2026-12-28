// The commands a person gives on this machine. Where the service runs, it does the work (local.js, runner.js); `stop`, `log`, `verify` and
// `disconnect` work without it too, `connect` and `uninstall` only here. `--json` is for the desktop app (client/machine/), which starts this same program:
// one JSON per line, a refusal as { error, code } (REFUSALS). It asks nobody in a terminal; what extends anything the service asks the person itself.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { setTimeout as pause } from "node:timers/promises";
import { copies } from "./copies.js";
import { Gateway, serverOrigin } from "./gateway.js";
import { Broke, Silent, request } from "./local.js";
import { Taken, lockFolder } from "./lock.js";
import { Log, readable } from "./log.js";
import { plain } from "./permissions.js";
import { system } from "./platform/index.js";
import { qrText } from "./qr.js";
import { PACKAGE } from "./service.js";
import { anySignIns, ofOthers, signOut } from "./sign-ins.js";
import { State } from "./state.js";
import { known as isKnown, orWithout, stopHere, takeFolder, without } from "./stop.js";

/** What the desktop app can say in its own words; everything else it shows as the text it is. */
export const REFUSALS = Object.freeze(["NOT_CONFIRMED", "NOT_RUNNING", "NOT_CONNECTED", "CONNECTED_ALREADY", "OTHER_USER", "NEEDS_TERMINAL", "SERVER", "TOO_MANY", "SILENT", "AGAIN", "BUSY", "CANCELLED", "LEFT", "SIGN_INS", "UNTOLD"]);
/** `names`: what the refusal is about, for a window that says the rest in its own words */
export class Refused extends Error { constructor(text, code = null, names = undefined) { super(text); this.code = code; this.names = names; } }
const refuse = (text, code, names) => { throw new Refused(text, code, names); };

export const REACH = "Once a project is allowed, any agent outside a project container on this server can reach this machine, and so can anyone who takes over the server.\nWhat runs here runs as you: it can read and change what you can.";
export const NOT_REACHED = "Not stopped: containers started without Compose or by Compose outside the copies of cbase, simulators, apps opened by the system, and what an agent handed to the system to start later.";
export const NOT_SURE = "This system cannot show everything: what detached itself within seconds may still run.";
export const SILENT = "Docker does not answer, so its containers could not be asked. Without it none runs; one may come back when it starts.";
const leftOf = (left) => [...left.processes.map((p) => `${p.name} (${p.pid})`), ...left.projects.map((p) => `Compose project ${p}`), ...left.containers.map((c) => `Container ${c}`)];
export const USAGE = `cbase-machine — lets chats of cbase work on this machine

  connect <server> [--name <name>]   connect this machine
  status                             where it stands, what runs, what is allowed
  check                              what is there and what is missing
  setup <claude|codex|lsp>           load Claude Code, Codex or the language servers for cbase
  allow                              allow what cbase asks for; --grant <grant>: only this; --take-back <grant>: no longer
  phone                              let an iPhone approve for this machine
  permission <id>                    let the system ask about one of the permissions "check" names
  stop                               end everything cbase started here; nothing starts until "start"
  start                              let agents run again
  log [--all] [--last <n>]           what ran here; --all: file and Git access of the app too
  verify                             has anybody changed the log?
  settle [--again]                   start the service if the system never took it up; nobody connected: do not start it any more;
                                     --again: start it whatever ended it
  disconnect [--sign-out]            connect this machine to nobody; --sign-out: the sign-ins of Claude Code and Codex go too
  uninstall                          remove the service, its key and its sign-ins; --unconnected: only if nobody is connected

  --json                             answers as JSON`;

const say = (...lines) => console.log(lines.join("\n"));
async function typed(question) {
  if (!process.stdin.isTTY) refuse(`${question}\nThis needs a person: run it in a terminal.`, "NEEDS_TERMINAL");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim()); } finally { rl.close(); }
}

export async function command(what, rest, o) {
  const { platform, json } = o;
  const paths = platform.paths();
  const known = isKnown(paths);
  const show = (x, text) => { if (json) say(JSON.stringify(x)); else say(text(x)); };
  /** Asks the service, and the person when it wants a yes. → the answer, or null without a service */
  async function asked(r, more) {
    let answer = await request(platform.endpoint(paths.service), r, more);
    if (answer?.ask) answer = (await typed(`${answer.ask}?`)) ? await request(platform.endpoint(paths.service), { ...r, typed: true }, more) : { refused: "nothing was changed" };
    if (answer?.refused) refuse(answer.refused, "NOT_CONFIRMED");
    return answer;
  }
  const ask = (r, more) => asked(r, more).catch((e) => {
    if (e instanceof Silent) refuse("the service on this machine does not answer; end it and everything it started with: cbase-machine stop", "SILENT");
    if (e instanceof Broke) refuse("the service has just ended, for a newer version perhaps; try again in a moment", "AGAIN");
    throw e;
  });
  const kept = () => (known ? new State(paths.service).get() : null);
  const running = (answer) => answer ?? (kept()?.id ? refuse("the service is not running", "NOT_RUNNING") : refuse("this machine is not connected to any cbase; run: cbase-machine connect <server>", "NOT_CONNECTED"));

  const commands = {
    async connect() {
      if (!rest[0]) refuse("which server? cbase-machine connect <server>");
      const origin = serverOrigin(rest[0]);
      fs.mkdirSync(paths.service, { recursive: true, mode: 0o700 });
      let unlock;
      try { unlock = lockFolder(paths.service); } catch (e) { if (e instanceof Taken) refuse("something else is being done here right now", "BUSY"); throw e; }
      // From the key on, an end from outside (a closed window, Ctrl-C) is no longer taken at once: the server may have said yes already, and has to hear that nothing came of it.
      const end = { asked: false, on: () => { end.asked = true; } };
      const hear = (yes) => { for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process[yes ? "on" : "off"](signal, end.on); };
      try {
        const state = new State(paths.service);
        if (state.get().id) refuse(`this machine is connected to ${state.get().server} already; disconnect it first`, "CONNECTED_ALREADY");
        const done = await pair({ origin, state, platform, name: await nameOf(platform, o.name), pairing: o.pairing, expected: o.user, json, end, async before(user) {
          hear(true);
          if (ofOthers(paths.service, state.get(), { server: origin, user }) && !(await signOut(paths.service))) refuse("the sign-ins of Claude Code and Codex of whoever was connected before could not be removed", "SIGN_INS");
        } });
        new Log({ dir: paths.logs, service: paths.service }).add({ event: "paired", server: origin, user: done.user });
        unlock();
        const starts = await platform.autostart(true);
        if (end.asked && !starts) { const { told } = await leave(await takeFolder({ platform, paths })); refuse("nothing was connected", told ? "CANCELLED" : "UNTOLD"); }
        show({ id: done.id, user: done.user, server: origin, autostart: starts }, () => [`Connected to ${origin} as ${done.user}. Nothing is allowed yet: choose the projects in cbase, then confirm with "cbase-machine allow".`,
          starts ? "The service runs and starts by itself from now on." : "This system does not start it by itself. Start it with: cbase-machine run"].join("\n"));
      } finally { hear(false); unlock(); }
    },
    async status() {
      let hung = false;
      const said = await asked({ do: "status" }).catch((e) => { if (!(e instanceof Silent) || !json || !known) throw e; hung = true; return null; });
      if (json) {
        // The desktop app asks where this machine stands, and "no service" is an answer to that.
        const { id = null, server = null, user = null, name = "", stopId = null, stoppedBy = null, grants = [], phones = [], signedFor = null } = said ? {} : kept() ?? {};
        return say(JSON.stringify(said ? { ...said, service: true } : { id, server, user, name, version: PACKAGE.version, service: false, ...(hung ? { hung } : {}), connected: false, signedFor: anySignIns(paths.service) ? signedFor : null, stopId, stoppedBy, grants, open: [], phones: phones.map((p) => ({ id: p.id, name: p.name })), update: null, running: [] }));
      }
      const s = running(said);
      show(s, () => [
        `${s.name} · ${s.server} · ${s.user} · version ${s.version}${s.update ? ` (${s.update} takes over as soon as no agent works)` : ""}`,
        s.stopId ? `STOPPED ${s.stoppedBy === "cbase" ? "from cbase" : "here"}. Start again with: cbase-machine start` : s.connected ? "connected" : `not connected${s.answer.state === "unknown" ? "; the server does not know this machine" : ""}${s.answer.error ? `; ${s.answer.error}` : ""}`,
        "", "Allowed:", ...list(s.grants.map((g) => `${g.name} (${g.kind}, ${g.way === "phone" ? `with ${g.phone}` : "here"}, ${new Date(g.at).toLocaleString()})  ${g.grant}`)),
        ...(s.open.length ? ["", "Asked for, not allowed yet (cbase-machine allow):", ...list(s.open.map((g) => `${g.name} (${g.kind})`))] : []),
        "", "Phones that may approve:", ...list(s.phones.map((p) => p.name)),
        "", "Running:", ...list(s.running.map((r) => `${r.purpose}  ${r.cwd}`)),
      ].map(oneLine).join("\n"));
    },
    async setup() {
      const { installed } = running(await ask({ do: "setup", what: rest[0] }));
      show({ installed }, () => `Set up: ${plain(installed.version)}. Sign in to it from cbase.`);
    },
    async check() {
      // Right after connecting the system is only just starting the service.
      for (let left = o.wait ? 60 : 0; left && !(await ask({ do: "status" })); left--) await pause(500);
      const { checks: c } = running(await ask({ do: "check" }));
      const cli = (label, x) => `${label}: ${!x.version ? "not set up" : x.signedIn === null ? "no answer" : x.signedIn ? `signed in${x.account ? ` as ${x.account}` : ""}${x.endsAt ? ` until ${new Date(x.endsAt).toLocaleDateString()}` : ""}` : "not signed in"}`;
      show(c, () => [
        `Free on the disk: ${Math.floor(c.disk.freeBytes / 1024 ** 3)} GiB`, ...c.tools.map((t) => `${t.name}: ${t.found ? t.version || "there" : "missing"}`), `Docker: ${c.docker?.running ? `running (${c.docker.platform})` : "not running"}`,
        cli("Claude Code", c.cli.claude), cli("Codex", c.cli.codex), ...c.permissions.map((p) => `Permission ${p.id}: ${p.state}`),
      ].map(oneLine).join("\n"));
      if (json || !process.stdin.isTTY) return;
      for (const p of c.permissions.filter((x) => x.state === "unasked")) if (await typed(`Let the system ask about "${p.id}" now?`)) say(`  ${(await ask({ do: "permission", id: p.id })).state}`);
    },
    async permission() {
      const { state } = running(await ask({ do: "permission", id: rest[0] }));
      show({ state }, () => state);
    },
    async allow() {
      if (o["take-back"]) {
        const answer = running(await ask({ do: "take-back", grant: o["take-back"] }));
        if (!answer.done) return show({ done: false }, () => "No such permission; \"cbase-machine status\" names them.");
        const left = leftOf(answer);
        show(answer, () => [
          left.length ? "Taken back. Still running there:" : "Taken back. What worked there has ended.", ...list(left, ""), answer.silent && SILENT, answer.sure === false && NOT_SURE,
          answer.noted === false && "IT COULD NOT BE WRITTEN DOWN (is the disk full?): it holds only until this service ends.",
        ].filter(Boolean).join("\n"));
        return left.length ? 1 : 0;
      }
      const { open } = running(await ask({ do: "status" }));
      const chosen = [];
      if (o.grant?.length) chosen.push(...o.grant); // the desktop app names them; the service asks the person
      else if (open.length) {
        say(REACH, "");
        for (const w of open) if (await typed(w.kind === "workspace" ? `Allow everything in the workspace "${w.name}"?` : `Allow the project "${w.name}"?`)) chosen.push(w.grant);
      }
      const { noted } = chosen.length ? await ask({ do: "allow", grants: chosen, typed: !o.grant?.length }) : { noted: 0 };
      return show({ noted }, () => (noted ? `Allowed: ${noted}` : open.length ? "Nothing was allowed." : "cbase asks for nothing that is not allowed already."));
    },
    async phone() {
      const { phone } = running(await ask({ do: "phone" }, (code) => {
        if (json) say(JSON.stringify(code)); else say(qrText(code.text), "", "Scan this with cbase on your iPhone, in the settings of this machine, within five minutes.", "Whoever scans it may approve projects for this machine.");
      }));
      show({ phone }, () => (phone ? `${plain(phone)} may now approve for this machine.` : "No phone scanned the code in time."));
      return phone ? 0 : 1;
    },
    async stop() {
      const left = (await stopHere({ platform, paths })) ?? refuse("there is no service of cbase in its folder on this machine", "NOT_CONNECTED");
      const names = leftOf(left);
      show(left, () => [
        names.length ? "Stopped, except for:" : left.sure ? "Everything cbase started here has ended." : `Everything cbase knows of here has ended. ${NOT_SURE}`, ...list(names, ""), left.ended && "The service did not answer, so it was ended itself.", left.silent && SILENT,
        left.noted === false ? "THE STOP COULD NOT BE WRITTEN DOWN (is the disk full?): agents may run again as soon as the service starts." : "Nothing starts again before \"cbase-machine start\".", NOT_REACHED,
      ].filter(Boolean).join("\n"));
      return names.length ? 1 : 0;
    },
    async start() {
      const { started } = running(await ask({ do: "start" }));
      show({ started }, () => (started ? "Agents may run here again." : "Nothing is stopped."));
    },
    log() {
      const entries = new Log({ dir: paths.logs, service: paths.service }).last(Number(o.last) || (o.all ? 1_000 : 20_000));
      const quiet = (e) => ["git", "file", "lsp"].includes(e.purpose);
      const shown = (o.all ? entries : entries.filter((e) => !quiet(e))).slice(-(Number(o.last) || 200));
      say(...shown.map((e) => (json ? JSON.stringify(e) : readable(e))), ...(json ? [] : ["", `Whole, one file per day: ${paths.logs}`]));
    },
    verify() {
      const log = new Log({ dir: paths.logs, service: paths.service });
      const v = log.verify();
      // By itself a log written anew looks whole: the server knows better (runner.js).
      let lost = null;
      try { if (known) ({ lost } = new State(paths.service).get()); } catch { /* the service says so when it starts */ }
      if (lost && !log.has(lost)) { v.ok = false; v.faults.push(`the server knew another line as number ${lost.count}`); }
      show(v, () => (v.ok ? `The log is whole, from number ${v.from} to ${v.to}.` : ["THE LOG WAS CHANGED OR DAMAGED:", ...list(v.faults)].join("\n")));
      return v.ok ? 0 : 1;
    },
    /** Between connecting and the autostart the desktop app or this program may have died, and cbase may have removed this machine while nobody sat here:
     *  neither leaves half of it. A service that ran once and does not now was ended by somebody, so only `--again` starts it. */
    async settle() {
      const tell = (done) => show({ done }, () => ({ runs: "The service runs.", started: "The service was started.", silent: "The service does not run. Start it with: cbase-machine settle --again", busy: "Something else is being done here right now.", cleared: "Nobody is connected, and nothing starts by itself.", failed: "The system did not start the service." })[done]);
      const hung = await asked({ do: "status" }).then((said) => (said ? null : false), (e) => { if (e instanceof Silent) return true; throw e; });
      if (hung === null) return tell("runs");
      if (hung && !o.again) return tell("silent");
      if (!known) return tell("cleared");
      let unlock;
      // One that hangs is ended; what it had started is ended by the next one, which is started below.
      try { unlock = hung ? (await takeFolder({ platform, paths, hung })).unlock : lockFolder(paths.service); } catch (e) { if (e instanceof Taken) return tell("busy"); throw e; }
      try {
        const { id, begun } = kept();
        if (!id) { await platform.autostart(false); return tell("cleared"); }
        if (begun && !o.again) return tell("silent");
      } finally { unlock(); }
      return tell((await platform.autostart(true)) ? "started" : "failed");
    },
    async disconnect() {
      const left = await disconnected();
      await platform.autostart(false);
      const one = { ...left, signIns: "none" };
      if (anySignIns(paths.service)) one.signIns = !o["sign-out"] ? "stay" : (await inFolder(() => signOut(paths.service)).catch(() => false)) ? "gone" : "failed";
      show(one, () => [`This machine is connected to nobody any more.${left.told ? "" : " The server could not be told: remove the machine in cbase too."}`, ...(leftOf(left).length ? ["Still running:", ...list(leftOf(left))] : []), left.silent && SILENT, !left.sure && NOT_SURE,
        { stay: "The sign-ins of Claude Code and Codex made for cbase stay here for the next time. Remove them with: cbase-machine disconnect --sign-out", gone: "The sign-ins of Claude Code and Codex are gone.", failed: "THE SIGN-INS OF CLAUDE CODE AND CODEX COULD NOT BE REMOVED." }[one.signIns]].filter(Boolean).join("\n"));
      return leftOf(left).length || one.signIns === "failed" ? 1 : 0;
    },
    async uninstall() {
      if (!json && !(await typed("Remove the service, its key and the sign-ins of Claude Code and Codex made for it?"))) refuse("nothing was changed");
      let told = true, id = null;
      try { id = kept()?.id ?? null; } catch { // damaged: whoever wants it gone is not held up by that, but nobody can tell the server any more
        const left = leftOf(await stopHere({ platform, paths }));
        if (left.length) refuse(`Nothing was removed yet. Still running: ${left.join(", ")}`, "LEFT", left);
        told = false;
      }
      if (id) {
        if (o.unconnected) refuse("somebody is connected", "CONNECTED_ALREADY");
        const left = await disconnected({ typed: true });
        ({ told } = left);
        if (leftOf(left).length) refuse(`This machine is disconnected, but nothing was removed yet. Still running: ${leftOf(left).join(", ")}`, "LEFT", leftOf(left));
      }
      if (!fs.existsSync(paths.service)) return show({ copies: [], logs: paths.logs, trash: null, docker: false, told }, () => "There is nothing of cbase in its folder.");
      const trash = path.join(paths.service, "trash");
      const gone = await inFolder(async () => {
        // The folder was free for a moment: whoever connected in it is not removed with what was there before.
        const state = known ? (() => { try { return new State(paths.service).get(); } catch { return {}; } })() : {};
        if (state.id) refuse("somebody has connected this machine meanwhile", "CONNECTED_ALREADY");
        await platform.autostart(false);
        const signedOut = await signOut(paths.service);
        const kept = fs.existsSync(trash) && fs.readdirSync(trash).length > 0;
        const names = fs.readdirSync(paths.service).filter((n) => n !== "lock" && (n !== "trash" || !kept));
        for (const n of [...names, "lock"]) fs.rmSync(path.join(paths.service, n), { recursive: true, force: true }); // the lock last: until then nobody else begins here
        return { trash: kept ? trash : null, docker: (state.data ?? []).length > 0, signedOut };
      });
      if (!gone.trash) try { fs.rmdirSync(paths.service); } catch { /* somebody has laid something into it */ }
      const mine = copies(paths.copies).map((c) => c.root);
      show({ copies: mine, logs: paths.logs, told, ...gone }, () => ["Removed. What stays, because it is yours:", ...list([...mine, paths.logs, ...(gone.trash ? [trash] : [])]), gone.docker && "The data of the copies' projects stays in Docker too.", !told && "The server could not be told: remove the machine in cbase too.",
        !gone.signedOut && "THE SIGN-INS OF CLAUDE CODE AND CODEX COULD NOT BE REMOVED.", "The connection to Claude and ChatGPT can be ended for good in your accounts there."].filter(Boolean).join("\n"));
    },
  };

  /** `run()` while nobody else can begin anything here. */
  async function inFolder(run) {
    const { unlock } = await takeFolder({ platform, paths }).catch((e) => { throw e instanceof Taken ? new Refused("something else is being done here right now", "BUSY") : e; });
    try { return await run(); } finally { unlock(); }
  }
  /** Connected to nobody, by the service or without it. */
  async function disconnected(more = {}) {
    if (!known) refuse("this machine is not connected to any cbase", "NOT_CONNECTED");
    try {
      return await orWithout({ platform, paths, ask: () => asked({ do: "disconnect", ...more }), async alone(taken) {
        try { if (!json && !more.typed && !(await typed("Disconnect this machine from cbase?"))) refuse("nothing was changed"); } catch (e) { taken.unlock(); throw e; }
        return leave(taken);
      } });
    } catch (e) { if (e instanceof Taken) refuse("something else is being done here right now", "BUSY"); throw e; }
  }
  const leave = (taken) => without({ platform, paths, taken }, async ({ state, log, all }) => {
    if (!state) refuse("the state of this machine cannot be read", null);
    const left = await all();
    const { id, server } = state.get();
    left.told = id ? await new Gateway({ server, key: platform.key }).disconnect(id).catch(() => false) : true;
    await platform.key.remove();
    log.add({ event: "removed", by: "here", left: leftOf(left) });
    state.restrict({ id: null, server: null, user: null, grants: [], phones: [], wishes: [], stopId: null, stoppedBy: null, starting: false, begun: false });
    return left;
  });

  if (!Object.hasOwn(commands, what)) refuse(`unknown command: ${what}\n\n${USAGE}`);
  return (await commands[what]()) || 0;
}
const oneLine = (s) => s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "·");
const list = (some, none = "  none") => (some.length ? some.map((s) => `  ${s}`) : none ? [none] : []);

/**
 * Pairs this machine. The desktop app gives `pairing` and the secret on stdin (its own session made them), and with `expected` whom it has shown to the
 * person; otherwise a code is shown and confirmed in cbase. The key is made and told to the server only after the person here has seen whose machine
 * this becomes and said yes; where the system cannot ask, the window of the app has. Whatever goes wrong before the end leaves no key.
 */
const NAME_MAX = 40; // LIMITS.name of the gateway, which counts characters like this
/** What this machine is called in cbase: as was said, else as the person named the computer. In a network it may be called anything
 *  ("66163c0c-….example"), so that is the last way, and without the network behind it. */
async function nameOf(platform, wish) {
  const host = os.hostname();
  for (const name of [wish, await platform.name(), net.isIP(host) ? host : host.split(".")[0]]) {
    const clean = [...plain(name, 1_000)].slice(0, NAME_MAX).join("").trim();
    if (clean) return clean;
  }
  return "Machine";
}

async function pair({ origin, state, platform, name, pairing, expected = null, json, end, before }) {
  const gateway = new Gateway({ server: origin, key: platform.key });
  const about = { name, platform: system(), version: PACKAGE.version };
  const post = async (route, body) => {
    const { status, body: b } = await gateway.post(route, body);
    if (status === 429) refuse("too many attempts; wait an hour", "TOO_MANY");
    if (![200, 201, 202].includes(status)) refuse(`the server refused: ${plain(b?.error || b?.code || status, 200)}`, "SERVER");
    return { status, ...b };
  };
  let secret;
  let until = Infinity;
  if (pairing) {
    secret = (await new Promise((r) => { let s = ""; process.stdin.setEncoding("utf8").on("data", (d) => { s += d; }).on("end", () => r(s)); })).trim();
    const { user } = await post("pair", { pairing, secret, ...about });
    if (typeof user !== "string" || (expected !== null && user !== expected)) refuse("this connection belongs to somebody else", "OTHER_USER");
    if ((await platform.confirm(`connect this machine to ${plain(user)} on ${origin}`)) === "no") refuse("not confirmed", "NOT_CONFIRMED");
    return finish(user);
  }
  const open = await post("pairings", { name, platform: about.platform });
  ({ pairing, secret } = open);
  if (Number.isFinite(open.expiresAt)) until = open.expiresAt;
  say(json ? JSON.stringify({ code: open.code, expiresAt: open.expiresAt }) : `Confirm this code in cbase, under "Your machines":\n\n    ${plain(open.code)}\n`);
  let user = null;
  while (!user) {
    if (Date.now() > until) refuse("nobody confirmed the code in time");
    await pause(2_000);
    user = (await post("pair", { pairing, secret, ...about })).user ?? null;
  }
  if (!(await typed(`${REACH}\n\nConnect this machine to ${plain(user)} on ${origin}?`))) refuse("nothing was connected", "NOT_CONFIRMED");
  return finish(user);

  async function finish(whose) {
    await before(whose);
    if (end.asked) refuse("nothing was connected", "CANCELLED");
    const publicKey = await platform.key.create();
    let done = null, lost = false;
    try {
      // An answer that was lost may have been a yes. The same question once more brings the same machine (gateway), so it is asked until somebody answers.
      for (let round = 0; !done; round++) {
        try { done = await post("pair", { pairing, secret, ...about, publicKey }); } catch (e) {
          if (e instanceof Refused) { if (lost) refuse(UNTOLD, "UNTOLD"); throw e; }
          lost = true;
          if (round >= 5) refuse(UNTOLD, "UNTOLD");
          await pause(1_000);
        }
      }
      if (done.user !== whose || typeof done.id !== "string") refuse("the server answered for somebody else", "OTHER_USER");
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(done.id)) refuse("the server gave no usable id");
      if (end.asked) refuse("nothing was connected", "CANCELLED");
      state.set({ server: origin, id: done.id, user: plain(done.user), name: plain(done.name, 40) || name, signedFor: { server: origin, user: plain(done.user) } }); // two of the same name get different ones
      return { id: done.id, user: plain(done.user) };
    } catch (e) {
      const told = typeof done?.id !== "string" || await gateway.disconnect(done.id).catch(() => false);
      await platform.key.remove();
      throw told ? e : new Refused(UNTOLD, "UNTOLD");
    }
  }
}
const UNTOLD = "nothing was connected here, but the server did not answer at the end; if it lists this machine, remove it there";
