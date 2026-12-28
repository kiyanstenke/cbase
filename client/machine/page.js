// The page of the window for connected machines: what it shows and which button calls what. It knows nothing by itself, it asks (`cbaseMachine.call`, desk.js) and
// draws the answer. Text from anywhere else becomes text, never markup.
//
// `route` draws the screen that fits what was wanted AND what is: the page of the server may ask for "allow" at a machine that is not connected yet.
// A press counts only when the screen has stood for a moment (`READ_MS`): a window can come up under a finger that was about to click elsewhere.
"use strict";

const READ_MS = 600;
let lang = "en", texts = null, wanted = "connect", booted = false, drawn = 0, turn = 0;

const t = (text, params = {}) => (texts?.[text] ?? text).replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m);
const call = (action, args) => window.cbaseMachine.call(action, args);
const time = (ms) => new Date(ms).toLocaleString(lang, { dateStyle: "medium", timeStyle: "short" });

/** el("p.dim", "text", child …); an object among them is its attributes and handlers. */
function el(what, ...parts) {
  const [tag, ...classes] = what.split(".");
  const n = document.createElement(tag);
  if (classes.length) n.className = classes.join(" ");
  for (const p of parts.flat()) {
    if (p === null || p === undefined || p === false) continue;
    if (typeof p !== "object") n.append(String(p));
    else if (p.nodeType) n.append(p);
    else for (const [k, v] of Object.entries(p)) { if (typeof v === "function") n.addEventListener(k, v); else if (k in n) n[k] = v; else n.setAttribute(k, v); }
  }
  return n;
}
/** A button; `run` gets it switched off until it is through. What changes something waits until the screen could be read. */
const button = (kind, text, run) => el(`button.${kind}`, text, {
  type: "button",
  async click(ev) {
    if (performance.now() - drawn < READ_MS) return;
    const b = ev.currentTarget;
    b.disabled = true;
    try { await run(b); } finally { b.disabled = false; }
  },
});
const close = () => button("plain", t("Close"), () => call("close"));
const hint = (kind, ...text) => el(`div.hint.${kind}`, text.map((x) => (typeof x === "string" ? el("p", x) : x)));
function draw(...parts) {
  drawn = performance.now();
  turn++;
  document.getElementById("page").replaceChildren(...parts.flat().filter(Boolean));
}
const foot = (...buttons) => el("div.line.right.end", buttons);
const row = (name, right, under = null) => el("div.row", el("div.grow.full", el("div", name), under && el("div.dim.small", under)), right);

// ── What went wrong, in words ────────────────────────────────────────────────────────────────────────────────────────────────
const FAULTS = {
  SYSTEM: () => t("cbase cannot connect a machine with this system yet."),
  BROKEN: () => t("The service on this machine cannot be asked. Remove it and connect again."),
  NO_SERVER: () => t("The app is not connected to a server yet. Choose one first."),
  ADDRESS: () => t("The address of the server has to stand without a path to connect a machine."),
  NOT_ENCRYPTED: () => t("The connection to this server is not encrypted. A machine can only be connected over https."),
  SIGNED_OUT: () => t("Sign in to cbase first."),
  NO_ANSWER: () => t("The server does not answer. Try again in a moment."),
  OLD_SERVER: () => t("This server is too old for connecting machines. It has to be updated first."),
  NO_PACKAGE: () => t("This server has no package for this system yet."),
  APP_UNSIGNED: () => t("This copy of the app is not signed, so it cannot check who made the service. Connect with a signed one."),
  OTHER_SIGNER: () => t("The service that was on this machine came from somebody else than this app. Remove it first."),
  SIGNATURE: () => t("The package was not signed by the people who made this app, or Apple has not checked it. Nothing was installed."),
  ROOM: () => t("There is too little room on the disk of this machine."),
  NOT_CONFIRMED: () => t("It was not confirmed, so nothing has changed."),
  NEEDS_TERMINAL: () => t("This system cannot ask you here yet. Use the command cbase-machine in a terminal."),
  NOT_RUNNING: () => t("The service on this machine does not run."),
  NOT_CONNECTED: () => t("This machine is not connected here."),
  CONNECTED_ALREADY: () => t("This machine is connected already."),
  OTHER_USER: () => t("Somebody else is signed in now. Open this window again."),
  CHANGED: () => t("Something has changed meanwhile. Look at it once more."),
  TOO_MANY: () => t("Too many attempts. Wait an hour."),
  FULL: () => t("No more machines can be connected to this account."),
  NO_AUTOSTART: () => t("The system did not start the service. Allow it in the System Settings under Login Items, then try again."),
  NOT_HEARD: () => t("The service has not heard of it yet. Is this machine online?"),
  STOPPED: () => t("Agents are stopped on this machine."),
  BUSY: () => t("Something else is being done right now."),
  MISSING: () => t("There is no service of cbase on this machine."),
  NOTHING: () => t("There is no service of cbase in its place on this machine, and nobody answers there."),
  SILENT: () => t("The service on this machine does not answer. Stop the agents: that ends the service too."),
  AGAIN: () => t("The service has just ended, for a newer version perhaps. Try again in a moment."),
  HALF: () => t("It could not be taken back. Look at it once more: this machine may be connected."),
  UNTOLD: () => t("The server did not answer at the end. If it lists this machine, remove it there."),
  SIGN_INS: () => t("The sign-ins of Claude Code and Codex of the account before could not be removed, so nothing was connected."),
  LEFT: (e) => t("This machine is disconnected, but not removed yet, because something still runs: {names}", { names: (e.names ?? []).join(", ") }),
};
const said = (e) => FAULTS[e.code]?.(e) ?? (e.text ? t("It did not work: {reason}", { reason: e.text }) : t("It did not work."));

/** Runs one call with its button off; what went wrong stands above the buttons until the next try. */
async function press(action, args, then) {
  for (const h of document.querySelectorAll("#fault")) h.remove();
  const at = turn, r = await call(action, args);
  if (at !== turn) return;
  if (!r?.error) { await then(r); return; }
  if (r.error.code === "CANCELLED") return;
  failed(said(r.error));
}
function failed(text) {
  for (const old of document.querySelectorAll("#fault")) old.remove();
  const h = hint("bad", text);
  h.id = "fault";
  h.setAttribute("role", "alert");
  const f = document.querySelector("#page > .end");
  if (f) f.before(h); else document.getElementById("page").append(h);
}

// ── Connecting ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const reach = () => [
  t("Once a project is allowed, any agent outside a project container on this server can reach this machine, and so can anyone who takes over the server."),
  t("What runs here runs as you: it can read and change what you can."),
];
function connectScreen(at) {
  const size = at.size ? Math.max(1, Math.round(at.size / 1048576)) : 0;
  draw(
    el("h1", t("Connect this machine to cbase?")),
    el("div.card", row(t("Server"), el("span.copyable", at.host)), row(t("Account"), el("span.copyable", at.user))),
    el("p", t("Chats can then work on this machine, in the projects you allow afterwards: with Claude Code, Codex and OpenRouter. Nothing is allowed yet.")),
    hint("warn", ...reach()),
    at.removes ? hint("warn", t("Somebody else was connected here before. Their sign-ins of Claude Code and Codex are removed now.")) : null,
    hint("note", size ? t("This loads the service of cbase ({size} MB) and starts it whenever you sign in to this machine.", { size }) : t("The service of cbase then starts whenever you sign in to this machine."),
      t("Your system asks you once more before anything is connected.")),
    foot(button("plain", t("Not now"), () => call("close")), button("main", t("Connect"), () => connecting(at))),
  );
}
const STEPS = { load: () => t("Loading the service …"), check: () => t("Checking who made it …"), confirm: () => t("Confirm it in the window of your system."), start: () => t("Starting the service …") };
let step = null; // draws what comes from the main process while something runs
async function connecting(at) {
  const line = el("p.dim", { id: "step", role: "status" }, STEPS.load()), bar = el("progress", { max: 1, value: 0 });
  bar.hidden = !at.size;
  const cancel = button("plain", t("Cancel"), () => call("cancel"));
  draw(el("h1", t("Connecting this machine")), line, bar, foot(cancel));
  if (!at.size) line.textContent = STEPS.confirm();
  const here = turn;
  step = (s) => { if (here !== turn) return; line.textContent = STEPS[s.step](); bar.hidden = s.step !== "load"; if (s.part) bar.value = s.part; if (s.step === "start") cancel.replaceWith(close()); }; // it is connected by now
  const r = await call("connect");
  step = null;
  if (here !== turn) return;
  if (r.error) {
    if (r.error.code === "CANCELLED") { await route(); return; }
    draw(el("h1", t("This machine was not connected")), hint("bad", said(r.error)), r.untold && hint("warn", UNTOLD()), foot(close(), button("main", t("Try again"), route)));
    return;
  }
  const c = await call("check");
  draw(
    el("h1", t("This machine is connected")),
    r.connected ? null : hint("warn", t("The service has not reached the server yet. It keeps trying.")),
    c.error ? null : checks(c),
    el("p", t("Nothing is allowed yet. Choose the projects agents may work in here.")),
    foot(button("plain", t("Later"), () => call("close")), button("main", t("Choose projects"), allowScreen)),
  );
}
const UNTOLD = () => t("The server could not be told. Remove the machine in cbase too.");
const PERMISSIONS = { desktop: () => t("Folder Desktop"), documents: () => t("Folder Documents"), downloads: () => t("Folder Downloads"), "local-network": () => t("Local network") };
const STATES = { ok: () => t("allowed"), denied: () => t("refused"), unasked: () => t("not asked yet") };
/** What is there, and the permissions of the system: asked for one by one, and only by a press. */
function checks(c) {
  const there = (yes) => el("span.state", yes ? t("there") : t("missing"));
  const cli = (name, x) => row(name, el("span.state", !x.set ? t("not set up") : x.signedIn === null ? t("no answer") : x.signedIn ? t("signed in") : t("not signed in")));
  return el("div.card", c.tools.map((x) => row(x.name, there(x.found))), row("Docker", el("span.state", c.docker ? t("runs") : t("does not run"))), cli("Claude Code", c.claude), cli("Codex", c.codex), row("OpenRouter", el("span.state", t("over the server")), t("Nothing to set up here.")),
    c.permissions.map((p) => {
      const state = el("span.state", STATES[p.state]?.() ?? p.state);
      const ask = p.state === "unasked" && button("plain", t("Ask"), (b) => press("permission", { id: p.id }, (r) => { state.textContent = STATES[r.state]?.() ?? r.state; b.remove(); }));
      return row(PERMISSIONS[p.id]?.() ?? p.id, [state, ask].filter(Boolean).length > 1 ? el("div.line", state, ask) : state);
    }));
}

// ── What may work here ───────────────────────────────────────────────────────────────────────────────────────────────────────
async function allowScreen() {
  const p = await call("places");
  if (p.error) { faultScreen(p.error); return; }
  if (p.stopped) { startScreen(); return; }
  const has = (kind, ref) => p.allowed.some((g) => g.kind === kind && g.ref === ref), asked = (kind, ref) => p.asked.some((g) => g.kind === kind && g.ref === ref);
  const ticks = [];
  const tick = (kind, x, inset, within) => {
    if (has(kind, x.ref) || within) return el(`div.row${inset ? ".inset" : ""}`, el("div.grow.full", el("div", x.name)), el("span.state", t("allowed")));
    const box = el("input", { type: "checkbox", checked: asked(kind, x.ref) });
    ticks.push({ box, kind, ref: x.ref });
    return el(`label.row${inset ? ".inset" : ""}`, box, el("div.grow.full", el("div", kind === "workspace" ? t("Everything in {name}", { name: x.name }) : x.name), asked(kind, x.ref) && el("div.dim.small", t("asked for in cbase"))));
  };
  const cards = p.places.map((w) => el("div.stack", el("h2", w.name), el("div.card", tick("workspace", w, false, false), w.projects.map((x) => tick("project", x, true, has("workspace", w.ref))))));
  draw(
    el("h1", t("Which projects may agents work in on this machine?")),
    hint("warn", ...reach()),
    p.service ? null : hint("bad", t("The service on this machine does not run.")),
    cards.length ? el("div.stack", cards) : el("p.dim", t("There is no workspace yet.")),
    foot(button("plain", t("Cancel"), route0), button("main", t("Allow"), async () => {
      const chosen = ticks.filter((x) => x.box.checked).map(({ kind, ref }) => ({ kind, ref }));
      if (!chosen.length) { failed(t("Choose at least one project.")); return; }
      await press("allow", { chosen }, async () => { if (wanted === "allow") await call("close"); else await route0(); });
    })),
  );
}

// ── An iPhone ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function phoneScreen() {
  const line = el("p", { id: "step", role: "status" }, STEPS.confirm()), code = el("canvas", { id: "code", hidden: true });
  code.setAttribute("role", "img");
  code.setAttribute("aria-label", t("Code for the iPhone"));
  draw(el("h1", t("Let an iPhone approve for this machine")), el("p", t("With it you can allow projects on this machine from anywhere, with Face ID.")), line, code,
    hint("warn", t("Whoever scans this code may allow projects on this machine.")), foot(button("plain", t("Cancel"), async () => { await call("cancel"); await route0(); })));
  const here = turn;
  step = (s) => {
    if (here !== turn || !s.rows) return;
    line.textContent = t("Scan it with cbase on your iPhone, in the settings of this machine, before {time}.", { time: new Date(s.until).toLocaleTimeString(lang, { timeStyle: "short" }) });
    const n = s.rows.length + 8, c = code.getContext("2d");
    code.width = code.height = n * 8;
    c.fillStyle = "#ffffff"; c.fillRect(0, 0, n * 8, n * 8); c.fillStyle = "#000000";
    s.rows.forEach((r, y) => r.forEach((on, x) => { if (on) c.fillRect((x + 4) * 8, (y + 4) * 8, 8, 8); }));
    code.hidden = false;
  };
  const r = await call("phone");
  step = null;
  if (here !== turn) return;
  if (r.error?.code === "CANCELLED") return;
  const again = button("main", t("Try again"), phoneScreen);
  if (r.error) draw(el("h1", t("No iPhone was added")), hint("bad", said(r.error)), foot(close(), again));
  else if (!r.phone) draw(el("h1", t("No iPhone was added")), el("p", t("Nobody scanned the code in time.")), foot(close(), again));
  else draw(el("h1", t("{phone} may now approve", { phone: r.phone })), el("p", t("Every approval from it is shown on this machine.")), foot(button("main", t("Done"), () => call("close"))));
}

// ── Stopping and starting ────────────────────────────────────────────────────────────────────────────────────────────────────
const NOT_REACHED = () => t("Not reached by this: containers started without Compose, simulators, apps opened by the system, and what an agent handed to the system to start later.");
function stopScreen() {
  draw(el("h1", t("Stop the agents on this machine?")), el("p", t("Everything cbase has started here ends, for every account. Unsaved work in it is lost. Nothing starts again before you allow it here.")), el("p.dim.small", NOT_REACHED()),
    foot(button("plain", t("Cancel"), route0), button("main", t("Stop"), stopAgain)));
}
async function stopAgain() { stopping(); const here = turn, r = await call("halt"); if (here === turn) stopped(r); }
/** The menu has stopped already: this only tells of it. */
async function halting() { stopping(); const here = turn, r = await call("halted"); if (here === turn) stopped(r); }
const stopping = () => draw(el("h1", t("Stopping …")), el("p.dim", t("Everything cbase has started on this machine is being ended.")), el("p.dim", t("With Docker this can take a few minutes. It goes on when this window is closed.")), foot(close()));
function stopped(r) {
  if (r.error?.code === "NOTHING") { draw(el("h1", t("No service of cbase was found")), hint("note", said(r.error)), foot(close())); return; }
  if (r.error) { draw(el("h1", t("It could not be stopped")), hint("bad", said(r.error)), foot(close(), button("main", t("Try again"), stopAgain))); return; }
  draw(el("h1", r.left.length ? t("Stopped, but for some") : t("The agents are stopped")), leftovers(r), r.ended && hint("note", t("The service did not answer, so it was ended too.")),
    r.noted ? el("p", t("Nothing starts again before you allow it here.")) : hint("bad", t("The stop could not be written down. Is the disk full? Agents may run again as soon as the service starts.")),
    el("p.dim.small", NOT_REACHED()), foot(close(), r.left.length || !r.noted ? button("main", t("Try again"), stopAgain) : null));
}
const leftovers = (r) => el("div.stack", r.left.length ? hint("bad", t("Still running:"), ...r.left.map((x) => el("p.copyable", x))) : null, r.silent && hint("warn", t("Docker does not answer. A container may come back when it starts.")),
  !r.sure && hint("note", t("This system cannot show everything. What detached itself may still run.")));
function startScreen() {
  draw(el("h1", t("Let agents run on this machine again?")), el("p", t("They were stopped. What was allowed before then counts again.")),
    foot(button("plain", t("Cancel"), route0), button("main", t("Let them run"), () => press("begin", undefined, async () => { if (wanted === "start") await call("close"); else await route0(); }))));
}

// ── Where it stands ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function stateScreen(at) {
  const mine = at.whose === "mine", host = (() => { try { return new URL(at.server).host; } catch { return at.server; } })();
  const back = (g) => button("plain.danger", t("Take back"), () => press("takeBack", { grant: g.grant }, async (r) => { if (r.left.length || r.silent) draw(el("h1", t("Taken back")), leftovers(r), foot(button("main", t("Done"), route0))); else await route0(); }));
  draw(
    el("h1", at.hung ? t("The service does not answer") : !at.service ? t("The service does not run") : at.stopId ? t("The agents are stopped") : at.reached ? t("This machine is connected") : t("The server is not reached")),
    at.whose === "other" ? hint("note", t("This connection belongs to {user} on {host}. You are somewhere else in this window.", { user: at.user, host })) : null,
    at.whose === null ? hint("note", t("The server of this window does not answer, so projects cannot be chosen right now.")) : null,
    el("div.card", row(t("Name"), el("span.state", at.name)), row(t("Server"), el("span.state.copyable", host)), row(t("Account"), el("span.state", at.user)),
      row(t("Version"), el("span.state", at.version), at.update ? t("{version} takes over as soon as no agent works.", { version: at.update }) : null)),
    el("div.stack", el("h2", t("Allowed here")), at.grants.length ? el("div.card", at.grants.map((g) => row(g.kind === "workspace" ? t("Everything in {name}", { name: g.name }) : g.name, at.service && back(g),
      g.way === "phone" ? t("with {phone}, {time}", { phone: g.phone, time: time(g.at) }) : t("on this machine, {time}", { time: time(g.at) })))) : el("p.dim", t("Nothing. No agent can work here."))),
    at.phones.length ? el("div.stack", el("h2", t("iPhones that may approve")), el("div.card", at.phones.map((p) => row(p.name, null)))) : null,
    at.service && at.stopId ? el("div.line", button("main", t("Let agents run again"), startScreen)) : null,
    at.hung ? hint("bad", t("It hangs, and what it has started may still run. Stop the agents, or start the service anew: both end it.")) : null,
    !at.service ? el("div.line", button("main", at.hung ? t("Start it anew") : t("Start the service"), () => press("again", undefined, route0))) : null,
    mine && at.service && !at.stopId ? el("div.line", button("main", t("Choose projects"), allowScreen), button("plain", t("Add an iPhone"), phoneScreen)) : null,
    el("div.line", at.stopId ? null : button("plain", t("Stop the agents"), stopScreen), button("plain", t("What is there"), checkScreen), button("plain", t("What ran here"), logScreen)),
    el("div.line", button("danger", t("Disconnect"), () => endScreen(false)), button("danger", t("Remove from this machine"), () => endScreen(true))),
    foot(close()),
  );
}
async function checkScreen() {
  const c = await call("check");
  if (c.error) { faultScreen(c.error); return; }
  draw(el("h1", t("What is there on this machine")), checks(c), foot(button("plain", t("Back"), route0)));
}
async function logScreen() {
  wanted = "connect";
  const l = await call("log");
  if (l.error) { faultScreen(l.error); return; }
  draw(el("h1", t("What ran here")), l.whole === false ? hint("bad", t("This log was changed or damaged.")) : null,
    l.entries.length ? el("div.card", l.entries.map((e) => el("div.row", el("div.grow.full", el("div.copyable", e.text), el("div.dim.small", time(e.at)))))) : el("p.dim", t("Nothing yet.")),
    foot(button("plain", t("Show the files"), () => call("openLog")), button("plain", t("Back"), route0)));
}
function endScreen(all) {
  const out = el("input", { type: "checkbox" });
  draw(el("h1", all ? t("Remove cbase from this machine?") : t("Disconnect this machine?")),
    el("p", t("Everything cbase has started here ends, and every permission goes. Chats that worked here cannot go on here.")),
    el("p", all ? t("The service, its key and the sign-ins of Claude Code and Codex made for it are deleted. The copies of your projects and the log stay.") : t("The copies of your projects, the log and the service stay. You can connect again at any time.")),
    all ? null : el("div.card", el("label.row", out, el("div.grow.full", el("div", t("Also sign out of Claude Code and Codex here")), el("div.dim.small", t("Otherwise the sign-ins made for cbase stay on this machine for the next time you connect. Another account never gets them."))))),
    foot(button("plain", t("Cancel"), route0), button("main", all ? t("Remove") : t("Disconnect"), () => press(all ? "uninstall" : "disconnect", all ? undefined : { signOut: out.checked }, (r) => {
      const untold = r.told ? null : hint("warn", UNTOLD());
      if (all) draw(el("h1", t("Removed from this machine")), el("p", t("What stays, because it is yours:")), el("div.card", r.stays.map((x) => el("div.row", el("div.grow.full", el("div.copyable", x)))), r.docker && row(t("The data your projects keep in Docker"), null)),
        r.signedOut ? null : hint("bad", OUT.failed()), untold, foot(close()));
      else draw(el("h1", t("This machine is disconnected")), leftovers(r), r.signIns && hint(r.signIns === "failed" ? "bad" : "note", OUT[r.signIns]()), untold, foot(close()));
    }))));
}
const OUT = { stay: () => t("The sign-ins of Claude Code and Codex made for cbase are still on this machine."), gone: () => t("The sign-ins of Claude Code and Codex made for cbase are gone from this machine."), failed: () => t("The sign-ins of Claude Code and Codex could not be removed. End them in your accounts there.") };
function faultScreen(e, at = null) {
  draw(el("h1", t("That does not work right now")), hint("bad", said(e)),
    foot(at?.installed && !at.id && ["BROKEN", "OTHER_SIGNER"].includes(e.code) ? button("danger", t("Remove from this machine"), () => endScreen(true)) : null, close(), button("main", t("Try again"), route)));
}

// ── The way in ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** What was wanted first is done or was left: from now on the state is what counts. */
const route0 = () => { wanted = "connect"; return route(); };
async function route() {
  draw(el("p.dim.center", t("One moment …")));
  const here = turn, at = await call("look");
  if (here !== turn) return;
  if (at.error) { faultScreen(at.error); return; }
  if (at.fault) { faultScreen({ code: at.fault }, at); return; }
  if (!at.id) { connectScreen(at); return; }
  if (wanted === "stop" && !at.stopId) stopScreen();
  else if (wanted === "start" && at.stopId && at.service) startScreen();
  else if (wanted === "allow" && at.whose === "mine") await allowScreen();
  else if (wanted === "phone" && at.whose === "mine" && at.service) await phoneScreen();
  else stateScreen(at);
}
window.cbaseMachine.onEvent((event, data) => {
  if (event === "step" || event === "code") step?.(data);
  if (event === "raised") drawn = performance.now(); // it comes up under a finger now
  if (event === "stopping") { if (booted) void halting(); else wanted = event; }
  if (event === "log") void logScreen();
});
window.addEventListener("keydown", (ev) => { if (ev.key === "Escape") void call("close"); });
void (async () => {
  const at = await call("boot");
  ({ lang, texts } = at);
  if (wanted !== "stopping") ({ wanted } = at); // the menu may have stopped while this window was coming up
  booted = true;
  document.documentElement.lang = lang;
  if (wanted === "stopping") await halting(); else if (wanted === "log") await logScreen(); else await route();
})();
