// The page "logins" for one place: what of the vault counts in a workspace or a project, and where it comes from. Reached from the page of the
// server with that place (page.js). It names the place by its id alone; the name comes from the person's workspaces, and one that is not among them
// can be given nothing.
"use strict";
(() => {
  const { t, h, put, call, button, hint, show, ask, hostOf } = V;
  const KINDS = ["project", "workspace", "all"];

  // ── The rule ──
  // As server/gateway/vault-place-cases.mjs says it, which also names each word; client/test/vault-place.test.mjs holds this copy to its cases.
  const answers = (e) => [...(e.hasPassword ? ["password"] : []), ...(e.hasTotp ? ["code"] : [])];
  V.loginsAt = (entries, place) => {
    const ids = place.kind === "project" ? { project: place.id, workspace: place.workspaceId, all: "" } : { project: null, workspace: place.id, all: "" };
    const kinds = KINDS.slice(KINDS.indexOf(place.kind));
    const placed = entries.map((e) => ({ e, held: kinds.filter((kind) => ids[kind] !== null && e.scopes.some((s) => s.kind === kind && s.id === ids[kind])) })).filter((x) => x.held.length);
    const displaced = ({ e, held }) => {
      const narrower = placed.filter((x) => kinds.indexOf(x.held[0]) < kinds.indexOf(held[0])), can = answers(e);
      const at = (site, what) => narrower.filter((x) => x.e.sites.includes(site) && answers(x.e).includes(what));
      const sites = e.sites.filter((site) => can.length && can.every((what) => at(site, what).length));
      return { displaced: sites, by: kinds.find((kind) => sites.some((site) => can.some((what) => at(site, what).some((x) => x.held[0] === kind)))) ?? null };
    };
    return kinds.map((kind) => ({ kind, switches: kind === place.kind, rows: placed.filter((x) => x.held[0] === kind)
      .map((x) => ({ id: x.e.id, wider: x.held.slice(1), last: x.e.scopes.length === 1, ...displaced(x), standing: x.e.standing, refused: x.e.refused })) }));
  };
  const nameIn = (site) => new URL(site).hostname, upwards = (name) => name.split(".").map((_, i, all) => all.slice(i).join("."));
  /** The end two hosts share when they look like one website; null for an address and a bare name. */
  const endOf = (host) => { const end = host.split(".").slice(-2).join("."); return /\.(?=.*[a-z])[a-z0-9-]+$/.test(end) ? end : null; };
  const groundOf = (entries, place) => {
    const known = new Set(entries.flatMap((e) => e.domains ?? [])), own = new Set(), above = new Set(), loose = new Set();
    const here = entries.filter((e) => e.scopes.some((s) => (s.kind === place.kind && s.id === place.id) || (place.kind === "workspace" && s.kind === "all")));
    for (const host of here.flatMap((e) => [...e.sites.map(nameIn), ...(e.domains ?? [])])) {
      const name = upwards(host).find((n) => known.has(n));
      own.add(name ?? host);
      upwards(name ?? host).forEach((n) => above.add(n));
      if (!name && endOf(host)) loose.add(endOf(host));
    }
    return { known, own, above, loose };
  };
  const costAt = ({ known, own, above, loose }, { sites, domains = [], scopes = [] }, place) => {
    const again = [], maybe = [], hosts = [...new Set(sites.map(nameIn))];
    if (place.kind === "workspace" && (!scopes.some((s) => s.kind === "project") || scopes.some((s) => s.kind === "workspace" && s.id === place.id))) return { again, maybe };
    for (const host of [...hosts, ...new Set(domains.filter((d) => !hosts.some((n) => upwards(n).includes(d))))]) {
      const name = upwards(host).find((n) => known.has(n) || domains.includes(n));
      if (above.has(name ?? host) || upwards(name ?? host).some((n) => own.has(n))) continue;
      (!name && loose.has(endOf(host)) ? maybe : again).push(host);
    }
    return { again, maybe };
  };
  V.costOf = (entries, login, place) => costAt(groundOf(entries, place), login, place);
  V.restAt = (entries, place) => {
    const here = new Set(V.loginsAt(entries, place).flatMap((s) => s.rows.map((r) => r.id))), ground = groundOf(entries, place);
    return entries.filter((e) => !here.has(e.id)).map((e) => ({ id: e.id, ...costAt(ground, e, place) }));
  };

  // ── What it costs, in words ──
  /** `name`: of the project or the workspace. An empty list where it costs nothing. `named`: more websites than that are counted, not named (page-import.js; what is new there
   *  costs a workspace nothing). */
  V.costText = (kind, name, { again, maybe }, named = Infinity) => (kind === "project" ? [
    again.length > 0 && (again.length > named ? t("Agents of {project} have to sign in to {n} websites again.", { project: name, n: again.length }) : t("Agents of {project} have to sign in to {site} again.", { project: name, site: again.join(", ") })),
    maybe.length > 0 && (maybe.length > named ? t("Agents of {project} may have to sign in to {n} websites again.", { project: name, n: maybe.length }) : t("Agents of {project} may have to sign in to {site} again.", { project: name, site: maybe.join(", ") })),
  ] : [
    again.length > 0 && t("Agents of {workspace} have to sign in to {site} once.", { workspace: name, site: again.join(", ") }),
    maybe.length > 0 && t("Agents of {workspace} may have to sign in to {site} once.", { workspace: name, site: maybe.join(", ") }),
  ]).filter(Boolean);
  /** What a project with a login or a sign-in of its own does with every other one (server/backend/electron/server/logins/README.md, "The rule"). */
  V.ownRule = () => h("p.dim.small", t("A project with a sign-in of its own keeps every new one to itself, and a website may ask for it again, in the workspace or in the project."));
  /** The same for every place chosen in a form; `login` as it will stand, its `scopes` where it is allowed so far. Places with the same cost share a sentence. */
  V.costHint = (login, chosen, named = Infinity) => {
    const same = new Map();
    for (const s of chosen.filter((x) => x.kind !== "all")) {
      const cost = V.costOf(V.state.entries, login, s), key = JSON.stringify([s.kind, cost]);
      if (!same.has(key)) same.set(key, { kind: s.kind, cost, names: new Set() });
      same.get(key).names.add(V.placeNames(s).short ?? t("this place"));
    }
    const lines = [...same.values()].flatMap((x) => V.costText(x.kind, [...x.names].join(", "), x.cost, named));
    const alone = login.sites.length > 0 && chosen.some((s) => s.kind === "project" && !(login.scopes ?? []).some((had) => had.kind === s.kind && had.id === s.id));
    return [lines.length > 0 && hint("warn", ...lines), alone && V.ownRule()];
  };

  // ── The screen ──
  const entry = (id) => V.state.entries.find((e) => e.id === id);
  /** Switched off while this place stands on the screen: they keep their row. */
  let off = new Set();
  V.place = (at, note = null) => {
    if (!V.state.exists) { V.logins(); return; }
    if (!V.cameFrom(at)) off = new Set();
    V.places();
    const s = V.state, box = h("div.stack"), name = h("p.dim"), add = button("main", t("Add…"), () => adding(at)), shut = s.open && button("", t("Lock"), () => call("lock"));
    const draw = () => {
      const { known, name: called, workspaceId } = V.placeNames(at), gone = known && called === null;
      put(name, called ?? (gone ? "" : V.unnamed()));
      name.hidden = gone;
      add.disabled = gone;
      put(box, gone ? hint("bad", t("This place no longer exists.")) : sections(at, { ...at, ...(at.kind === "project" ? { workspaceId } : {}) }, known));
    };
    draw();
    show([h("div", button("link", `‹ ${t("All logins")}`, V.logins)), h("div.line", h("div.grow.tight", h("h1", t("Logins")), name), shut, add), note && hint("warn", note), box], () => { V.drawnWithNames(null); });
    V.drawnWithNames(draw);
    V.onlock = () => shut && shut.remove();
  };
  const heading = (s) => (s.kind === "all" ? t("Everywhere") : s.kind === "project" ? t("This project") : s.switches ? t("This workspace") : t("From the workspace"));
  function sections(at, place, known) {
    const all = V.byName(V.state.entries), where = V.loginsAt(all, place), inherited = where.find((s) => !s.switches && s.rows.length);
    if (!all.length) return h("div.stack.center", h("h2", t("No logins yet")), h("p.dim", t("Add one here, and the agents of this place can ask for it.")));
    return where.map((s) => {
      const rows = new Map(s.rows.map((r) => [r.id, r])), shown = all.filter((e) => rows.has(e.id) || (s.switches && off.has(e.id)));
      return h("div.tight", h("h2", heading(s)), s === inherited && h("p.dim.small", t("You change these at the login itself.")),
        // Which workspace a project belongs to stands in the list of names: without it this part is unknown, not empty.
        !s.switches && s.kind === "workspace" && !known ? h("p.dim", V.unnamed())
          : shown.length ? h("div.card", shown.map((e) => row(at, e, rows.get(e.id) ?? null, s.switches))) : h("p.dim", t("None yet.")));
    });
  }
  const notUsed = (r, e) => {
    if (!r?.displaced.length) return null;
    const project = r.by === "project";
    if (r.displaced.length === e.sites.length) return project ? t("Not used here: the project has its own login.") : t("Not used here: the workspace has its own login.");
    const sites = r.displaced.map(hostOf).join(", ");
    return project ? t("Not used here for {sites}: the project has its own login.", { sites }) : t("Not used here for {sites}: the workspace has its own login.", { sites });
  };
  function row(at, e, r, switches) {
    const more = notUsed(r, e);
    return h("div.row", h("button.open.grow.full", { type: "button", onclick: () => V.login(e.id) }, e.sites.map((s) => h("div", V.site(s))), h("div.dim.small", e.username || t("no user name")), more && h("div.dim.small", more)),
      r?.refused ? h("span.mark", r.refused === "code" ? t("code refused last time") : t("refused last time")) : r?.standing && h("span.mark", t("without asking")),
      switches && h("input", { type: "checkbox", role: "switch", checked: r !== null, ariaLabel: t("Allowed here"), onchange: (ev) => flip(at, e.id, ev.target.checked, !!r?.last) }));
  }
  const nowhere = async (id) => {
    const go = await ask((done) => h("div.stack", h("h2", t("Allowed nowhere else")), h("p", t("This login is allowed nowhere else. Open it to choose another place, or delete it.")),
      h("div.line.right", button("", t("Cancel"), () => done()), button("main", t("Open login"), () => done(true)))));
    if (go) V.login(id);
  };
  /** The state an answer brings: a change is one itself, a refusal can carry one. false: something about the vault as a whole comes first. */
  const taken = (r) => {
    V.state = r.ok ? r : r.state ?? V.state;
    if (r.ok || !r.state?.trouble) return true;
    V.trouble(r.state.trouble, V.logins);
    return false;
  };
  /** One place of one login. vault.js reads the login anew first, so every other place stays as it is by now. */
  async function flip(at, id, on, last) {
    if (!on && last) {
      // The screen can be older than what another device did since: the list is read again first, which needs no open vault.
      const now = await V.ordered(() => call("state"));
      if (!taken(now)) return;
      const left = entry(id)?.scopes.filter((s) => s.kind !== at.kind || s.id !== at.id);
      if (!now.ok || !left?.length || left.length === entry(id).scopes.length) {
        V.place(at, now.ok ? null : V.errorText(now));
        if (now.ok && left?.length === 0) await nowhere(id);
        return;
      }
    }
    const r = await V.opened(() => call("allow", { id, place: at, on }));
    if (!taken(r)) return;
    if (r.ok && !on) off.add(id);
    V.place(at, r.ok || r.quiet || r.code === "LAST_PLACE" ? null : V.errorText(r));
    if (r.code === "LAST_PLACE" && entry(id)) await nowhere(id);
  }

  // ── Adding ──
  function adding(at) {
    const place = { ...at, ...(at.kind === "project" ? { workspaceId: V.placeNames(at).workspaceId } : {}) }, rest = new Map(V.restAt(V.state.entries, place).map((r) => [r.id, r]));
    const fresh = () => V.newLogin([{ kind: at.kind, id: at.id }]), name = () => V.placeNames(at).short ?? t("this place");
    if (!rest.size) { fresh(); return; }
    let chosen = null, search = "";
    const meaning = (standing) => (at.kind === "project"
      ? standing ? t("Agents of {project} may then use it without asking you.", { project: name() }) : t("Agents of {project} may then ask for it.", { project: name() })
      : standing ? t("Agents of {workspace} and all its projects may then use it without asking you.", { workspace: name() }) : t("Agents of {workspace} and all its projects may then ask for it.", { workspace: name() }));
    const means = h("p.dim", meaning(false)), list = h("div"), cost = h("div"), go = button("main", t("Allow"), async () => {
      const r = await V.opened(() => call("allow", { id: chosen, place: at, on: true }));
      if (!taken(r)) return;
      if (r.ok || r.state) V.place(at, r.ok ? null : V.errorText(r)); else if (!r.quiet) V.tell(problem, hint("bad", V.errorText(r)));
    }, { disabled: true }), problem = h("div");
    const pick = (id) => {
      chosen = id;
      go.disabled = false;
      const lines = V.costText(at.kind, name(), rest.get(id));
      put(cost, lines.length > 0 && hint("warn", ...lines), at.kind === "project" && V.ownRule());
      put(means, meaning(entry(id)?.standing));
    };
    const fill = () => {
      const words = search.toLowerCase().split(/\s+/).filter(Boolean), all = V.byName(V.state.entries.filter((e) => rest.has(e.id)));
      const found = all.filter((e) => words.every((w) => `${e.sites.join(" ")} ${e.username}`.toLowerCase().includes(w)));
      put(list, found.length ? h("div.card", found.map((e) => h("label.row", h("input", { type: "radio", name: "login", checked: e.id === chosen, onchange: () => pick(e.id) }),
        h("span.grow.full", e.sites.map((s) => h("div", V.site(s))), h("div.dim.small", e.username || t("no user name"))),
        e.standing && h("span.mark", t("without asking"))))) : h("p.dim", t("Nothing found.")));
    };
    fill();
    const back = () => V.place(at);
    show([h("div.tight", h("div", button("link", `‹ ${t("Back")}`, back)), h("h1", t("Allow a login here"))),
      means,
      rest.size > 8 && h("input", { type: "search", placeholder: t("Search"), spellcheck: false, oninput: (e) => { search = e.target.value; fill(); } }), list, cost, problem,
      h("div.line", button("plain", t("New login…"), fresh), h("span.grow"), button("", t("Cancel"), back), go)]);
  }
})();
