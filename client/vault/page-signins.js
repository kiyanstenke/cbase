// Sign-ins of another browser of this Mac for the agents of one place: which browser, which websites, for whom, once more in one sight, and what became of each. The page sees names of websites; every
// cookie stays in the main process (signins.js). Nothing is chosen for the person, and the key of the browser is asked for after the last look and not before.
//
// Opened from the list of the vault, from a place on the page of the server, or from there for one website that is to be taken over once more (`site`). That name counts only when this Mac says itself
// that it took it from here for this place; otherwise the import begins with nothing chosen.
"use strict";
(() => {
  const { t, h, put, call, button, hint, show } = V;
  const { header, browser, reminder } = V.importParts, close = () => call("close");
  /** So many websites go in one run (server/backend/electron/server/logins/, import/reader.js CAPS). */
  const MOST = 200;
  const keep = (dirty = () => true) => { V.dirty = dirty; };
  const notice = () => hint("note", t("What you choose leaves this Mac and is kept in your container on the server. Agents and programs working in this place, code from others included, are then signed in as you. Some websites may sign you out here."));
  const inDatabase = () => h("p.dim.small", t("Sites that keep their sign-in in a database of the browser cannot be taken over. Use a login from your vault there."));
  const tiedText = () => t("Google ties its sign-ins to this Mac: elsewhere they may end after a short time.");
  const markText = (mark) => ({ bank: t("Bank##mark"), mail: t("Mail##mark"), "sign-in": t("Signs you in elsewhere##mark") })[mark] ?? null;
  const counted = (n) => (n === 1 ? t("1 website") : t("{n} websites", { n }));

  // ── Where from ──
  /** `place`: where it was asked from, chosen in advance; null = none. `back`: null when the window came up for this alone. */
  V.importSignIns = async ({ place = null, back = null, note = null } = {}) => {
    call("signinDrop"); // whatever stood here before
    const at = { place, again: () => V.importSignIns({ place, back }), leave: back ?? close }, list = h("div.card", h("p.row.dim", t("One moment…")));
    show([header(t("Import sign-ins"), back), V.importTabs("sign-ins", { place, back }), note && hint("warn", note),
      h("p", t("The agents get the sign-ins of the websites you choose, without a password and without the second step.")), notice(),
      h("h2", t("From which browser?")), list, inDatabase()]);
    const r = await call("importSources");
    if (!list.isConnected) return;
    put(list, ...(r.ok && r.browsers.length ? r.browsers.map((b) => h("button.row", { type: "button", onclick: () => browser(b, at.again, { to: names(at) }) }, h("span.grow.full", b.name), h("span.mark", "›"))) : [h("p.row.dim", r.ok ? t("Neither Chrome, Edge nor Brave is on this Mac.") : V.errorText(r))]));
    if (r.fullDisk) list.after(reminder());
  };
  /** One website once more, asked for by the page of the server. */
  async function refresh(place, site) {
    const r = await V.signedIn(() => call("signinKnown", { place, site })), start = (note = null) => V.importSignIns({ place, note });
    if (r.quiet) { close(); return; }
    if (!r.ok || !r.known) { start(r.ok ? t("This Mac did not import this website for this place. Choose where it comes from.") : V.errorText(r)); return; }
    const { browser: b, profile, tied } = r.known, at = { place, again: () => start(), leave: close };
    browser(b, at.again, { pick: profile, to: (_b, p) => summary(at, { b, profile: p, sites: [{ site: r.known.site, tied }], place, back: null }) });
  }
  V.importPage = ({ place = null, site = null }) => { if (place) V.places(); if (place && site) refresh(place, site); else V.importSignIns({ place }); };

  // ── Which websites: names first, none chosen ──
  const names = (at) => async (b, profile, back) => {
    const r = await V.signedIn(() => call("signinNames", { browser: b.id, profile: profile.id })), title = t("Sign-ins of {browser}", { browser: b.name });
    if (r.quiet) return;
    if (!r.ok && r.code === "BROWSER_DENIED") { browser(b, back, { to: names(at) }); return; }
    if (!r.ok || !r.sites.length) { show([header(title, back), r.ok || r.code === "NO_SIGNINS_THERE" ? h("p", t("You are signed in nowhere in this profile, or not in a way that can be taken over.")) : hint("bad", V.errorText(r)), h("div.line.right", button("plain", t("Try again"), () => names(at)(b, profile, back)))]); return; }
    websites(at, { b, profile, title, back, all: r.sites, chosen: new Set() });
  };
  function websites(at, w) {
    const { b, profile, title, back, all, chosen } = w, list = h("div.card.scroll"), many = h("div"), next = button("main", t("Continue"), () => where(at, { ...w, sites: all.filter((s) => chosen.has(s.site)), back: () => websites(at, w) }));
    let search = "";
    const count = () => {
      next.textContent = chosen.size ? t("Continue with {n}", { n: chosen.size }) : t("Continue");
      next.disabled = !chosen.size || chosen.size > MOST;
      put(many, chosen.size > MOST && hint("warn", t("At most {n} websites at once.", { n: MOST })));
    };
    const row = ({ site, mark, tied }) => h("label.row", h("input", { type: "checkbox", checked: chosen.has(site), onchange: (e) => { if (e.target.checked) chosen.add(site); else chosen.delete(site); count(); } }),
      h("span.grow.full", h("div", V.site(`https://${site}`)), tied && h("div.dim.small", tiedText())), markText(mark) && h("span.mark", markText(mark)));
    const draw = () => { const words = search.toLowerCase().split(/\s+/).filter(Boolean), found = all.filter(({ site }) => words.every((x) => site.includes(x))); put(list, found.length ? found.map(row) : h("p.row.dim", t("Nothing found."))); };
    show([header(title, back), h("p.dim.small", profile.label), h("input", { type: "search", placeholder: t("Search"), spellcheck: false, oninput: (e) => { search = e.target.value; draw(); } }),
      all.some((s) => s.mark) && h("p.dim.small", t("Banks, mail and services that sign you in elsewhere stand first: whoever has them has more than one website.")), list, inDatabase(), many, h("div.line.right", button("", t("Cancel"), at.leave), next)]);
    keep(() => chosen.size > 0);
    draw();
    count();
  }

  // ── For whom ──
  function where(at, w) {
    let chosen = w.place ?? at.place;
    const list = h("div.card"), more = h("div"), next = button("main", t("Continue"), () => summary(at, { ...w, place: chosen, back: () => where(at, { ...w, place: chosen }) }));
    const same = (p) => chosen?.kind === p.kind && chosen.id === p.id;
    const row = (place, name, inset) => h(`label.row${inset ? ".inset" : ""}`, h("input", { type: "radio", name: "place", checked: same(place), onchange: () => { chosen = place; count(); } }), h("span.grow", h("span", name)));
    const count = () => {
      const all = V.placeList(), known = all?.some((x) => same({ kind: "workspace", id: x.id }) || x.projects.some((p) => same({ kind: "project", id: p.id })));
      next.disabled = !known;
      put(more, reaches(chosen));
    };
    const draw = () => {
      const all = V.placeList();
      put(list, all?.length ? all.flatMap((x) => [row({ kind: "workspace", id: x.id }, x.name, false), ...x.projects.map((p) => row({ kind: "project", id: p.id }, p.name, true))]) : h("p.row.dim", all ? t("There is no workspace yet.") : V.unnamed()));
      count();
    };
    show([header(t("For which agents?"), w.back), h("p.dim", counted(w.sites.length)), list, more, h("div.line.right", button("", t("Cancel"), at.leave), next)]);
    keep();
    V.whenNamed(list, draw);
    draw();
  }
  /** What a workspace brings along. */
  const reaches = (place) => {
    const projects = place?.kind === "workspace" ? V.placeList()?.find((x) => x.id === place.id)?.projects ?? [] : [], own = projects.filter((p) => p.own).length;
    return projects.length > 0 && hint("note", t("The projects of this workspace belong to it."), own > 0 && (own === 1 ? t("One of them works in a container of its own: programs in there can use these sign-ins as well.") : t("{n} of them work in containers of their own: programs in there can use these sign-ins as well.", { n: own })));
  };

  // ── Once more in one sight, and then the key ──
  function summary(at, w) {
    const { b, profile, sites, place, back } = w, problem = h("div"), name = h("span"), start = button("main", t("Import {n}", { n: sites.length }), () => run());
    const draw = () => { const { known, name: called } = V.placeNames(place), gone = known && called === null; name.textContent = called ?? (gone ? t("No longer exists") : V.unnamed()); start.disabled = gone; };
    const line = (label, value) => h("div.row", h("span.name", label), h("span.grow.full", value));
    show([header(t("Import sign-ins"), back), h("div.card", line(t("From"), `${b.name}, ${profile.label}`), line(t("For"), name)),
      h("h2", counted(sites.length)), h("div.card.scroll", sites.map(({ site, tied }) => h("div.row", h("span.grow.full", h("div", V.site(`https://${site}`)), tied && h("div.dim.small", tiedText()))))), reaches(place), place.kind === "project" && V.ownRule(), notice(),
      h("p.dim.small", t("What the agents are signed in with on these websites there is replaced. The browser of this app gets the cookies as well, for the same place.")),
      hint("note", t("macOS asks for the password of your Mac to read the key of {browser}. cbase does not see it. Choose “Allow”.", { browser: b.name })), problem, h("div.line.right", button("", t("Cancel"), at.leave), start)]);
    keep();
    V.whenNamed(name, draw);
    draw();
    async function run() {
      start.disabled = true;
      put(problem);
      const r = await take(at, w, { browser: b.id, profile: profile.id, place, chosen: sites.map((s) => s.site) }, problem);
      if (r === null) return;
      start.disabled = false;
      if (!r.quiet) V.tell(problem, hint("bad", V.errorText(r)));
    }
  }

  // ── On the way ──
  /** → the refusal of an import that did not begin: it belongs on the screen it came from. null: another screen has come. */
  async function take(at, w, order, beside) {
    let told = { done: 0, of: w.sites.length };
    const text = () => t("{n} of {of} websites", { n: told.done, of: told.of }), line = h("p.dim", text());
    V.onimport = (r) => { told = { done: r.done, of: r.of }; put(line, text()); if (!line.isConnected) put(beside, line); };
    // What it had come to when the session ended in the middle: whoever closes the sign-in, or signs in as somebody else, still gets to read what is on the server by then.
    let last = null;
    let r = await V.signedIn(async () => { const one = await call("signinTake", order); if (one.done !== undefined) last = one; return one; });
    if (r.ok) { await finished(at, w, r); return null; }
    if (last && r.done === undefined) r = { ...r, done: last.done, of: last.of, results: last.results, over: last.over };
    if (r.done === undefined) return r;
    const box = h("div"), on = button("main", t("Go on"), async () => { on.disabled = true; const again = await take(at, w, { on: true }, box); if (again === null) return; on.disabled = false; if (!again.quiet) V.tell(box, hint("bad", V.errorText(again))); });
    show([h("h1", t("Import stopped")), h("p", t("{n} of {of} websites", { n: r.done, of: r.of })), !r.quiet && hint("bad", V.errorText(r)), box,
      h("div.line.right", button("", t("Stop here"), () => { call("signinDrop"); finished(at, w, r); }), on)]);
    keep();
    return null;
  }

  // ── What became of it ──
  const REFUSED = { EXCLUDED: () => t("account of an AI provider: sign in to it in cbase itself"), TOO_LARGE: () => t("too large, or there is no room left at this place") };
  function lineOf({ state, left, why }) {
    if (state === "refused") return REFUSED[why]?.() ?? t("the server did not take it");
    if (state === "unreadable") return t("cannot be read");
    if (state === "empty") return left.expired ? t("the sign-in has expired") : t("nothing is there any more");
    if (state === "read") return t("taken over");
    const cookies = left.unreadable + left.large + left.refused, reasons = [cookies > 0 && t("cookies that cannot be read or were refused: {n}", { n: cookies }), left.many > 0 && t("more cookies than fit: {n}", { n: left.many }), (left.storage || left.kept > 0) && t("not everything it stores in the browser")].filter(Boolean);
    return `${t("partly taken over")}${reasons.length ? `: ${reasons.join(", ")}` : ""}`;
  }
  async function finished(at, w, { results, over = 0 }) {
    const sources = await call("importSources"), taken = results.filter((r) => ["read", "partial"].includes(r.state)), rest = w.sites.filter((s) => !results.some((r) => r.site === s.site));
    const here = taken.filter((r) => r.here !== "all").map((r) => r.site), odd = results.length !== taken.length || rest.length > 0 || taken.some((r) => r.state === "partial");
    show([h("h1", t("Import done")), h("p", taken.length === w.sites.length ? t("The agents have the sign-ins now, as far as the websites accept them.") : taken.length ? t("{n} of {of} websites were taken over.", { n: taken.length, of: w.sites.length }) : t("Nothing was taken over.")),
      h("div.card.scroll", [...results.map((r) => [r.site, lineOf(r)]), ...rest.map((s) => [s.site, t("not taken over")])].map(([site, text]) => h("div.row", h("span.grow.full", h("div", V.site(`https://${site}`)), h("div.dim.small", text))))),
      taken.some((r) => r.waits > 0) && hint("note", t("Where an agent is working in a browser right now, it gets them as soon as it is done.")),
      over > 0 && hint("warn", t("More is kept for this place than a browser holds. What was used least recently stays out of it.")),
      here.length > 0 && hint("note", t("The browser of this app cannot keep everything of these websites. Sign in there yourself if one of them asks for it: {sites}", { sites: here.join(", ") })),
      taken.some((r) => r.tied) && hint("note", tiedText()), inDatabase(), sources.fullDisk === true && reminder(), h("div.line.right", button("main", t("Done"), () => { V.dirty = null; at.leave(); }))]); // pressed, it was read
    if (odd) keep(); // it stands nowhere else
    V.reading = true;
  }
})();
