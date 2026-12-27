// What the window for connected machines can do, and what the page of the server learns: connecting, permissions, phones, the stop, the end of a connection.
// No Electron in here; window and network come from ../machine.js, everything about the machine from the program of the service (program.js).
//
// THE APP HOLDS NOTHING. It has no list of machines, no flag "connected", no copy of a permission: each question goes to the program on this machine, and
// whose the connection is to the gateway. So it is right again after a crash, an update, or a connection somebody made in the terminal.
//
// ONE MACHINE, ONE CONNECTION, ONE OWNER. This app can stand at several servers and accounts, one after the other; the service here belongs to one account
// on one server. `mine` is only what the gateway of this window names among the machines of whoever is signed in there. Everybody else hears nothing of it.
//
// WHO SAYS YES. The window only collects what is wanted. That it applies is decided by the service, after the question of the system (Touch ID, password).
// Connecting alone lays files down before that question can be asked, and that is why it says so in the window first.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { machineProgram } from "./program.js";

/** So long a mere question of the program may take: it starts Node and asks a socket. */
const LOOK_MS = 20_000;
/** The stop ends by itself, however long Docker takes. Beyond this the program that does it hangs too, and the app does it. */
const STOP_MS = 300_000;
/** So long the window, and with it the app, waits for a piece of work that was broken off or has to come to its end. Then the program finishes it without them. */
const DROP_MS = 10_000;
/** What the page of the server may bring up. A closed list. */
export const PAGE_ACTIONS = Object.freeze(["connect", "allow", "phone", "stop", "start"]);

const KINDS = ["workspace", "project"];
const line = (v, max = 120) => String(v ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, max);
const isId = (v) => typeof v === "string" && /^[^\p{Cc}]{1,200}$/u.test(v);
/** What may stand among the arguments of a program without being taken for an option of it. */
const isWord = (v) => isId(v) && /^\w/.test(v);
const fault = (code, text = "") => ({ error: { code, text: line(text, 400) } });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

/**
 * @param {object} o
 *   parts()              parts.js
 *   home, ownApp         the person's folder; the bundle of this app, whose signer counts for the package
 *   server()             the address this window is at, without a slash at the end; "" for none
 *   request(method, path, body)   with the session of the window, main process only → { status, json }
 *   account()            what tells one sign-in of this window from another; it is compared and goes nowhere
 *   fetch                for the package: without a session
 *   emit(event, data)    to the window
 *   pause(ms), openFolder(path), start, dropMs, stopMs, lookMs   (tests)
 */
export function createDesk({ parts, home, ownApp, server, request, fetch, account = async () => "", emit = () => {}, openFolder = () => {}, pause = (ms) => new Promise((r) => { setTimeout(r, ms); }), start, dropMs = DROP_MS, stopMs = STOP_MS, lookMs = LOOK_MS }) {
  /** What runs for this window right now: { run, abort, whole } — `whole`: it is brought to its end when the window closes, not broken off. */
  let job = null;
  let shown = null; // what the person has seen before "Connect"

  /** Is this connection one to the server of this window? However its address was typed. */
  const ofHere = (at) => { try { return at.server === new URL(server()).origin; } catch { return false; } };
  const paths = async () => (await parts()).platform.paths(home);
  /** The program behind `current`, or null: nothing is installed, or not for this system. */
  async function installed() {
    const { platform } = await parts();
    const packaged = platform?.packaged();
    if (!packaged) return null;
    const file = path.join(platform.paths(home).service, "current", packaged.folder, packaged.program);
    try { fs.accessSync(file, fs.constants.X_OK); return file; } catch { return null; }
  }
  const program = (file) => machineProgram({ file, home, ...(start ? { start } : {}) });
  /** One command, or the refusal that there is no program. */
  async function tell(args, more) {
    const file = await installed();
    if (!file) return { last: null, lines: [], error: { code: "MISSING", text: "" } };
    const mine = more?.beside ? null : job;
    if (mine?.abort.signal.aborted) return { last: null, lines: [], error: { code: "CANCELLED", text: "" } };
    const call = program(file)(args, more);
    if (mine) mine.run = call;
    return call.over;
  }

  // ── Where this machine stands ──────────────────────────────────────────────────────────────────────────────────────────
  /** { supported, installed, … what `status --json` says }; `reached`: its server answers it, whether or not the account's own part there is awake; `hung`: it runs and says nothing; `broken`: a program lies here and does not say it. */
  async function look() {
    const { platform, unknown } = await parts();
    if (!platform?.packaged()) return { supported: false, installed: false, id: null, why: unknown };
    if (!(await installed())) return { supported: true, installed: false, id: null };
    const { last, error } = await tell(["status"], { deadlineMs: lookMs, beside: true });
    return error ? { supported: true, installed: true, id: null, broken: error.text || error.code } : { supported: true, installed: true, ...last, reached: Boolean(last.connected || (last.answer?.state === "ok" && !last.answer.error)) };
  }
  /** Whose is the connection `id`: "mine" (of who is signed in at this window), "other", or null: the gateway did not say. */
  async function whose(id) {
    if (!server()) return "other";
    const { status, json } = await request("GET", "/gw/machines");
    if (status === 200 && Array.isArray(json?.machines)) return json.machines.some((m) => m?.id === id) ? "mine" : "other";
    return status === 0 || status >= 500 ? null : "other"; // signed out, or a server that knows no machines
  }

  // ── What the page of the server learns ─────────────────────────────────────────────────────────────────────────────────
  let cleared = false, looking = null;
  /** The program is started once for all who ask at the same time. What it says is the same for everybody; whose it is, is not, and is asked for each. */
  const lookOnce = () => (looking ??= look().finally(() => { looking = null; }));
  /**
   * { installed, id, server, state }: of a connection that is not its own no more than that there is one ("elsewhere"). Throws when nobody can say it.
   * state: "unsupported" · "none" · "elsewhere" · "ok" · "stopped" · "away" (its service does not run, or does not answer)
   */
  async function forPage() {
    const place = async () => `${server()} ${await account()}`;
    const asks = await place(), at = await lookOnce();
    const answer = (state, more = {}) => ({ installed: at.installed, id: null, server: null, state, ...more });
    if (!at.supported) return answer("unsupported");
    if (at.broken) throw new Error("the service on this machine does not answer");
    if (!at.id) {
      // Removed from cbase: what is left of it here goes, once.
      if (at.installed && !cleared) { cleared = true; settle().catch(() => {}); }
      return answer("none");
    }
    cleared = false;
    const of = ofHere(at) ? await whose(at.id) : "other";
    if (of === null) throw new Error("the server does not answer");
    if ((await place()) !== asks) throw new Error("the sign-in or the server of this window has changed meanwhile"); // the answer is not for whoever is there now
    return of === "mine" ? answer(!at.service ? "away" : at.stopId ? "stopped" : "ok", { id: at.id, server: at.server }) : answer("elsewhere");
  }
  /** Half a connection, from whichever side, becomes a whole one or none (commands.js `settle`), and what an app that died while connecting has laid down goes. At
   *  the start of the app, and when cbase has removed this machine. */
  function settle() {
    if (job) return Promise.resolve(null); // it is being connected right now
    settling ??= (async () => {
      const done = (await installed()) ? (await tell(["settle"], { beside: true })).last?.done ?? null : null;
      const left = await attempt();
      if (left && (done === "cleared" || !(await installed()))) { first = left.first; await tidy(); }
      if (left && ["runs", "started"].includes(done)) await attempt(null);
      return done;
    })().finally(() => { settling = null; });
    return settling;
  }
  let settling = null;

  // ── What the window shows first ────────────────────────────────────────────────────────────────────────────────────────
  /** Everything the first screen needs; `fault`: why this machine cannot be connected right now. */
  async function overview() {
    await dropping; // what a cancelled attempt has laid down is still going
    const base = server(), at = await look(), p = await parts();
    const about = { ...at, host: base ? new URL(base).host : "", base };
    shown = null;
    if (!at.supported) return { ...about, fault: "SYSTEM" };
    if (at.broken) return { ...about, fault: "BROKEN" };
    if (at.id) return { ...about, whose: ofHere(at) ? await whose(at.id) : "other" };
    if (!base) return { ...about, fault: "NO_SERVER" };
    if (new URL(base).pathname !== "/") return { ...about, fault: "ADDRESS" };
    try { p.serverOrigin(base); } catch { return { ...about, fault: "NOT_ENCRYPTED" }; }
    const [me, list] = [await request("GET", "/gw/me"), await request("GET", "/gw/machines")];
    if (me.status === 401) return { ...about, fault: "SIGNED_OUT" };
    const user = me.json?.user?.username;
    if (me.status !== 200 || typeof user !== "string") return { ...about, fault: me.status === 0 ? "NO_ANSWER" : "OLD_SERVER" };
    if (list.status !== 200) return { ...about, fault: list.status === 0 ? "NO_ANSWER" : "OLD_SERVER" };
    const o = (Array.isArray(list.json?.offers) ? list.json.offers : []).find((x) => x?.target === p.target());
    const whole = o && typeof o.version === "string" && /^[0-9a-f]{64}$/.test(o.sha256) && Number.isSafeInteger(o.size) && o.size > 0;
    const offer = whole && (!at.installed || p.newer(o.version, at.version)) ? { version: o.version, sha256: o.sha256, size: o.size } : null;
    if (!offer && !at.installed) return { ...about, user: line(user), fault: "NO_PACKAGE" };
    if (offer) { const { code } = await signers(); if (code) return { ...about, user: line(user), fault: code }; }
    shown = { base, user, offer };
    // The sign-ins of the CLIs that lie here belong to whoever was connected before; they go before somebody else is (machine/sign-ins.js).
    const removes = Boolean(at.signedFor) && !(ofHere(at.signedFor) && at.signedFor.user === user);
    return { ...about, user: line(user), version: offer?.version ?? at.version, size: offer?.size ?? 0, removes };
  }

  // ── Connecting ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** The one piece of work of this window. A second click finds it running. */
  async function alone(work, { whole = false } = {}) {
    if (job) return fault("BUSY");
    const mine = { run: null, abort: new AbortController(), whole };
    job = mine;
    mine.over = (async () => { try { return await work(mine.abort.signal); } catch (e) { return mine.abort.signal.aborted ? fault("CANCELLED") : fault(e.code ?? null, e.message); } finally { if (job === mine) job = null; } })();
    return mine.over;
  }
  /** Who may have signed what is laid down here: whoever signed this app, and nobody else than before (install.sh keeps the same note). → the reason why not, or null */
  async function signers() {
    const { platform } = await parts();
    const mine = await platform.signer(ownApp);
    if (!mine) return { code: "APP_UNSIGNED" };
    let known = "";
    try { known = fs.readFileSync(path.join(platform.paths(home).service, "signer"), "utf8").trim(); } catch { /* the first one */ }
    return known && known !== mine ? { code: "OTHER_SIGNER" } : { code: null, mine };
  }
  /** Loads the package and lays it down. */
  async function load(offer, base, signal) {
    const { platform, lay, switchTo, Gateway, freeDisk } = await parts();
    const { service } = platform.paths(home);
    const { code, mine } = await signers();
    if (code) throw Object.assign(new Error(""), { code });
    first = !(await installed());
    await attempt({ pid: process.pid, first, version: offer.version });
    let told = 0;
    const version = await lay({
      service, offer, packaged: platform.packaged(), freeDisk,
      download: (file, most) => new Gateway({ server: base, key: null, fetch }).download({
        sha256: offer.sha256, file, most: Math.min(most, offer.size), signal, // no more than the person was told
        came: (bytes) => { const part = Math.min(1, bytes / offer.size); if (part - told >= 0.01) { told = part; emit("step", { step: "load", part }); } },
      }),
      came: () => emit("step", { step: "check" }),
      verify: (app) => platform.verifyPackage(app, ownApp),
    });
    signal.throwIfAborted();
    fs.writeFileSync(path.join(service, "signer"), `${mine}\n`, { mode: 0o600 });
    switchTo(service, version);
  }
  /** A note beside what is laid down: this app is at it, and was nothing here before. It outlives an app that is killed; the next one clears up (`settle`). `attempt(null)`
   *  takes it away; without an argument → the note of an app that lives no more, or null. */
  async function attempt(note) {
    const file = path.join((await paths()).service, "attempt");
    if (note === null) { fs.rmSync(file, { force: true }); return null; }
    if (note) { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, JSON.stringify(note), { mode: 0o600 }); return null; }
    try { const x = JSON.parse(fs.readFileSync(file, "utf8")); return Number.isSafeInteger(x.pid) && (x.pid === process.pid || !alive(x.pid)) ? { first: x.first === true, version: isWord(x.version) && path.basename(x.version) === x.version ? x.version : null } : null; } catch { return null; }
  }
  /** What an attempt has laid down goes again when nothing came of it. Not after a mere "no": whoever tries once more does not load it once more. */
  let first = false;
  async function tidy() {
    const { service } = await paths(), versions = path.join(service, "versions");
    if (first && (await installed())) {
      // The program looks once more under its lock: whoever has connected meanwhile, here or in a terminal, stays.
      const { error } = await tell(["uninstall", "--unconnected"], { beside: true });
      if (error && error.code !== "CONNECTED_ALREADY") return; // the note stays, and the next start tries again
    } else {
      // Not switched to yet: what is half loaded, and what was laid down whole a moment before the end.
      const note = await attempt();
      if (note) for (const n of ["download.tar.gz", "unpacked", ...(first && note.version ? [note.version] : [])]) fs.rmSync(path.join(versions, n), { recursive: true, force: true });
    }
    first = false;
    await attempt(null);
    for (const d of [versions, service]) try { fs.rmdirSync(d); } catch { /* not there, or something of before lies in it */ }
  }

  function connect() {
    if (!shown || shown.base !== server()) return fault("CHANGED"); // another server since the person has read the question
    const { base, user, offer } = shown;
    return alone(async (signal) => {
      await dropping; // the end of an attempt before this one
      await settling?.catch(() => {}); // it holds the folder of the service
      signal.throwIfAborted();
      if (offer) await load(offer, base, signal);
      emit("step", { step: "confirm" });
      const pairing = await request("POST", "/gw/machines/pairings", {});
      signal.throwIfAborted();
      if (pairing.status !== 201 || !isId(pairing.json?.pairing) || typeof pairing.json.secret !== "string") return fault(pairing.status === 0 ? "NO_ANSWER" : pairing.status === 401 ? "SIGNED_OUT" : pairing.json?.code === "FULL" ? "FULL" : "SERVER", pairing.json?.error);
      const { last, error } = await tell(["connect", base, `--pairing=${pairing.json.pairing}`, `--user=${user}`], { input: pairing.json.secret });
      if (job?.abort.signal !== signal) return fault("CANCELLED"); // `drop` has stopped waiting for it: what stands here now may be a later attempt's, and what is left the next start clears
      if (error || last.autostart !== true) {
        // Whole or not at all: the server may have said yes already when this ended.
        const { whole, half, told } = await undo();
        if (half) return fault("HALF");
        if (!whole) return { ...(error ? { error } : fault("NO_AUTOSTART")), untold: !told };
      }
      first = false;
      await attempt(null);
      emit("step", { step: "start" });
      for (let i = 0; i < 40 && !signal.aborted; i++) {
        const now = await look();
        if (now.reached) return { connected: true };
        if (!now.id && !now.broken) return fault("SERVER"); // removed again already
        await pause(500);
      }
      return { connected: false }; // it is connected and will find its server; the state says so
    });
  }
  /** What is left of an attempt goes. → { whole: nothing is left to do, the service runs already · half: it could not be taken back · told: the server knows } */
  async function undo() {
    const now = await look();
    if (now.id && now.service) return { whole: true };
    if (!now.id && !now.broken) return { told: true };
    const { last, error } = await tell(["disconnect"], { beside: true });
    return error ? { half: true } : { told: last.told !== false };
  }

  // ── Permissions ────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** This machine at its gateway, or null; with the workspaces and projects of the account. */
  async function atGateway(id) {
    const { status, json } = await request("GET", "/gw/machines");
    const m = status === 200 && Array.isArray(json?.machines) ? json.machines.find((x) => x?.id === id) : null;
    return m && Array.isArray(m.grants) && Number.isSafeInteger(m.rev) ? m : null;
  }
  const named = (x) => (x && typeof x === "object" && isId(x.id) && typeof x.name === "string" ? { ref: x.id, name: line(x.name) } : null);
  /** { places: [{ ref, name, projects: [{ ref, name }] }], allowed, asked } — `allowed` is what the machine says, `asked` what stands at the gateway and is not. */
  async function places() {
    const at = await look();
    if (!at.id || !ofHere(at)) return fault("NOT_CONNECTED");
    const [m, all] = [await atGateway(at.id), await request("GET", "/api/workspaces")];
    if (!m) return fault("NOT_CONNECTED");
    if (all.status !== 200 || !Array.isArray(all.json)) return fault("NO_ANSWER");
    const allowed = at.grants.map((g) => ({ grant: g.grant, kind: g.kind, ref: g.ref, name: line(g.name) }));
    const has = (g) => allowed.some((a) => a.kind === g.kind && a.ref === g.ref);
    return {
      name: line(at.name, 40), stopped: Boolean(at.stopId), service: at.service, allowed,
      asked: m.grants.filter((g) => KINDS.includes(g?.kind) && isId(g.ref) && !has(g)).map((g) => ({ kind: g.kind, ref: g.ref, name: line(g.name) })),
      places: all.json.flatMap((w) => { const own = named(w); return own ? [{ ...own, projects: (Array.isArray(w.projects) ? w.projects : []).map(named).filter(Boolean) }] : []; }),
    };
  }
  /** `chosen`: [{ kind, ref }]. What is not asked for at the gateway yet is asked for there; then the service has to hear of it, and then it asks the person. */
  function allow({ chosen } = {}) {
    if (!Array.isArray(chosen) || !chosen.length || chosen.length > 200 || !chosen.every((c) => KINDS.includes(c?.kind) && isId(c.ref))) return fault("BODY");
    return alone(async (signal) => {
      const now = await places();
      if (now.error) return now;
      if (now.stopped) return fault("STOPPED");
      if (!now.service) return fault("NOT_RUNNING");
      const names = new Map([...now.asked.map((g) => [`${g.kind} ${g.ref}`, g.name]), ...now.places.flatMap((w) => [[`workspace ${w.ref}`, w.name], ...w.projects.map((p) => [`project ${p.ref}`, p.name])])]);
      const wanted = chosen.map(({ kind, ref }) => ({ kind, ref, name: names.get(`${kind} ${ref}`) }));
      if (wanted.some((w) => !w.name)) return fault("CHANGED"); // gone meanwhile
      const { id } = await look();
      const wrong = await wish(id, wanted);
      if (wrong) return wrong;
      for (let i = 0; i < 40; i++) {
        signal.throwIfAborted();
        const at = await look();
        const grants = wanted.map((w) => (at.open ?? []).find((g) => g.kind === w.kind && g.ref === w.ref)?.grant);
        if (grants.every(isId)) {
          const { last, error } = await tell(["allow", ...grants.map((g) => `--grant=${g}`)]); // the ids are random and may begin with a dash
          return error ? { error } : { noted: last.noted };
        }
        await pause(500);
      }
      return fault("NOT_HEARD");
    });
  }
  /** The wishes at the gateway: all that stand there, and these. → what went wrong, or null */
  async function wish(id, wanted) {
    for (let round = 0; round < 3; round++) {
      const m = await atGateway(id);
      if (!m) return fault("NOT_CONNECTED");
      const missing = wanted.filter((w) => !m.grants.some((g) => g.kind === w.kind && g.ref === w.ref));
      if (!missing.length) return null;
      const { status, json } = await request("PUT", `/gw/machines/${encodeURIComponent(id)}/grants`, { rev: m.rev, grants: [...m.grants.map(({ kind, ref, name }) => ({ kind, ref, name })), ...missing] });
      if (status === 200) return null;
      if (json?.code !== "REV") return fault(status === 0 ? "NO_ANSWER" : "SERVER", json?.error);
    }
    return fault("CHANGED");
  }
  const plain = async (args, take = (x) => x) => { const { last, error } = await tell(args); return error ? { error } : take(last); };
  /** What restricts asks nobody; what still runs there is named. */
  const takeBack = ({ grant } = {}) => (isId(grant) ? alone(() => plain(["allow", `--take-back=${grant}`], leftOf), { whole: true }) : fault("BODY"));

  function phone() {
    return alone(async () => {
      const { qr } = await parts();
      const { last, error } = await tell(["phone"], { line: (x) => { if (typeof x?.text === "string") emit("code", { rows: qr(x.text), until: x.until }); } });
      return error ? { error } : { phone: last.phone ? line(last.phone, 40) : null };
    });
  }

  // ── Stopping, starting, ending ─────────────────────────────────────────────────────────────────────────────────────────
  const leftOf = (l) => ({
    ended: Boolean(l.ended), signIns: ["stay", "gone", "failed"].includes(l.signIns) ? l.signIns : null, done: l.done !== false, sure: l.sure !== false, noted: l.noted !== false, silent: Boolean(l.silent), told: l.told !== false,
    left: [...(l.processes ?? []).map((p) => `${line(p.name)} (${p.pid})`), ...(l.projects ?? []).map((n) => line(n)), ...(l.containers ?? []).map((n) => line(n))],
  });
  /**
   * The emergency stop. It waits for nothing in this window, needs no server, and goes on when the window or the app goes. The program of the service does it, and ends a
   * service that hangs; where no program is left, or that one fails, the app does the same itself. Only a look that found nothing says "NOTHING".
   * A press while one is at work gets its answer; after that each one begins anew.
   */
  let stopping = null;
  function halt() {
    stopping ??= (async () => {
      void drop();
      const file = await installed().catch(() => null);
      if (file) {
        const { last, error } = await program(file)(["stop"], { deadlineMs: stopMs }).over;
        if (!error) return leftOf(last);
      }
      const { platform, stopHere } = await parts();
      if (!platform) return fault("SYSTEM");
      const left = await stopHere({ platform, paths: platform.paths(home) });
      return left ? leftOf(left) : fault("NOTHING");
    })().finally(() => { stopping = null; });
    return stopping;
  }
  const begin = () => alone(() => plain(["start"]));
  const again = () => alone(async () => { const r = await plain(["settle", "--again"]); return r.error || r.done === "started" || r.done === "runs" ? r : fault("NO_AUTOSTART"); }, { whole: true });
  const disconnect = ({ signOut } = {}) => alone(() => plain(["disconnect", ...(signOut === true ? ["--sign-out"] : [])], leftOf), { whole: true });
  /** The service, its key and its sign-ins go; the copies, the log and the trash are the person's and are named. */
  const uninstall = () => alone(() => plain(["uninstall"], (x) => ({ told: x.told !== false, docker: Boolean(x.docker), signedOut: x.signedOut !== false, stays: [...x.copies, x.logs, ...(x.trash ? [x.trash] : [])].map((p) => line(p, 1_000)) })), { whole: true });

  // ── What is there, and what ran ────────────────────────────────────────────────────────────────────────────────────────
  const check = async () => {
    const { last, error } = await tell(["check"], { beside: true });
    if (error) return { error };
    const cli = (x) => ({ set: Boolean(x?.version), signedIn: x?.signedIn ?? null });
    return {
      docker: last.docker ? Boolean(last.docker.running) : null, tools: last.tools.map((t) => ({ name: line(t.name), found: Boolean(t.found) })),
      claude: cli(last.cli?.claude), codex: cli(last.cli?.codex), permissions: last.permissions.map((p) => ({ id: line(p.id), state: line(p.state) })),
    };
  };
  const permission = ({ id } = {}) => (isWord(id) ? alone(() => plain(["permission", id])) : fault("BODY"));
  async function log() {
    const [entries, whole] = await Promise.all([tell(["log", "--last=300"], { beside: true }), tell(["verify"], { beside: true })]);
    if (entries.error) return { error: entries.error };
    const text = (e) => [e.event, e.purpose, e.program, e.name, e.command && `$ ${e.command}`, e.reason, e.exit && (e.exit.ended === "self" ? `exit ${e.exit.code ?? "?"}` : e.exit.ended)].filter(Boolean).map((x) => line(x, 400)).join("  ");
    return { entries: entries.lines.filter((e) => e && typeof e === "object").reverse().map((e) => ({ at: e.t, text: text(e) })), whole: whole.last ? whole.last.ok === true : null };
  }

  /**
   * What runs for the window is broken off, but for what has to come to its end. → when it is over, with nothing half left, or after `dropMs`: a question of the system may
   * stand on the screen for hours, and neither the window nor the app hangs on it. The program brings it to its end by itself then, or the next start does (`settle`).
   * One after the other: the clean-up of an earlier attempt never runs beside a later one.
   */
  let dropping = Promise.resolve();
  function drop() {
    const now = job;
    if (now && !now.whole) { now.abort.abort(); now.run?.stop(); }
    let late = false, clock = null;
    const time = new Promise((r) => { clock = setTimeout(() => { late = true; if (now && job === now) { job = null; first = false; } r(); }, dropMs); });
    const over = dropping.then(() => now?.over).then(() => (late ? null : tidy())).catch(() => {});
    dropping = Promise.race([over, time]).then(() => { clearTimeout(clock); });
    return dropping;
  }

  const actions = {
    look: overview, places, check, log, connect, allow, takeBack, phone, halt, begin, again, disconnect, uninstall, permission,
    cancel: async () => { await drop(); return { ok: true }; },
    openLog: async () => { openFolder((await paths()).logs); return { ok: true }; },
  };
  return {
    /** A call of the window's page. An answer in any case. */
    async call(action, args) {
      if (typeof action !== "string" || !Object.hasOwn(actions, action)) return fault("BODY");
      try { return await actions[action](args); } catch (e) { return fault(e?.code ?? null, e?.message); }
    },
    forPage, settle, halt, drop,
    /** Something runs, or an attempt has left something that goes with the window. */
    busy: () => job !== null || first,
    working: () => job !== null,
    /** Is this machine connected for whoever is signed in at this window? The page may then ask for a folder. */
    isMine: async () => { const at = await look(); return Boolean(at.id) && ofHere(at) && (await whose(at.id)) === "mine"; },
  };
}
