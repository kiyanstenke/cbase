// The paired service: asks `session` where it stands, notes permissions, connects, stops, starts again, updates — and answers the commands
// given on this machine. service.js hosts the processes, protocol.js `sessionMeans` is the one reading of an answer.
//
// WHO MAY WHAT. A session of the server can take away, stop, remove. Extending — a permission, a phone, starting again after a stop — needs
// a yes on this machine (Touch ID or whatever its platform has; where it has nothing, the command itself, typed by a person) or the
// signature of a phone it knows (permissions.js).
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { Gateway } from "./gateway.js";
import { listen } from "./local.js";
import { lockFolder } from "./lock.js";
import { Log } from "./log.js";
import { Permissions, isSignIn, plain } from "./permissions.js";
import { LIMITS, retryDelay, sessionMeans } from "./protocol.js";
import { PACKAGE, startService } from "./service.js";
import { State } from "./state.js";
import { Updater } from "./update.js";
import { Witness } from "./witness.js";

/** What keeps the machine awake: work, not a language server or an open terminal. "turn": update.js */
const AWAKE = ["run", "tool", "agent", "service", "turn"];
/** What ends with its permission by itself; a run ends when the person says so in cbase. */
const NOT_WITHOUT = ["service", "terminal", "lsp"];
/** After a no of the person the server cannot have them asked again for this long. */
const ASKED_MS = 60 * 60_000;
/** What `session` hands out for the channel: it goes into a header, and nothing else is a token. */
const isToken = (x) => typeof x === "string" && /^[\x21-\x7e]{1,4096}$/.test(x);

const NAMES = { claude: "Claude Code", codex: "Codex", lsp: "the language servers" };

export class NotPaired extends Error { constructor() { super("this machine is not connected to any cbase; run: cbase-machine connect <server>"); this.name = "NotPaired"; } }

/**
 * @param {object} o  { platform, paths?, limits?, programs? (tests), over(code): the service has ended by itself — 0: start it again (an update),
 *                    4: it belongs to nobody any more }
 * Throws `NotPaired` and lock.js `Taken`.
 */
export async function runMachine({ platform, paths = platform.paths(), limits = {}, programs = {}, over = () => {} }) {
  const limit = (n) => limits[n] ?? LIMITS[n];
  const state = new State(paths.service);
  if (!state.get().id) throw new NotPaired();
  const unlock = lockFolder(paths.service, "service");
  const { id, server } = state.get();
  if (!state.get().begun) { try { state.set({ begun: true }); } catch { /* no room on the disk: the next start says it */ } }
  const log = new Log({ dir: paths.logs, service: paths.service });
  const notify = (title, text) => { platform.notify(title, text).catch(() => false); };
  const permissions = new Permissions({ state, log, notify });
  const up = path.join(paths.service, "up"); // read by the starter: README, "How it ends and begins again"
  fs.rmSync(up, { force: true });
  platform.unbacked(paths.service).catch(() => false); // the sign-ins of the CLIs lie in it
  fs.mkdirSync(paths.copies, { recursive: true });
  platform.unbacked(paths.copies).catch(() => false); // copies and their mirrors: what is in them goes back to the server
  const gateway = new Gateway({ server, key: platform.key });
  const said = { state: null, at: 0, error: null }; // the last answer of `session`, for `status`
  let service = null;
  let closing = false;
  let live = [];          // the purposes that run
  let ready;              // resolves when the service has started
  const started = new Promise((resolve, reject) => { ready = { resolve, reject }; });
  started.catch(() => {});

  // ── What the processes tell ────────────────────────────────────────────────────────────────────────────────────────────
  const witnesses = new Map();
  let awake = Promise.resolve(false);
  const holdAwake = () => {
    const want = live.some((p) => AWAKE.includes(p));
    awake = awake.then(async (is) => { if (is === want) return is; try { await platform.awake(want); } catch { /* it sleeps when it wants to */ } return want; });
  };
  const gate = {
    refuses: (frame) => (isSignIn(frame) ? null : permissions.refuses(frame)),
    files: () => (permissions.grants.length ? null : "nothing is allowed on this machine"),
    must: (event) => log.must(event),
    note: (event) => log.add(event),
    /** Setting up a CLI loads and runs programs, if only those of the list in the package: with nothing allowed here a person has to want it. */
    async setUp(what) {
      if (permissions.grants.length) return null;
      const why = `nothing is allowed on this machine; there: cbase-machine setup ${what}`;
      if (setting || Date.now() - setUpRefused < ASKED_MS) return why;
      setting = true;
      try {
        const yes = (await platform.confirm(`set up ${NAMES[what]} for cbase on this machine`)) === "yes";
        if (!yes) setUpRefused = Date.now();
        return yes ? null : why;
      } finally { setting = false; }
    },
    greeted() { if (!greeted) { greeted = true; try { fs.writeFileSync(up, String(process.pid), { mode: 0o600 }); } catch { /* then its end counts */ } } },
    bytes(p, chunk) {
      if (p.about.purpose !== "run" && p.about.purpose !== "agent") return;
      if (!witnesses.has(p)) {
        witnesses.set(p, new Witness((command) => log.add({ event: "command", chat: p.about.chatId ?? undefined, project: p.about.projectId ?? undefined, command: plain(command, 4_000) }), () => { service?.processes.look(p); }));
      }
      witnesses.get(p).bytes(chunk);
    },
    changed(purposes) {
      live = purposes;
      for (const p of witnesses.keys()) if (p.exit) witnesses.delete(p);
      holdAwake();
      changeOver();
    },
    about: () => ({ confirmed: permissions.confirmed, machine: about() }),
  };
  let setting = false, setUpRefused = -Infinity, greeted = false;
  const about = () => {
    const { name, maxChats, wishes, grants } = state.get();
    return { name, maxChats, update: updater.waiting, grants: wishes.map((w) => ({ ...w, confirmed: grants.some((g) => g.grant === w.grant) })) };
  };

  // ── Updates ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const updater = new Updater({
    service: paths.service, version: PACKAGE.version, gateway, verify: platform.verifyPackage, packaged: platform.packaged(), freeDisk: limit("freeDisk"), note: (e) => log.add(e),
    ready: (version) => { notify("cbase", `Version ${version} takes over as soon as no agent works.`); service?.said(); changeOver(); },
  });
  let changing = false;
  function changeOver() {
    if (changing || closing || !service || permissions.stopId || !updater.mayChange(live)) return;
    changing = true;
    end().then(() => updater.change()).catch((e) => log.add({ event: "refused", what: "update", reason: String(e?.message) })).then(() => over(0));
  }

  // ── The stop ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** Everything ends; nothing starts until somebody who may lifts it. → what still lives */
  async function halt(by) {
    try { permissions.stopped(by); } catch { /* a full disk: it holds as long as this service lives, and that is told */ }
    const left = await service.halt();
    log.add({ event: "all-ended", left: names(left), noted: state.unsaved ? false : undefined });
    return { ...left, noted: !state.unsaved };
  }
  const names = (left) => [...left.processes.map((p) => p.name), ...left.projects, ...left.containers];
  /** What has no permission any more ends, with what finished runs left behind. → what still lives, or null: there was nothing */
  let ending = Promise.resolve();
  function endWithout(hosts) {
    ending = ending.catch(() => {}).then(() => service.endWithout((about) => permissions.refuses(about) !== null, hosts)).then((left) => {
      if (left && names(left).length) log.add({ event: "all-ended", by: "permission", left: names(left) });
      return left;
    });
    return ending;
  }

  // ── `session` ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const isAnswer = (a) => a?.id === id && (a.state === "ok" || a.state === "stopped");
  /** The server knew a line that is none of this log (state.js `lost`): told until an answer comes, and kept for `verify`. */
  const lose = (lost) => { try { state.restrict({ lost }); } catch { /* no room on the disk: it is written as soon as there is some */ } };
  async function ask() {
    const { lost } = state.get();
    const broke = Boolean(lost && !lost.told);
    const answer = await gateway.session(id, {
      version: PACKAGE.version, live: service.unheard, log: log.head.count ? { ...log.head, ...(broke ? { broke } : {}) } : null, confirmed: permissions.confirmed, takenBack: permissions.takenBack,
      approvers: permissions.phones.map((p) => p.id), judged: permissions.judged, stopId: permissions.stopId,
    });
    if (broke && isAnswer(answer)) lose({ ...lost, told: true });
    return answer;
  }
  /** Takes in an answer: from the server, so every part of it is looked at before it counts (permissions.js for its lists). → { again: the server has to hear of something at once, gone: this machine is no longer one of it } */
  async function digest(answer) {
    if (!answer || typeof answer !== "object" || answer.id !== id) return {};
    said.state = String(answer.state); said.at = Date.now();
    said.error = answer.reason === "clock" ? "the clock of this machine is wrong" : null;
    const known = answer.log; // what the server knew before this request
    if (isAnswer(answer) && known && Number.isSafeInteger(known.count) && known.count > 0 && typeof known.head === "string" && !log.has(known)) lose({ count: known.count, head: known.head.slice(0, 64), told: false });
    if (answer.state === "ok") {
      const { changed } = permissions.take(answer);
      const name = plain(answer.name, 40) || state.get().name;
      if (typeof answer.user === "string" && plain(answer.user) !== state.get().user) state.set({ user: plain(answer.user), signedFor: { server, user: plain(answer.user) } });
      const maxChats = Number.isInteger(answer.maxChats) && answer.maxChats > 0 ? answer.maxChats : state.get().maxChats;
      if (name !== state.get().name || maxChats !== state.get().maxChats) state.set({ name, maxChats });
      endWithout((p) => NOT_WITHOUT.includes(p.purpose)).catch(() => {}); // no process list right now: the next answer
      if (!permissions.stopId && isToken(answer.token)) updater.take(answer.package, answer.token);
      return { again: changed };
    }
    if (answer.state === "stopped") {
      if (!permissions.stopId && !state.get().starting) { await halt("cbase"); return { again: true }; } // the new id of the stop goes back
      const result = permissions.take(answer);
      if (result.lifted) service.resume();
      return { again: result.lifted || result.changed };
    }
    if (answer.state === "removed") { await forget("cbase"); return { gone: true }; }
    return {};
  }
  async function approach({ attempt }) {
    const wait = (ms) => ({ waitMs: permissions.codeOpen ? Math.min(ms, 2_000) : ms }); // somebody holds a phone in front of the screen
    try {
      state.settle();
      for (let round = 0; round < 4; round++) {
        const { starting } = state.get();
        if (starting) {
          const taken = await gateway.start(id, starting);
          if (!taken) return wait(retryDelay(attempt));
          if (taken === "other") log.add({ event: "refused", what: "start", reason: "somebody has stopped this machine anew since" }); // `session` says so
          if (state.get().starting === starting) state.set({ starting: false });
        }
        const answer = await ask();
        const { again, gone } = await digest(answer);
        if (closing || gone) return { waitMs: LIMITS.retryMaxMs };
        if (again) continue;
        const means = sessionMeans(answer, { id, attempt });
        if (permissions.stopId) return wait(limit("stoppedMs"));
        if (means.channel === "open") {
          if (!isToken(answer.token)) throw new Error("the server gave no usable token");
          return { url: gateway.channel, headers: { authorization: `Bearer ${answer.token}` } };
        }
        return wait(means.waitMs);
      }
    } catch (e) { said.error = String(e?.cause?.message || e?.message || e); }
    return wait(retryDelay(attempt));
  }
  // While the channel stands nobody would hear how the log goes on, of an update, or of a stop whose message was lost.
  let reporting = null;
  const report = () => {
    reporting = setTimeout(async () => {
      try {
        if (service.connected) {
          const answer = await ask();
          const { again } = await digest(answer);
          if (again || (answer?.id === id && answer.state !== "ok")) service.reconnect();
        }
      } catch { /* the channel notices for itself */ }
      if (!closing) report();
    }, limit("reportMs"));
  };

  /** This machine belongs to nobody any more: everything ends, the key goes. Folders, sign-ins and the log stay (`uninstall`). */
  async function forget(by) {
    closing = true;
    await ending.catch(() => {});
    const left = await service.halt();
    const told = by === "cbase" || await gateway.disconnect(id).catch(() => false);
    log.add({ event: "removed", by, left: names(left) });
    await platform.key.remove().catch(() => {});
    state.restrict({ id: null, server: null, user: null, grants: [], phones: [], wishes: [], stopId: null, stoppedBy: null, starting: false, begun: false });
    notify("cbase", "This machine is no longer connected.");
    setImmediate(() => end().catch(() => {}).then(() => over(4)));
    return { ...left, told };
  }

  // ── Commands on this machine ───────────────────────────────────────────────────────────────────────────────────────────
  /** A yes of the person: from the platform, else typed. → null, or the answer that asks for it. `gone()`: whoever asked has left (a closed window, Ctrl-C
   *  in the terminal), and a yes to a question that is still on the screen then changes nothing. */
  async function agreed(request, text, gone = () => false) {
    const answer = await platform.confirm(text);
    if (gone()) return { refused: "whoever asked is gone" };
    if (answer === "yes" || (answer === "none" && request.typed === true)) return null;
    return answer === "none" ? { ask: text } : { refused: "not confirmed" };
  }
  const commands = {
    status: () => ({
      id, server, user: state.get().user, name: state.get().name, version: PACKAGE.version, connected: service.connected, answer: said, stopId: permissions.stopId, stoppedBy: state.get().stoppedBy,
      starting: state.get().starting, grants: permissions.grants, open: permissions.open, phones: permissions.phones.map(({ id: phone, name }) => ({ id: phone, name })), update: updater.waiting,
      running: [...service.processes.byChannel.values()].filter((p) => !p.exit).map(({ about: { purpose, chatId, projectId, cwd } }) => ({ purpose, chat: chatId, project: projectId, cwd })),
    }),
    check: async () => ({ checks: await service.look() }),
    async allow(r, _more, gone) {
      const some = permissions.open.filter((w) => Array.isArray(r.grants) && r.grants.includes(w.grant));
      if (!some.length) return { noted: 0 };
      const no = await agreed(r, `let agents work on this machine as you: ${some.map((w) => (w.kind === "workspace" ? `everything in ${w.name}` : w.name)).join(", ")}`, gone);
      if (no) return no;
      const noted = permissions.allowHere(some.map((w) => w.grant));
      service.reconnect();
      return { noted };
    },
    async "take-back"(r) {
      let done = true;
      try { done = permissions.takeBack(r.grant); } catch { /* a full disk, as with the stop */ }
      if (!done) return { done };
      service.reconnect();
      return { processes: [], projects: [], containers: [], ...(await endWithout()), done, noted: !state.unsaved };
    },
    async setup(r) {
      if (!Object.hasOwn(NAMES, r.what)) throw new Error(`nothing to set up: ${String(r.what)}`);
      const no = await agreed(r, `set up ${NAMES[r.what]} for cbase on this machine`);
      if (no) return no;
      const installed = await service.setUp(r.what);
      return { installed };
    },
    async phone(r, more, gone) {
      const no = await agreed(r, "let a phone approve for this machine", gone);
      if (no) return no;
      const before = permissions.phones.length;
      const code = permissions.openCode();
      if (gone(() => permissions.closeCode())) permissions.closeCode(); // nobody shows the code any more: it is worth nothing, and that at once
      more(code);
      service.reconnect(); // the wait for the next question is short from here on
      let asked = Date.now();
      while (permissions.codeOpen && permissions.phones.length === before && !closing) {
        await new Promise((f) => { setTimeout(f, 100); });
        if (!service.connected || Date.now() - asked < 2_000) continue; // without a channel the questions go on anyway
        asked = Date.now();
        await digest(await ask().catch(() => null));
      }
      const phone = permissions.phones.length > before ? permissions.phones.at(-1).name : null;
      if (phone) service.reconnect(); else permissions.closeCode();
      return { phone };
    },
    async stop() { const left = await halt("here"); service.reconnect(); return left; },
    async start(r, _more, gone) {
      if (!permissions.stopId) return { started: false };
      const no = await agreed(r, "let agents run on this machine again", gone);
      if (no) return no;
      permissions.lift("here");
      service.resume();
      return { started: true };
    },
    permission: async (r) => ({ state: await platform.ask(String(r.id)) }),
    async disconnect(r, _more, gone) {
      const no = await agreed(r, "disconnect this machine from cbase", gone);
      return no || forget("here");
    },
  };
  const silence = await listen(platform.endpoint(paths.service), async (r, more, gone) => {
    if (!Object.hasOwn(commands, r?.do)) throw new Error(`unknown command: ${String(r?.do)}`);
    // Starting takes seconds: the login shell, what a crash left, Docker. A stop holds from now on, and this service opens no channel any more.
    if (!service && r.do === "stop") { try { permissions.stopped("here"); } catch { /* told below, by `halt` */ } }
    await started;
    return commands[r.do](r, more, gone);
  });

  async function end({ hosted = true } = {}) {
    closing = true;
    clearTimeout(reporting);
    // The commands go last: as long as something is being ended here, a person can ask what still lives, and say stop.
    await service.close({ end: hosted, last: () => { log.settle(); silence(); } });
    await awake.then((is) => is && platform.awake(false)).catch(() => {});
  }

  try {
    service = await startService({ approach: async (o) => { while (!service) await new Promise((r) => { setImmediate(r); }); return approach(o); }, platform, paths, limits, programs, gate, state, unlock, watch: true });
  } catch (e) { ready.reject(e); silence(); unlock(); throw e; }
  ready.resolve();
  log.add({ event: "service", version: PACKAGE.version, pid: process.pid, stopped: permissions.stopId ? true : undefined });
  report();
  return { service, state, log, permissions, close: end };
}
