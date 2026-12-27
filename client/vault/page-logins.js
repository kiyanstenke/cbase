// The page "logins": the list, one login, its form, where it is allowed, the permission without asking, devices, log, and the rare things.
// The list needs no open vault; a value is asked for one by one and leaves the page with its screen, or when the vault locks.
"use strict";
(() => {
  const { t, h, put, call, button, hint, field, tick, show, ask, form, when, day, hostOf } = V;
  const byName = (a, b) => hostOf(a.sites[0]).localeCompare(hostOf(b.sites[0])) || a.username.localeCompare(b.username);
  V.byName = (entries) => [...entries].sort(byName);
  const entry = (id) => V.state.entries.find((e) => e.id === id);
  /** Runs an action that answers with the state, opening the vault in between. true = done. Where something else stands on the server by now,
   *  the refusal brings the state along: `again(why)` draws the screen from it and says what happened. */
  const change = async (run, problem, again) => {
    const r = await V.opened(run);
    if (r.ok) { V.state = r.state ?? r; return true; }
    if (r.quiet) return false;
    if (r.state) { V.state = r.state; if (r.state.trouble) V.trouble(r.state.trouble, V.logins); else again(V.errorText(r)); } else V.tell(problem, hint("bad", V.errorText(r)));
    return false;
  };
  const header = (title, back) => h("div.tight", back && h("div", button("link", `‹ ${t("Back")}`, back)), h("h1", title));
  V.header = header;

  // ── Where a login is allowed ──
  // The names come from the user's environment, which can take long or be asleep: nothing waits for them. What shows some draws itself again.
  let places = null, asking = null, whose = null; // null = not known; `whose`: the account they belong to
  let search = "", tab = "logins"; // of the list
  const showing = new Set(); // { node, draw }
  const loadPlaces = () => {
    ours();
    asking ??= (async () => {
      const mine = whose, r = await call("places", { userId: mine });
      if (mine !== whose || mine !== V.state?.user.id) return; // asked for the former account
      places = r.ok ? r.places : null;
      asking = null;
      withNames?.();
      for (const s of showing) if (s.node.isConnected) s.draw(); else showing.delete(s);
    })();
  };
  /** Names of workspaces and the search belong to one account: under another they are gone. */
  const ours = () => {
    if (whose === V.state.user.id) return;
    whose = V.state.user.id;
    places = asking = null;
    search = "";
  };
  const unnamed = () => (asking ? t("One moment…") : t("The names of the workspaces cannot be loaded right now."));
  const nameOf = ({ kind, id }) => {
    if (kind === "all") return t("Everywhere");
    for (const w of places ?? []) {
      if (kind === "workspace" && w.id === id) return w.name;
      const p = kind === "project" && w.projects.find((x) => x.id === id);
      if (p) return `${w.name} / ${p.name}`;
    }
    return null;
  };
  /** For the page of one place (page-place.js). `name` null: there is none, if the names are `known`. `short`: without its workspace. */
  V.placeNames = ({ kind, id }) => {
    ours();
    if (places === null) return { known: false, name: null, short: null, workspaceId: null };
    const w = places.find((x) => (kind === "workspace" ? x.id === id : x.projects.some((p) => p.id === id)));
    return { known: true, name: nameOf({ kind, id }), short: (kind === "workspace" ? w : w?.projects.find((p) => p.id === id))?.name ?? null, workspaceId: w?.id ?? null };
  };
  V.unnamed = () => unnamed();
  /** `draw` runs when the names come, as long as that screen stands. */
  let withNames = null;
  /** The workspaces as `[{ id, name, projects }]`, null while they are not known. What stands on `node` is drawn again once they are. */
  V.placeList = () => { ours(); return places; };
  V.whenNamed = (node, draw) => { showing.add({ node, draw }); V.places(); };
  V.drawnWithNames = (draw) => { withNames = draw; };
  const allowedText = (scopes) => {
    if (scopes.some((s) => s.kind === "all")) return t("Everywhere");
    if (!scopes.length) return t("Nowhere"); // its workspaces and projects were deleted
    const names = scopes.map(nameOf);
    if (!places) return unnamed();
    return [...names.filter(Boolean), names.includes(null) && t("something that no longer exists")].filter(Boolean).join(", ");
  };
  /** The choice of places. `read()` gives the scopes; what no longer exists stays until it is unticked. `login()`: the login the choice is for, as it will stand; then
   *  what the choice costs its agents stands below (page-place.js; `named` as there), and `price()` says it anew when something else about the login has changed. */
  V.scopePicker = (given, login = null, named = undefined) => {
    ours();
    const chosen = new Map(given.map((s) => [`${s.kind} ${s.id}`, s]));
    const list = h("div.card"), cost = h("div"), price = () => { put(cost, ...(login ? V.costHint(login(), read(), named) : [read().some((s) => s.kind === "project") && V.ownRule()])); }, everywhere = given.some((s) => s.kind === "all");
    const set = (s, on) => { if (on) chosen.set(`${s.kind} ${s.id}`, s); else chosen.delete(`${s.kind} ${s.id}`); };
    const row = (s, label, inset = false, covered = false) => h(`label.row${inset ? ".inset" : ""}`,
      h("input", { type: "checkbox", checked: covered || chosen.has(`${s.kind} ${s.id}`), disabled: covered, onchange: (e) => { set(s, e.target.checked); draw(); } }), h("span.grow", h("span", label)));
    let all = everywhere;
    const draw = () => {
      list.hidden = all;
      const known = (places ?? []).flatMap((w) => [`workspace ${w.id}`, ...w.projects.map((p) => `project ${p.id}`)]);
      put(list, ...(places ?? []).flatMap((w) => {
        const whole = { kind: "workspace", id: w.id }, covered = chosen.has(`workspace ${w.id}`);
        return [row(whole, w.name), ...w.projects.map((p) => row({ kind: "project", id: p.id }, p.name, true, covered))];
      }), ...[...chosen.values()].filter((s) => s.kind !== "all" && !known.includes(`${s.kind} ${s.id}`)).map((s) => row(s, places ? t("No longer exists") : t("Name not available"))));
      if (!list.childElementCount) put(list, h("p.row.dim", places ? t("There is no workspace yet.") : unnamed()));
      price();
    };
    const read = () => (all ? [{ kind: "all", id: "" }] : [...chosen.values()].filter((s) => s.kind !== "all" && !(s.kind === "project"
      && (places ?? []).some((w) => chosen.has(`workspace ${w.id}`) && w.projects.some((p) => p.id === s.id)))));
    const pick = (label, value, below) => h("label.tick", h("input", { type: "radio", name: "where", checked: all === value, onchange: () => { all = value; draw(); } }), h("span.tight", h("span", label), h("span.dim.small", below)));
    draw();
    showing.add({ node: list, draw });
    if (places === null) loadPlaces();
    return {
      box: h("div.stack", pick(t("Everywhere"), true, t("In all workspaces, also in new ones.")), pick(t("Only in"), false, t("A workspace includes its projects.")), list, cost),
      read, price,
    };
  };
  const nowhere = () => hint("bad", t("Choose at least one place."));

  // ── The list ──
  const TABS = () => [["logins", t("Logins")], ["devices", t("Devices")], ["log", t("Log")], ["more", t("More")]];
  /** The place a login was opened from: "Back" and what comes after a deletion lead there. null = the list. */
  let from = null;
  /** → whether it is the one already: the screen before was that place, or a login opened from it. */
  V.cameFrom = (place) => { const same = from?.kind === place.kind && from.id === place.id; from = place; return same; };
  const up = (note = null) => { if (from) V.place(from, note); else draw(note); };
  /** One login, asked for by its id; one that is not there leads to where it was asked from, and says so. */
  V.login = (id) => detail(id, null, t("This is no longer there."));
  /** The same from outside the window: whoever asks there was not on the place this window showed last. */
  V.askedLogin = (id) => { from = null; V.login(id); };
  V.newLogin = (scopes) => edit(null, null, scopes);
  V.logins = () => {
    from = null;
    ours();
    if (places === null && V.state.exists) loadPlaces();
    draw();
  };
  /** The list itself, whatever stood there before. */
  V.list = () => { tab = "logins"; V.logins(); };
  const empty = (note = null) => show([h("h1", t("Vault")), note && hint("warn", note), h("div.stack.center", h("h2", t("No vault yet")),
    h("p.dim", t("In the vault you keep logins that your agents may use without seeing them.")),
    h("div.line", button("", t("Change password"), () => V.changePassword(V.logins)), button("main", t("Set up"), () => V.setUp(V.logins))))]);
  function draw(note = null) {
    if (!V.state.exists) { empty(note); return; }
    const s = V.state, shut = s.open && button("", t("Lock"), () => call("lock")), body = { logins: listOfLogins, devices, log, more }[tab]();
    show([h("div.line", h("h1.grow", t("Vault")), shut, tab === "logins" && button("main", t("Add"), () => edit(null))),
      h("div.tabs", { role: "tablist" }, TABS().map(([id, label]) => h("button", { type: "button", role: "tab", ariaSelected: String(tab === id), onclick: () => { tab = id; draw(); } }, label))),
      note && hint("warn", note),
      s.password === "former" && (s.user.provisional ? hint("warn", t("An administrator set a new password for you and knows it. Choose a password of your own; until then the vault opens with the one you had before."),
        h("div.line", button("plain", t("Change password"), () => V.changePassword(V.logins))))
        : hint("note", t("The vault still opens with the password you had before."), h("div.line", button("plain", t("Use the present one…"), renew)))),
      s.password === "none" && hint("warn", t("The server has lost the way in by password. Store it anew, or only your devices open the vault."), h("div.line", button("plain", t("Store anew…"), renew))),
      s.password === "locked" && hint("warn", t("The server cannot hand out the way in by password right now. Tell the person who runs it.")),
      body]);
    V.onlock = () => shut && shut.remove();
  }
  function listOfLogins() {
    const s = V.state, box = h("div");
    if (!s.entries.length) return h("div.stack.center", h("h2", t("No logins yet")), h("p.dim", t("Add one, or let cbase offer it the next time you type one in for an agent.")), button("plain", t("Import…"), () => V.importLogins()));
    const fill = () => {
      const words = search.toLowerCase().split(/\s+/).filter(Boolean);
      const found = s.entries.filter((e) => words.every((w) => `${e.sites.join(" ")} ${e.username}`.toLowerCase().includes(w))).sort(byName);
      put(box, found.length ? h("div.card", found.map((e) => h("button.row", { type: "button", onclick: () => detail(e.id) },
        h("span.grow.full", h("div", V.site(e.sites[0])), h("div.dim.small", e.username || t("no user name"))),
        e.refused ? h("span.mark", e.refused === "code" ? t("code refused last time") : t("refused last time")) : e.standing && h("span.mark", t("Standing permission"))))) : h("p.dim", t("Nothing found.")));
    };
    fill();
    return [h("input", { type: "search", placeholder: t("Search"), value: search, spellcheck: false, oninput: (e) => { search = e.target.value; fill(); } }), V.touchOffer(V.logins), box];
  }

  // ── One login ──
  function detail(id, note = null, missing = note) {
    const e = entry(id);
    if (!e) { up(missing); return; }
    ours();
    if (places === null) loadPlaces();
    const problem = h("div"), names = h("div.dim.small", allowedText(e.scopes)), back = () => up();
    let clock = null;
    const fail = (r) => { if (!r.quiet) V.tell(problem, hint("bad", V.errorText(r))); };
    const copy = (what) => button("", t("Copy"), async (ev) => {
      const b = ev.currentTarget, r = await V.opened(() => call("copy", { id, what }));
      if (!r.ok) { fail(r); return; }
      put(problem, what === "username" ? "" : h("p.dim.small", t("Copied. It leaves the clipboard after a minute.")));
      b.focus();
    });
    const line = (name, value, ...actions) => h("div.row", h("span.name", name), h("span.grow.full", value), actions);
    // Password, note and code: dots until somebody asks, dots again when the vault locks.
    const value = (what, name, hidden, more = []) => {
      const at = h("span", hidden), b = button("", t("Show"), async () => {
        if (b.dataset.shown) { hide(); return; }
        const r = await V.opened(() => call(what === "code" ? "code" : "reveal", { id, what }));
        if (!r.ok) { fail(r); return; }
        reveal(r);
      });
      const hide = () => { clearTimeout(clock); at.className = ""; at.textContent = hidden; b.textContent = t("Show"); delete b.dataset.shown; };
      const reveal = (r) => {
        at.className = "secret";
        at.textContent = what === "code" ? `${r.code.slice(0, 3)} ${r.code.slice(3)}` : r[what];
        b.textContent = t("Hide");
        b.dataset.shown = "yes";
        // The next code by itself, as long as the vault is open: this is no reason to ask for a finger again.
        if (what === "code") clock = setTimeout(async () => { const n = await call("code", { id }); if (b.dataset.shown) { if (n.ok) reveal(n); else hide(); } }, r.left * 1000);
      };
      hides.push(hide);
      return line(name, at, b, more);
    };
    const hides = [];
    // What a login had before an offer replaced it, the latest first.
    const former = (V.state.aside ?? []).filter((a) => a.kind === "former" && a.entryId === id).sort((a, b) => b.createdAt - a.createdAt).map((a) => {
      const at = h("span", "••••••••••"), hide = () => { at.className = ""; at.textContent = "••••••••••"; b.textContent = t("Show"); delete b.dataset.shown; };
      const act = (action, then) => async () => { const r = await V.opened(() => call(action, { id: a.id })); if (r.ok) then(r); else fail(r); };
      const reveal = act("asideReveal", (r) => { at.className = "secret"; at.textContent = r.password; b.textContent = t("Hide"); b.dataset.shown = "yes"; });
      const b = button("", t("Show"), () => (b.dataset.shown ? hide() : reveal()));
      hides.push(hide);
      return h("div.row", h("span.grow.full", h("div.dim.small", t("Former password, kept until {date}", { date: day(a.until) })), h("div", at)), b, button("", t("Copy"), act("asideCopy", () => put(problem, h("p.dim.small", t("Copied. It leaves the clipboard after a minute."))))));
    });
    show([header(V.site(e.sites[0]), back), note && hint("warn", note),
      e.refused && hint("warn", e.refused === "code" ? t("The website refused the code last time. Agents get a code only after you confirm, until you change the login.")
        : t("The website refused this password last time. Agents get it only after you confirm, until you change it.")),
      h("div.card", e.sites.length > 1 && line(t("Websites"), e.sites.map((s) => h("div", V.site(s)))),
        line(t("User name"), h("span.copyable", e.username || t("none")), e.username && copy("username")),
        e.hasPassword && value("password", t("Password"), "••••••••••", [copy("password")]),
        e.hasTotp && value("code", t("One-time code"), "••• •••", [copy("code")]),
        e.hasNote && value("note", t("Note"), "•••")),
      former.length > 0 && h("div.card", former),
      problem,
      h("div.card",
        h("button.row", { type: "button", onclick: () => allowed(id) }, h("span.grow.full", h("div", t("Allowed in")), names), h("span.mark", t("Change"))),
        e.hasPassword && h("button.row", { type: "button", onclick: () => standing(id) }, h("span.grow.full", h("div", t("Standing permission")),
          h("div.dim.small", e.asking.length === e.sites.length ? t("Only for websites over https.") : !e.standing ? t("Off. You are asked each time.") : e.standingTotp ? t("On, with the one-time code.") : t("On. Agents sign in without asking you."))), h("span.mark", t("Change")))),
      h("div.line.end", button("plain", t("Edit"), () => edit(id)), button("danger", t("Delete…"), async () => {
        const sure = await ask((done) => h("div.stack", h("h2", t("Delete this login?")), h("p", t("It is gone on all your devices. The account on the website stays.")),
          h("div.line.right", button("", t("Cancel"), () => done()), button("danger", t("Delete"), () => done(true)))));
        if (sure && await change(() => call("remove", { id, rev: e.rev }), problem, (why) => detail(id, why))) up();
      }), h("span.grow"), h("span.dim.small", t("Changed {day}", { day: day(e.updatedAt) })))], () => clearTimeout(clock));
    showing.add({ node: names, draw: () => put(names, allowedText(e.scopes)) });
    V.onlock = () => { for (const f of hides) f(); };
  }
  function allowed(id) {
    const e = entry(id), picker = V.scopePicker(e.scopes, () => e), problem = h("div"), back = () => detail(id);
    show([header(t("Allowed in"), back), h("p.dim", t("Which agents may ask for this login.")),
      form([picker.box, problem], t("Save"), async () => {
        const scopes = picker.read();
        if (!scopes.length) { V.tell(problem, nowhere()); return; }
        if (await change(() => call("scopes", { id, scopes, accessRev: e.accessRev }), problem, (why) => detail(id, why))) back();
      }, { cancel: back })]);
  }
  function standing(id) {
    const e = entry(id), problem = h("div"), back = () => detail(id), s = V.state, usable = e.sites.filter((x) => !e.asking.includes(x));
    let withCode = e.codeAgreed; // what this Mac remembers, not what the server says: a tick set for the person is a yes nobody gave
    const turn = async (on) => { if (await change(() => V.standingAsked((answer) => V.signedIn(() => call("standing", { id, rev: e.rev, accessRev: e.accessRev, on, withCode: on && e.hasTotp && withCode, answer }))), problem, (why) => detail(id, why))) detail(id, !entry(id)?.standing && t("Older backups of the server still hold the password. To be safe, change it on the website too.")); };
    show([header(t("Standing permission"), back), h("div.tight", e.sites.map((x) => h("div", V.site(x)))),
      e.asking.length > 0 && hint("note", t("Only for websites over https."), usable.length > 0 && t("Agents keep asking you for: {sites}.", { sites: e.asking.map(hostOf).join(", ") })),
      usable.length > 0 && h("p", t("Agents sign in to {site} with this login without asking you, at most {count} times an hour. You are told each time.", { site: usable.map(hostOf).join(", "), count: V.window.perHour })),
      usable.length > 0 && hint("warn", t("The server can then read this password. Any of your agents that runs commands on this server could get at it, not only those in the chosen places."),
        s.unprotected && t("The connection to this server is not encrypted: the password can be read on the way there.")),
      usable.length > 0 && e.hasTotp && h("div.card", h("div.row", tick(t("The one-time code too"), withCode, (v) => { withCode = v; }, t("Then the server holds both the password and the second factor.")))),
      !s.keepsPermissions && hint("bad", t("The server cannot keep this at the moment: a key file is missing there. Tell the person who runs it.")), problem,
      h("div.line.right", button("", t("Cancel"), back), e.standing && button("danger", t("Switch off"), () => turn(false)),
        (!e.standing || (e.hasTotp && usable.length > 0)) && button("main", e.standing ? t("Save") : t("Switch on"), () => turn(true), { disabled: !s.keepsPermissions || !usable.length }))]);
  }

  // ── Adding and changing ──
  /** The websites in what somebody is typing, as far as they are some already. Whether they can be stored is decided when they are saved (entry.js `siteOf`). */
  const typedSites = (text) => text.split(/[\s,]+/).flatMap((x) => {
    const u = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(x) ? x : `https://${x}`);
    return u && /^https?:$/.test(u.protocol) && /[.:]|^localhost$/.test(u.hostname) ? [u.origin] : [];
  });
  /** `mine`: what the person already typed, when the form comes back after a change on another device. */
  async function edit(id, mine = null, scopes = [{ kind: "all", id: "" }]) {
    let e = id ? entry(id) : null;
    const back = () => (id && entry(id) ? detail(id) : up());
    // A new login has its id from here on: saved twice because an answer was lost, it is still one login.
    const own = e?.id ?? mine?.id ?? crypto.randomUUID();
    let note = "";
    if (e?.hasNote && !mine) {
      // The form shows the note, so the vault has to be open; the password stays where it is until a new one is typed.
      const r = await V.opened(() => call("reveal", { id, what: "note" }));
      if (!r.ok) { if (!r.quiet) detail(id, V.errorText(r)); return; }
      note = r.note;
      e = entry(id); // opened in between: the form stands on what is there now
      if (!e) { up(); return; }
    }
    const v = mine ?? { sites: (e?.sites ?? []).join("\n"), username: e?.username ?? "", password: "", note, totp: "", noTotp: false };
    const input = (more) => h("input", { autocomplete: "off", spellcheck: false, ...more });
    const sites = e?.sites.length > 1 || v.sites.includes("\n") ? h("textarea", { value: v.sites, spellcheck: false, "data-first": "" }) : input({ value: v.sites, placeholder: "example.com", "data-first": "" });
    const username = input({ value: v.username }), password = V.passwordField({ value: v.password, placeholder: e?.hasPassword ? t("unchanged") : "" }), text = h("textarea", { value: v.note });
    const totp = input({ value: v.totp, disabled: v.noTotp, placeholder: e?.hasTotp ? t("unchanged") : t("Setup key or otpauth address") }), problem = h("div");
    let noTotp = v.noTotp;
    const picker = e ? null : V.scopePicker(mine?.scopes ?? scopes, () => ({ sites: typedSites(sites.value) }));
    sites.addEventListener("input", () => picker?.price());
    // What came out of the vault leaves the form when it locks. What the person changed is theirs and stays.
    // `stored`: the login the note came from, also when that one was deleted elsewhere and this form saves it as a new one.
    let hidden = false, comparing = false;
    const stored = e?.hasNote ? { id } : mine?.stored ?? null;
    const below = h("span"), untouched = () => hidden || text.value === v.note;
    const hide = () => {
      if (!stored || !untouched()) return;
      text.value = v.note = "";
      hidden = text.readOnly = true;
      put(below, h("span.dim.small", t("Hidden while the vault is locked.")), " ", button("link", t("Show the note"), unhide));
    };
    const unhide = async () => {
      const r = await V.opened(() => call("reveal", { ...stored, what: "note" }));
      if (!r.ok) { if (!r.quiet) V.tell(problem, hint("bad", V.errorText(r))); return false; }
      text.value = v.note = r.note;
      hidden = text.readOnly = false;
      put(below);
      return true;
    };
    const typed = () => ({ id: own, sites: sites.value, username: username.value, password: password.value, note: text.value, totp: totp.value, noTotp, scopes: picker?.read(), stored: stored && untouched() ? { id: stored.id, gone: true } : null, hidden });
    const submit = async () => {
      put(problem);
      const scopes = e ? null : picker.read(), others = new Set(); // `others`: fields in which the version of the other device stays
      if (scopes && !scopes.length) { V.tell(problem, nowhere()); return null; }
      if (!e && hidden && !(await unhide())) return null; // a new login takes the note along: it exists nowhere else any more
      let agreed = {}, r;
      for (;;) {
        // Only what the person changed goes out. Everything else stays as it is by now, whoever wrote it.
        const n = typed(), changed = {
          sites: !e || n.sites !== v.sites ? n.sites.split(/[\s,]+/) : null, username: !e || n.username !== v.username ? n.username.trim() : null, password: n.password || null,
          note: !e || !untouched() ? n.note : null, totp: noTotp ? "" : n.totp.trim() || null,
        };
        for (const f of others) changed[f] = null;
        if (e && Object.values(changed).every((x) => x === null)) { detail(id); return null; }
        r = await V.standingAsked((standing) => V.opened(() => call("save", { id: own, rev: e?.rev ?? 0, accessRev: e?.accessRev ?? null, ...changed, scopes, standing, ...agreed }), "save"));
        if (r.code !== "REV") break;
        V.state = r.state;
        comparing = true;
        const keep = await collision(r, typed());
        comparing = false;
        if (!keep) return null;
        if (!r.other) { if (keep === "mine") edit(null, { ...typed(), scopes: e?.scopes, id: crypto.randomUUID() }); else up(); return null; }
        if (keep === "mine") agreed = { over: r.clash, seen: { rev: r.other.rev, accessRev: r.other.accessRev } }; else r.clash.forEach((f) => others.add(f));
      }
      if (r.ok) { V.state = r.state; detail(r.id, r.permissionLost && V.permissionText(r.permissionLost)); return null; }
      if (r.state) V.state = r.state; // the form stays: what was typed exists nowhere else
      return r.quiet ? null : r;
    };
    show([header(e ? t("Edit login") : t("New login"), back),
      form([field(t("Website"), sites, t("The exact address of the sign-in page. Agents get the login on this address alone.")), field(t("User name"), username), field(t("Password"), password),
        field(t("One-time code"), totp, e?.hasTotp ? null : t("Optional. The website shows the key when you switch on two-factor sign-in there.")),
        e?.hasTotp && tick(t("Remove the one-time code"), noTotp, (on) => { noTotp = on; totp.disabled = on; }),
        field(t("Note"), text), below, picker && [h("h2", t("Allowed in")), picker.box], problem], t("Save"), submit, { cancel: back })]);
    if (mine?.hidden) hide();
    V.dirty = () => { const n = typed(); return !!mine || n.sites !== v.sites || n.username !== v.username || !!n.password || n.note !== v.note || !!n.totp || n.noTotp; };
    // The form shows a note out of the vault: with nothing typed there is no reason to leave it standing.
    V.onlock = () => {
      if (!V.dirty()) { back(); return; }
      if (comparing) V.closeSheet(); // it shows the note of the other version
      hide();
    };
  }
  /** A standing permission nobody switched on at this Mac: before the server gets a new password in readable form for it, the person says so. */
  V.standingAsked = async (run) => {
    let r = await run(null);
    while (!r.ok && r.code === "STANDING") {
      const { withCode } = r, answer = await ask((done) => h("div.stack", h("h2", t("Keep the standing permission?")),
        h("p", t("The server says that agents may use this login without asking you. That was not switched on at this Mac.")),
        h("p", withCode ? t("If it stays on, the server gets the password and the key for one-time codes in readable form.") : t("If it stays on, the server gets the password in readable form.")),
        h("div.line.right", button("", t("Cancel"), () => done()), button("", t("Keep it"), () => done(withCode ? "keep-code" : "keep")), button("main", t("Switch off"), () => done("drop")))));
      if (!answer) return { ok: false, code: "CANCELLED", quiet: true };
      r = await run(answer);
    }
    return r;
  };
  V.permissionText = (why) => (why === "person" ? t("Saved. The standing permission is off.") : why === "http" ? t("Saved. The standing permission is off: only for websites over https.") : why === "elsewhere" ? t("Saved. The standing permission is off by now: another device or an administrator ended it.") : t("Saved. The standing permission is off, because the server cannot keep the new password at the moment."));
  /** Changed on another device while the form was open. What only one side changed is put together by itself (vault.js `write`); here stand the
   *  fields both changed, and the person decides. Escape goes back to the form, which still stands under the sheet with everything typed. */
  const collision = ({ clash, other, permissionEnded = false }, mine) => {
    const names = { scopes: t("Allowed in"), sites: t("Website"), username: t("User name"), password: t("Password"), note: t("Note"), totp: t("One-time code") };
    const row = (f, a, b) => clash.includes(f) && h("div.row", h("span.name", names[f]), h("span.grow.full", h("div", b || t("none")), h("div.dim.small", t("Yours: {value}", { value: a || t("none") }))));
    return ask((done) => h("div.stack", h("h2", other ? t("Changed on another device") : t("Deleted on another device")),
      h("p", other ? t("There and here changed: {fields}. Which version stays? Everything else is put together.", { fields: clash.map((f) => names[f]).join(", ") }) : t("This login was deleted while you were editing it.")),
      other && clash.some((f) => ["sites", "username", "note"].includes(f)) && h("div.card", row("sites", mine.sites, other.sites.join("\n")), row("username", mine.username, other.username), row("note", mine.note, other.note)),
      permissionEnded && hint("note", t("The standing permission has ended in the meantime: agents ask you again.")),
      h("div.line.right", button("", other ? t("The other version") : t("Leave it deleted"), () => done("other")), button("main", other ? t("My version") : t("Save as new"), () => done("mine")))));
  };

  // ── Devices ──
  function devices() {
    const s = V.state, problem = h("div");
    const remove = async (w) => {
      const sure = await ask((done) => h("div.stack", h("h2", t("Take “{name}” out?", { name: w.label })),
        h("p", s.password === "none" ? t("The server has lost the way in by password. Store it anew first: without it and without this device your logins can be lost.") : w.here ? t("This Mac then opens the vault with your password only.") : w.kind === "passkey" ? t("This passkey no longer opens the vault. Delete it in the settings of your device too.")
          : t("The device is signed out and no longer opens the vault with a fingerprint or face.")),
        h("div.line.right", button("", t("Cancel"), () => done()), button("danger", t("Take out"), () => done(true)))));
      if (!sure || !(await change(() => call("removeWay", { id: w.id }), problem, draw))) return;
      if (w.here) { draw(); return; }
      show(h("div.stack", h("h1", t("“{name}” is out", { name: w.label })),
        h("p", t("If the device is lost or somebody else has it, give the vault a new key as well: whoever opened the vault there may have kept the old one.")),
        h("div.line.right", button("", t("New key…"), () => V.rotate(V.logins)), button("main", t("Done"), () => draw()))));
    };
    return [h("p.dim", t("These devices and passkeys open the vault without your password.")), V.touchOffer(V.logins) ?? (["on", "ready"].includes(s.touch) ? null : h("p.dim", V.touchWhy())), problem,
      s.ways.length ? h("div.card", s.ways.map((w) => h("div.row", h("span.grow.full", h("div", w.label, w.here && h("span.dim", ` · ${t("this Mac")}`)),
        h("div.dim.small", [w.kind === "passkey" ? t("Passkey for {address}", { address: w.address }) : null, w.lastUsedAt ? t("last used {day}", { day: day(w.lastUsedAt) }) : t("added {day}", { day: day(w.createdAt) })].filter(Boolean).join(" · "))),
      button("danger", t("Take out…"), () => remove(w))))) : h("p.dim", t("None yet."))];
  }

  // ── Log ──
  const KIND = (r) => ({
    fill: r.purpose === "code" ? t("One-time code") : t("Sign-in"), declined: t("Declined"), created: t("Vault set up"), rotated: t("New key for the vault"), rewrapped: t("Way in by password stored anew"),
    "entry-added": t("Login added"), "entry-changed": t("Login changed"), "entry-deleted": t("Login deleted"), imported: t("Logins imported"), scopes: t("“Allowed in” changed"), domains: t("Websites after the sign-in changed"),
    "standing-on": t("Standing permission switched on"), "standing-off": t("Standing permission switched off"), "wrap-added": t("Device added"), "wrap-removed": t("Device taken out"), exported: t("Logins exported"), "password-reset": t("Password set by an administrator"), never: t("Never offered to save for this website"),
  })[r.kind] ?? r.kind;
  /** `purpose`: what was sent, so that a refused code is not called a refused password. */
  V.outcomeText = (outcome, purpose = null) => ({
    signed_in: t("signed in"), rejected: purpose === "code" ? t("the website refused the code") : t("the website refused the password"), code_needed: t("asked for a one-time code"), captcha: t("asked whether a person is there"), unknown: t("result unknown"), page_changed: t("the page changed"),
    foreign_frame: t("form of another website"), ambiguous: t("several forms"), unsupported: t("not possible on this page"), no_form: t("no form found"), timeout: t("took too long"), other_site: t("led to another website"),
    second_step: t("the website asks for a second step"), too_long: t("longer than the field takes"), certificate_warning: t("a certificate warning was clicked away in the browser"), name_missing: t("this login has no user name"), filled: t("filled in, not sent"),
    sent: t("on its way"), failed: t("not delivered"), declined: t("declined"),
  })[outcome] ?? "";
  function log() {
    const box = h("div.card"), below = h("div.line"), wrap = h("div.stack", h("p.dim", t("One moment…")));
    let last = null;
    const more = async () => {
      const r = await V.signedIn(() => call("log", { before: last }));
      if (!r.ok) { put(wrap, hint("bad", V.errorText(r))); return; }
      box.append(...r.rows.map((x) => h("div.row", h("span.grow.full", h("div", KIND(x)),
        h("div.dim.small", [x.site && hostOf(x.site), x.username, x.kind === "fill" ? (x.standing ? t("without asking") : x.device && t("confirmed on {device}", { device: x.device })) : x.device].filter(Boolean).join(" · ")),
        x.kind === "fill" && h("div.dim.small", V.outcomeText(x.outcome, x.purpose))), h("span.mark", when(x.at)))));
      last = r.rows.at(-1)?.id ?? last;
      put(below, ...(r.rows.length === 50 ? [button("plain", t("Older ones"), more)] : []));
      put(wrap, box.childElementCount ? box : h("p.dim", t("Nothing yet.")), below);
    };
    more();
    return wrap;
  }

  // ── The rare things ──
  /** The websites whose logins are never offered for saving. The list only keeps a question away, so nothing has to be opened for it. */
  function neverAsked(note = null) {
    const problem = h("div"), back = () => draw();
    show([header(t("Never ask to save"), back), h("p.dim", t("Logins you type at these websites are not offered for saving.")), note && hint("warn", note), problem,
      V.state.never?.length ? h("div.card", [...V.state.never].sort((a, b) => hostOf(a).localeCompare(hostOf(b))).map((site) => h("div.row", h("span.grow.full", h("div", V.site(site))),
        button("", t("Remove"), async () => { if (await change(() => call("never", { origin: site, on: false }), problem, neverAsked)) neverAsked(); }, { ariaLabel: `${t("Remove")} ${hostOf(site)}` })))) : h("p.dim", t("None yet."))]);
  }
  function more() {
    const row = (title, text, onclick, kind = "") => h("button.row", { type: "button", onclick }, h("span.grow.full", h(`div${kind}`, title), h("div.dim.small", text)));
    return [h("div.card", row(t("Change password…"), t("For signing in and for the vault."), () => V.changePassword(V.logins)), row(t("New key for the vault…"), t("When a device is lost or somebody may know your password."), () => V.rotate(V.logins)),
      row(t("Import…"), t("Passwords from a file or a browser on this Mac, and sign-ins for the agents."), () => V.importLogins(() => draw())),
      row(t("Export…"), t("All logins in a file that other password managers read."), exportAll),
      !!V.state.aside?.some((a) => a.kind === "new") && row(t("Suggested, not confirmed"), t("Passwords cbase suggested for a website that may not have taken them."), () => V.suggested(() => draw())),
      !!V.state.never?.length && row(t("Never ask to save"), t("Logins you type at these websites are not offered for saving."), () => neverAsked())),
    h("div.card", row(t("Delete the vault…"), t("All logins, permissions and the log. Your account stays."), deleteAll, ".danger"))];
  }
  /** One question with the account's password. `run(password)` answers with the state. */
  function withPassword(title, texts, label, run, then, busy, back = then) {
    const password = V.passwordField({ "data-first": "" });
    show([h("h1", title), texts, form(field(t("Password"), password), label, async () => {
      if (!password.value) return { ok: false, code: "EMPTY" };
      const r = await V.opened(() => run(password.value));
      if (!r.ok) { if (r.state) V.state = r.state; return r.quiet ? null : r; }
      V.state = r;
      then();
      return null;
    }, { cancel: back, busy })]);
  }
  const renew = () => withPassword(t("Store the way in by password anew"), h("p", t("Afterwards your password opens the vault again.")), t("Store"), (password) => call("renewPasswordWay", { password }), V.logins);
  V.rotate = (then) => withPassword(t("A new key for the vault"), [h("p", t("All logins are locked anew with a new key. A device that was taken out, or a copy of the old key, opens nothing any more.")),
    hint("note", t("Afterwards Touch ID, Face ID and passkeys have to be switched on again on each device."))], t("Give a new key"), (password) => call("rotate", { password }), () => done(then), t("Working…"), then);
  const done = (then) => show(h("div.stack", h("h1", t("The vault has a new key")), V.touchOffer(then), h("div.line.right", button("main", t("Done"), then))));
  function exportAll() {
    const problem = h("div"), password = V.passwordField(), touch = V.state.touch === "on", go = button("main", t("Export…"), async () => {
      go.disabled = true;
      const r = await V.signedIn(() => call("exportAll", { password: password.value || null }));
      go.disabled = false;
      password.value = "";
      if (!r.ok) { if (!r.quiet) V.tell(problem, hint("bad", V.errorText(r))); return; }
      if (r.cancelled) return;
      show(h("div.stack", h("h1", t("The file is written")), h("p", t("Import it straight into the other password manager. Do not open and save it in a spreadsheet: that can change passwords.")), h("p", t("Delete it as soon as you no longer need it.")),
        r.unreadable.length > 0 && hint("warn", t("Not in the file, because they could not be opened: {sites}", { sites: r.unreadable.map(hostOf).join(", ") })), h("div.line.right", button("main", t("Done"), () => draw()))));
    });
    show([header(t("Export"), () => draw()), hint("warn", t("The file holds all your passwords in readable form. Whoever has it can sign in everywhere. Do not send it and do not leave it lying around.")),
      field(touch ? t("Password, or leave it empty and confirm with Touch ID") : t("Password"), password), problem, h("div.line.right", button("", t("Cancel"), () => draw()), go)]);
  }
  function deleteAll() {
    const name = h("input", { autocomplete: "off", spellcheck: false, "data-first": "" }), password = V.passwordField(), box = h("div.field"), back = () => draw();
    // With a shut vault the account's password says who deletes; the field comes when the vault locks meanwhile.
    const locked = () => { V.state.open = false; if (!box.childElementCount) put(box, field(t("Password"), password)); };
    if (!V.state.open) locked();
    show([header(t("Delete the vault"), back), hint("warn", t("All logins are gone on all devices, with permissions, devices and log. This cannot be undone. Your account and your password stay.")),
      form([field(t("Type your user name to confirm"), name), box], t("Delete everything"), async () => {
        const r = await V.signedIn(() => call("deleteAll", { username: name.value, password: password.value || null }));
        if (r.ok) { V.state = r; empty(); return null; }
        if (r.state) { V.state = r.state; draw(V.errorText(r)); return null; }
        if (["LOCKED", "KEY_GEN"].includes(r.code)) { locked(); password.focus(); return password.value ? r : { ok: false, code: "NEEDS_PASSWORD" }; }
        return r.quiet ? null : r;
      }, { cancel: back, kind: "danger" })]);
    V.onlock = locked;
  }
  V.places = () => { ours(); if (places === null) loadPlaces(); };
})();
