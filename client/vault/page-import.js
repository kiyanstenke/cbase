// Logins from outside: from the file of another password manager, or the passwords of another browser of this Mac. The page sees websites, user names and what will become
// of each row; the file and every password stay in the main process (imports.js). Nothing is chosen for the person, nothing that is there is overwritten, and what does
// not get into the vault is named.
//
// macOS may refuse the folder of another browser. That is a screen of its own (`refused`), never "nothing found": first the person can choose the folder; only when that
// was not enough either, Full Disk Access is explained, with what it means, and after the import the reminder to switch it off again.
"use strict";
(() => {
  const { t, h, put, call, button, hint, field, show, form } = V;
  const header = (title, back) => h("div.tight", back && h("div", button("link", `‹ ${t("Back")}`, back)), h("h1", title));
  const siteText = (s) => s.replace(/^https:\/\//, "");
  /** Where a program of the bundle stands in the list of the System Settings. */
  const APP = "cbase Client";

  // ── What becomes of a row ──
  const pair = (x, code, note, both) => (x.length > 1 ? both : x[0] === "code" ? code : note);
  const differText = (x) => pair(x, t("already there, with another one-time code"), t("already there, with another note"), t("already there, with another one-time code and note"));
  const stateText = (l) => ({
    same: t("already there"), other: t("there with another password"), twice: t("twice in the file"),
    lacks: t("already there, without {what}", { what: [...l.missing.map(siteText), l.adds.includes("code") && t("its one-time code"), l.adds.includes("note") && t("its note")].filter(Boolean).join(", ") }),
    differs: differText(l.differs),
  })[l.state] ?? "";
  const skipText = (why) => ({
    "no-website": t("no website"), app: t("belongs to a phone app"), kind: t("not a login"), empty: t("neither password nor code"), username: t("user name cannot be stored"),
    password: t("password cannot be stored"), note: t("note too long"), http: t("only over http: anyone on the way can read along"), unreadable: t("cannot be read"),
    account: t("account of an AI provider: sign in to it in cbase itself"), server: t("the sign-in of cbase itself"), gone: t("deleted or changed in the browser in the meantime"),
  })[why] ?? why;
  const leftOf = ({ left }) => [
    left.sites.length > 0 && t("left out: {addresses}", { addresses: left.sites.join(", ") }), left.code && t("code not readable, left out"), left.note && t("note not readable, left out"),
    ...left.columns.map((c) => (typeof c === "number" ? t("column {n} left out", { n: c }) : t("column “{name}” left out", { name: c }))),
  ].filter(Boolean);
  /** What a login that was there already did not get after all. */
  const missedText = (what, l) => ({
    password: t("there with another password"), site: t("left out: {addresses}", { addresses: l.missing.map(siteText).join(", ") }), code: t("already there, with another one-time code"), note: t("already there, with another note"),
    standing: t("not changed: it has a standing permission that was not switched on at this Mac"),
  })[what];
  const nameOf = (sites, username) => `${sites.map(siteText).join(", ")} · ${username || t("no user name")}`;
  const named = (l) => nameOf(l.sites, l.username);
  const drop = () => { call("importDrop"); };
  /** A screen with something on it that is nowhere else: a request of an agent waits beside it, and closing the window asks. */
  const keep = (dirty = () => true) => { V.dirty = dirty; };
  /** After a failure: where the draft itself is gone, all that is left is to read that. */
  const keepUnless = (failed) => { if (failed?.code === "DRAFT_GONE") V.reading = true; else keep(); };
  /** The rows that stand there more than once, with the same website and user name. */
  const alike = (rows) => { const n = new Map(), of = (r) => JSON.stringify([r.sites, r.username.toLowerCase()]); for (const r of rows) n.set(of(r), (n.get(of(r)) ?? 0) + 1); return rows.filter((r) => n.get(of(r)) > 1); };

  // ── Where from ──
  /** The two kinds there are, above the first screen of each. `way`: what the other one is opened with. */
  V.importTabs = (active, way) => h("div.tabs", { role: "tablist" }, [["sign-ins", t("Sign-ins"), () => V.importSignIns(way)], ["passwords", t("Passwords"), () => V.importLogins(way.back, way)]].map(([key, label, go]) => h("button", { type: "button", role: "tab", ariaSelected: String(key === active), onclick: () => { if (key !== active) go(); } }, label)));
  /** `way`: `{ place, back }`, where it was opened from. `back` null: the window came up for this alone. */
  V.importLogins = async (back = V.logins, way = { place: null, back }) => {
    drop(); // whatever stood here before
    if (!V.state.exists) {
      show([header(t("Import logins"), back), V.importTabs("passwords", way), h("p", t("Passwords go into your vault. Sign-ins do not need one.")), h("div.line.right", button("main", t("Set up the vault"), () => V.setUp(() => V.importLogins(back, way), { cancel: () => V.importLogins(back, way) })))]);
      return;
    }
    const problem = h("div"), list = h("div.card", h("p.row.dim", t("One moment…")));
    const file = async () => {
      const r = await V.signedIn(() => call("importFile"));
      if (!r.ok) { if (!r.quiet) V.tell(problem, hint("bad", V.errorText(r))); return; }
      if (!r.cancelled) go(r, again);
    };
    const again = () => V.importLogins(back, way);
    const row = (title, text, onclick, more = {}) => h("button.row", { type: "button", onclick, ...more }, h("span.grow.full", h("div", title), text && h("div.dim.small", text)), h("span.mark", "›"));
    show([header(t("Import logins"), back), V.importTabs("passwords", way), problem,
      h("div.tight", h("h2", t("From a file")), h("p.dim.small", t("Export a CSV file from Chrome, Edge, Firefox, Safari, Passwords, 1Password or Bitwarden and choose it here. It is read on this Mac and not uploaded."))),
      h("div.card", row(t("Choose a file…"), null, file, { "data-first": "" })),
      h("h2", t("Passwords of a browser on this Mac")), list]);
    const r = await call("importSources");
    if (!list.isConnected) return;
    put(list, ...(r.ok && r.browsers.length ? r.browsers.map((b) => row(b.name, null, () => browser(b, again))) : [h("p.row.dim", r.ok ? t("Neither Chrome, Edge nor Brave is on this Mac.") : V.errorText(r))]));
    if (r.fullDisk) list.after(reminder());
  };

  // ── May it be read ──
  /** A look at the folder of a browser: on to its profiles, or to what stands in the way. `to(b, profile, back)`: what comes with a profile, `pick`: the one it is about, `{ id, label }`; where it is gone, no other one takes its place unasked. */
  async function browser(b, back, way = {}, look = "importBrowser") {
    const { to = names, pick = null } = way, wanted = (p) => p.id === pick?.id;
    const r = await V.signedIn(() => call(look, { browser: b.id }));
    if (r.quiet) return;
    if (!r.ok) { refused(b, back, null, V.errorText(r), way); return; }
    if (r.step === "ready") {
      if (r.profiles.some(wanted)) to(b, r.profiles.find(wanted), back);
      else if (r.profiles.length === 1 && !pick) to(b, r.profiles[0], back);
      else if (!r.profiles.length) refused(b, back, null, t("{browser} has no profile on this Mac.", { browser: b.name }), way);
      else show([header(b.name, back), pick && hint("warn", t("This came from the profile “{profile}”, and that one is no longer there.", { profile: pick.label })), h("p", t("Which profile?")), h("div.card", r.profiles.map((p) => h("button.row", { type: "button", onclick: () => to(b, p, () => browser(b, back, way)) }, h("span.grow.full", p.label), h("span.mark", "›"))))]);
    } else if (r.step === "absent") refused(b, back, null, t("{browser} has stored nothing on this Mac.", { browser: b.name }), way);
    else if (!r.cancelled) refused(b, back, r.step, r.wrong ? t("That was another folder. Choose the one that is open when the dialog comes up.") : null, way);
  }
  /** `step`: "choose" · "full-disk" · null (something else is wrong, `note` says what). */
  function refused(b, back, step, note = null, way = {}) {
    // A file holds passwords and no sign-ins: from there it is another import.
    const again = button("plain", t("Try again"), () => browser(b, back, way)), other = button("", t("Use a file instead"), way.to ? () => V.importLogins(back, { place: null, back }) : back);
    if (step === null) { show([header(b.name, back), hint("warn", note), h("div.line.right", other, again)]); return; }
    const title = header(t("macOS does not let cbase read the data of {browser}.", { browser: b.name }), back);
    if (step === "choose") {
      show([title, h("p", t("That is how macOS protects the data of other apps. Choose the folder yourself, that can be enough: the dialog opens right in it, and you only press “Open”.")),
        note && hint("warn", note), h("div.line.right", other, again, button("main", t("Choose the folder…"), () => browser(b, back, way, "importFolder")))]);
      return;
    }
    show([title, h("p", t("The folder alone was not enough. One way is left: Full Disk Access.")),
      hint("warn", t("With it, cbase may read every file on this Mac, also your mail, your messages and the data of all other apps. macOS has no smaller switch for this. cbase uses it for this import only.")),
      h("div.tight", h("h2", t("How to switch it on")), h("p", t("1. Open the System Settings with the button below.")), h("p", t("2. Switch on “{app}” in the list. If it is not there, add it with “+” from your applications.", { app: APP })),
        h("p", t("3. macOS may want to quit and open the app again. Then come back to this page.")), h("p", t("4. After the import, switch it off again in the same place. cbase reminds you."))),
      note && hint("warn", note), h("div.line.right", other, again, button("main", t("Open System Settings"), () => call("importSettings")))]);
  }
  const reminder = () => hint("warn", t("cbase has Full Disk Access: it may read every file on this Mac. If you switched it on for the import, switch it off again now: System Settings, Privacy & Security, Full Disk Access, “{app}”.", { app: APP }),
    h("div.line", button("plain", t("Open System Settings"), () => call("importSettings"))));

  V.importParts = { header, browser, reminder };

  // ── The passwords of a browser: names first ──
  async function names(b, profile, back) {
    const r = await V.signedIn(() => call("importNames", { browser: b.id, profile: profile.id }));
    if (r.quiet) return;
    if (!r.ok) { if (r.code === "BROWSER_DENIED") browser(b, back); else refused(b, back, null, V.errorText(r)); return; }
    const title = t("Passwords of {browser}", { browser: b.name });
    if (!r.logins.length) { show([header(title, back), h("p", t("There is no password here that can be imported.")), leftOut(r.skipped.map((s) => ({ text: `${s.site ? `${siteText(s.site)}: ` : ""}${skipText(s.why)}` })))]); return; }
    const rows = r.logins.map((l) => ({ key: l.id, sites: [l.site], username: l.username, note: "", fresh: true })), from = new Map(r.logins.map((l) => [l.id, l]));
    // The browser has two lists, and one login can stand in both, with an old password in one of them.
    for (const row of alike(rows)) {
      const { list, changed } = from.get(row.key);
      row.note = [list === "account" ? t("from the account in the browser") : t("from this Mac"), changed !== null && t("password of {date}", { date: V.when(changed) })].filter(Boolean).join(", ");
    }
    choose({
      title, back, rows, room: null, all: t("Select all"), below: [leftOut(r.skipped.map((s) => ({ text: `${s.site ? `${siteText(s.site)}: ` : ""}${skipText(s.why)}` }))),
        hint("note", t("macOS asks for the password of your Mac to read the key of {browser}. cbase does not see it. Choose “Allow”.", { browser: b.name }))],
      async run(chosen, scopes) {
        const values = await V.opened(() => call("importValues", { browser: b.id, profile: profile.id, chosen: chosen.map((id) => { const { site, username } = from.get(id); return { id, site, username }; }) }));
        if (!values.ok) return values;
        const look = await V.opened(() => call("importLook"));
        if (!look.ok) return look;
        // Chosen were names. What is there already stays as it is, and is told at the end.
        const goes = look.rows.filter((l) => ["new", "lacks"].includes(l.state));
        into(goes, look, scopes, null);
        return null;
      },
    });
  }

  // ── A file ──
  /** The next step of the draft, whatever it is. */
  async function go(r, back) {
    if (r.step === "columns") { columns(r, back); return; }
    if (r.step === "letters") { letters(r, back); return; }
    if (r.step === "choose") { fromFile(r, back); return; }
    const next = await V.opened(() => call("importLook"));
    if (next.ok) go(next, back); else stopped(back, next.quiet ? null : next);
  }
  /** The vault stayed shut, or something is wrong with the file: the draft stands, and one button goes on. */
  const stopped = (back, failed = null) => {
    show([header(t("Import logins"), back), failed ? hint("bad", V.errorText(failed)) : h("p", t("The vault is closed. Open it to go on.")), h("div.line.right", button("", t("Cancel"), back), button("main", t("Go on"), () => go({ step: "ready" }, back)))]);
    keepUnless(failed);
  };
  function columns(r, back) {
    const label = (c, i) => c.name || `${t("Column {n}", { n: i + 1 })}${c.sample ? ` (${c.sample})` : ""}`, picks = {};
    const names = { url: t("Website"), username: t("User name"), password: t("Password"), note: t("Note"), totp: t("One-time code") };
    show([header(t("Which column holds what?"), back), !r.named && h("p.dim", t("The first line of this file names no columns. It counts as a login.")),
      form(r.fields.map(({ field: f, at }) => {
        picks[f] = h("select", {}, h("option", { value: "" }, t("not in the file")), r.columns.map((c, i) => h("option", { value: String(i), selected: i === at }, label(c, i))));
        return field(names[f], picks[f]);
      }), t("Continue"), async () => {
        const said = await V.signedIn(() => call("importColumns", { columns: Object.fromEntries(Object.entries(picks).map(([f, s]) => [f, s.value === "" ? null : Number(s.value)])) }));
        if (!said.ok) return said.quiet ? null : said;
        go(said, back);
        return null;
      }, { cancel: back })]);
    keep();
  }
  function letters(r, back) {
    show([header(t("Are these letters right?"), back),
    h("p", t("The file does not say how its letters are written. If they are wrong here, they would be wrong in the passwords as well: then export it again as UTF-8.")),
    r.words.length ? h("div.card", r.words.map((w) => h("div.row", h("span.grow.full", w)))) : hint("warn", t("Only passwords have such letters, and they are not shown here. Compare one of them after the import.")),
    h("div.line.right", button("", t("Cancel"), back), button("main", t("They are right"), async () => { const said = await call("importLetters"); if (said.ok) go(said, back); else stopped(back, said); }))]);
    keep();
  }
  function fromFile(r, back) {
    const rows = r.rows.map((l) => ({ key: l.i, sites: l.sites, username: l.username, note: [stateText(l), ...leftOf(l)].filter(Boolean).join(" · "), fresh: ["new", "lacks"].includes(l.state), adds: l.state === "lacks" }));
    choose({
      title: t("Import logins"), back, rows, room: r.room, all: t("Select everything new"), below: [leftOut(r.skipped.map((s) => ({ row: s.row, text: `${s.name ? `${siteText(s.name)}: ` : ""}${skipText(s.why)}` })))],
      run: async (chosen, scopes) => { into(r.rows.filter((l) => chosen.includes(l.i)), r, scopes, "file"); return null; },
    });
  }
  const leftOut = (lines) => lines.length > 0 && h("details.small.dim", h("summary", lines.length === 1 ? t("1 login is left out") : t("{n} logins are left out", { n: lines.length })),
    h("div.tight", lines.map((l) => h("div", l.row ? `${t("Line {n}", { n: l.row })}: ` : "", l.text))));

  // ── The choice ──
  /** Rows with a tick in front, none set. `room`: how many new ones the vault takes, null = not known yet. */
  function choose({ title, back, rows, room, all, below, run }) {
    const chosen = new Set(), problem = h("div"), list = h("div.card.scroll");
    // What the places cost is said for everything chosen together. A login that is there already keeps its places.
    const picker = V.scopePicker([{ kind: "all", id: "" }], () => ({ sites: [...new Set(rows.filter((r) => chosen.has(r.key) && !r.adds).flatMap((r) => r.sites))] }), 10);
    const fresh = rows.filter((r) => r.fresh), start = h("button.main", { type: "button" }, t("Import")), every = fresh.length > 0 && button("link", all, () => { const off = fresh.every((r) => chosen.has(r.key)); for (const r of fresh) if (off) chosen.delete(r.key); else chosen.add(r.key); draw(); });
    let search = "";
    const count = () => {
      const adding = rows.filter((r) => chosen.has(r.key) && !r.adds).length;
      start.textContent = chosen.size ? t("Import {n}", { n: chosen.size }) : t("Import");
      start.disabled = !chosen.size || (room !== null && adding > room);
      if (room !== null && adding > room) put(problem, hint("warn", t("The vault has room for {n} more.", { n: Math.max(0, room) })));
      else if (problem.querySelector(".hint.warn")) put(problem);
      picker.price();
      if (every) every.textContent = fresh.every((r) => chosen.has(r.key)) ? t("Select none") : all;
    };
    const draw = () => {
      const words = search.toLowerCase().split(/\s+/).filter(Boolean), found = rows.filter((r) => words.every((w) => `${r.sites.join(" ")} ${r.username}`.toLowerCase().includes(w)));
      put(list, found.length ? found.map((r) => h("label.row", h("input", { type: "checkbox", checked: chosen.has(r.key), onchange: (e) => { if (e.target.checked) chosen.add(r.key); else chosen.delete(r.key); count(); } }),
        h("span.grow.full", r.sites.map((s) => h("div", V.site(s))), h("div.dim.small", [r.username || t("no user name"), r.note].filter(Boolean).join(" · "))))) : h("p.row.dim", t("Nothing found.")));
      count();
    };
    start.addEventListener("click", async () => {
      const scopes = picker.read();
      if (!scopes.length) { V.tell(problem, hint("bad", t("Choose at least one place."))); return; }
      start.disabled = true;
      put(problem);
      const r = await run([...chosen], scopes);
      start.disabled = false;
      if (r && !r.ok && !r.quiet) V.tell(problem, hint("bad", V.errorText(r)));
    });
    show([header(title, back), rows.length ? [h("input", { type: "search", placeholder: t("Search"), spellcheck: false, oninput: (e) => { search = e.target.value; draw(); } }), every && h("div.line", every), list] : h("p", t("No login in this file can be imported.")),
      below, rows.length > 0 && [h("h2", t("Allowed in")), picker.box], problem, h("div.line.right", button("", t("Cancel"), back), rows.length > 0 && start)]);
    keep(() => chosen.size > 0);
    draw();
  }

  // ── Into the vault ──
  /** `goes`: the rows that were chosen, `all`: what the draft held, for the words at the end: by then its values are gone. `file`: it came from one, which has to go now. */
  async function into(goes, all, scopes, file) {
    const byRow = new Map(all.rows.map((l) => [l.row, l])), line = (row, text) => ({ row: file ? row : null, at: row, text });
    const only = [
      ...all.rows.flatMap((l) => {
        const chosen = goes.includes(l), done = l.state === "same" || l.state === "twice";
        const what = [...(chosen || done ? [] : [file ? t("not chosen") : stateText(l)]), ...(chosen && l.state === "lacks" && l.differs.length ? [differText(l.differs)] : []), ...leftOf(l)];
        return what.length ? [line(l.row, `${named(l)}: ${what.join(", ")}`)] : [];
      }),
      ...all.skipped.map((s) => line(s.row, `${s.name ? `${siteText(s.name)}${s.username ? ` · ${s.username}` : ""}: ` : ""}${skipText(s.why)}`)),
    ];
    const order = { chosen: goes.map((l) => l.i), scopes };
    let told = { done: 0, of: goes.length };
    const said = () => (!told.of ? t("Nothing was added to the vault.") : told.of === 1 && told.done === 1 ? t("1 login is in the vault now.") : t("{n} of {of} logins are in the vault now.", { n: told.done, of: told.of }));
    const count = h("p", said());
    V.onimport = (r) => { told = { done: r.done, of: r.of }; put(count, said()); };
    const run = async () => {
      show([h("h1", t("Import logins")), count]);
      keep(); // to the end: between two calls nothing runs, and the next screen would come over whatever took this one's place
      let r = { ok: true, left: [], over: [] };
      if (told.of) r = await V.opened(() => call("importRows", order));
      if (r.ok) { await finished(r); return; }
      if (r.done !== undefined) told = { done: r.done, of: r.of };
      put(count, said());
      show([h("h1", t("Import stopped")), count, !r.quiet && hint("bad", V.errorText(r)), file && h("p.dim", t("Keep the file until the rest is in, too.")),
        h("div.line.right", button("", t("Stop here"), () => { drop(); V.list(); }), r.code !== "DRAFT_GONE" && button("main", t("Go on"), run))]);
      keepUnless(r);
    };
    const finished = async (r) => {
      told = { done: told.of, of: told.of };
      const sources = await call("importSources"), state = await V.signedIn(() => call("state"));
      if (state.ok) V.state = state;
      if (!count.isConnected) return; // the person left for something else
      const twins = [...new Set(alike(goes.filter((l) => l.state !== "lacks")).map(named))];
      const lines = [...only, ...r.left.map(({ row, what }) => line(row, `${named(byRow.get(row))}: ${what.map((w) => missedText(w, byRow.get(row))).join(", ")}`))].sort((a, b) => a.at - b.at);
      show([h("h1", t("Import done")), h("p", said()),
        lines.length > 0 && [h("h2", file ? t("Only the file has:") : t("Not taken over:")), h("div.card.scroll", lines.map((l) => h("div.row", h("span.grow.full.small", l.row ? `${t("Line {n}", { n: l.row })}: ${l.text}` : l.text))))],
        twins.length > 0 && hint("warn", t("In the vault more than once now. Find out which password is right, and delete the other login:"), ...twins),
        r.over.map(({ row, why }) => hint("note", `${named(byRow.get(row))}: ${V.permissionText(why)}`)),
        file && hint("warn", lines.length ? t("The file still holds all passwords in readable form. Once you have what you need of the list above, delete it, and empty the trash.") : t("The file still holds all passwords in readable form. Delete it, and empty the trash.")),
        sources.fullDisk === true && reminder(), h("div.line.right", button("main", t("Done"), V.list))]);
      if (lines.length || twins.length || r.over.length) keep();
      V.reading = file !== null || sources.fullDisk === true; // what is left to do now stands here alone, too, but nobody has to be asked about it
    };
    await run();
  }
})();
