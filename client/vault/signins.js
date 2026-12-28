// Sign-ins of another browser of this Mac, taken to the agents: the cookies and the Local Storage of the websites a person chose, into the container on the server for one workspace or project, and
// the cookies into this app's own browser as well. They never see the vault, and need none. Part of vault.js, which hands over what it needs (`v`) and takes the actions into its own list.
//
// The page names websites and a place; every value stays in the main process. The server is asked first whether it takes an import for that place at all, and only then the person for the key of the
// browser. Each website goes by itself, sealed to a key that only the container has: neither the gateway nor what stands in front of it reads along.
//
// What was read is a DRAFT like that of imports.js: it ends with the page, the window, the account, after `v.keepMs` by the clock, with another order and when everything is through. A run that is under way
// ends with it: not one website more goes out. Until then the same order goes on where it stopped, and a website whose answer was lost is sent again under its old number, for which the container gives its
// first answer.
import crypto from "node:crypto";
import { scopeOf } from "../import/kept.js";
import { TIED } from "../import/reader.js";
import { websiteOf } from "../import/website.js";
import { importView, line, takenView } from "./answers.js";
import { sealFill } from "./crypto.js";
import { readingWith } from "./imports.js";

/** So often a website is sent whose answer does not come. */
const TRIES = 2;
/** What the container says of one website alone; the others go on. */
const ONE = ["BODY", "EXCLUDED", "TOO_LARGE"];
const PLACE = /^[\w.:-]{1,128}$/;

/** `v`: `refuse`, `Refusal`, `ask`, `load`, `sound` (signed in, and nothing odd about the server), `view()`, `places()` (the workspaces, null = unknown), `emit`, `reader`, `kept` (../import/kept.js), `device()` (the name
 *  of this Mac), `now`, `later`, `stop`, `keepMs`, `stands()`. */
export function createSignIns(v) {
  const { refuse, Refusal, reader, kept } = v, fromReader = readingWith(v, "NO_SIGNINS_THERE");
  let draft = null, timer = null, running = false; // { userId, at, late, asked, run, scopes, key, n, queue, of, results, over }
  const forget = (key) => { if (key) v.ask("DELETE", `/api/logins/import/${key.importId}`).catch(() => { /* its key ends by itself */ }); };
  /** The container keeps the key no longer than it is needed: with it gone it makes ready what came in. */
  const letGo = (d) => { const { key } = d; d.key = null; forget(key); };
  const drop = () => { v.stop(timer); const d = draft; draft = null; if (d) letGo(d); };
  /** Whether this run may go on: its draft is the one that stands, and the page that gave the order is there. */
  const goesOn = (d) => { if (draft !== d || !v.stands()) refuse("CANCELLED"); };
  /** What an order is about. Only for the same browser, websites and place the draft counts. */
  const askedFor = (o) => JSON.stringify([o.browser, o.profile, o.place?.kind, o.place?.id, o.chosen]);
  function overdue() { if (draft && !running && (draft.late || v.now() - draft.at >= v.keepMs)) drop(); }
  const placeForm = (p) => ["workspace", "project"].includes(p?.kind) && typeof p.id === "string" && PLACE.test(p.id);

  /** Asks an older server nothing it would not understand twice: without the route there is no import there. */
  async function open(place) {
    let r;
    try { r = importView(await v.ask("POST", "/api/logins/import", { scope: { kind: place.kind, id: place.id } })); } catch (e) { if (e.code === "OLD_SERVER") refuse("NO_IMPORTS"); throw e; }
    return r ?? refuse("SERVER");
  }
  /** The profiles of this app's browser an import reaches: the place's own, and for a workspace those of its projects, but for the ones the website belongs to. What cannot be found out counts as theirs. */
  async function reach(place, sites) {
    const own = scopeOf(place), all = new Map(sites.map((s) => [s, [own]]));
    if (place.kind === "project") return all;
    const { entries = [] } = v.view();
    for (const { id } of (await v.places())?.find((w) => w.id === place.id)?.projects ?? []) {
      let list;
      try { list = (await v.ask("GET", `/api/logins/imports?scope=project&id=${encodeURIComponent(id)}`)).imports; } catch (e) { if (!(e instanceof Refusal)) throw e; }
      if (!Array.isArray(list)) continue;
      const theirs = new Set(list.map((i) => i?.site));
      for (const e of entries) if (e.scopes.some((s) => s.kind === "project" && s.id === id)) for (const host of [...e.sites.map((s) => new URL(s).hostname), ...(e.domains ?? [])]) theirs.add(websiteOf(host) ?? host);
      for (const [site, scopes] of all) if (!theirs.has(site)) scopes.push(scopeOf({ kind: "project", id }));
    }
    return all;
  }

  async function sent(d, { site, cookies, storage }) {
    const value = { source: { browser: d.run.browser, profile: d.run.profile, profileLabel: d.run.label, device: await v.device() }, cookies, storage };
    for (let i = 1, renewed = false; ; i++) try {
      goesOn(d);
      const bound = { importId: d.key.importId, n: d.n, site };
      return takenView(await v.ask("POST", `/api/logins/import/${d.key.importId}`, { n: d.n, site, sealed: sealFill(value, d.key.publicKey, bound, { kind: "import" }) }), site) ?? refuse("SERVER");
    } catch (e) {
      if (e.code === "OFFLINE" && i < TRIES) continue;
      if (e.code !== "OVER" || renewed) throw e;
      // Its quarter of an hour is over, or the container has started anew. Or somebody else is signed in: `load` says so.
      await v.load();
      v.sound();
      goesOn(d);
      d.key = await open(d.run.place);
      renewed = true;
      i = 0;
    }
  }
  /** One website → what the page shows of it. `state` as in reader.js, or "refused"; `here`: what this app's browser has of it, "all" · "part" (no partitioned cookies, no Local Storage) · "none"; null = it is not on the server. */
  async function one(d, x) {
    const { site, state, left, tied } = x, told = { site, state, left: { ...left, refused: 0, kept: 0 }, tied, waits: 0, here: null, why: null };
    if (!x.cookies.length && !x.storage.length) return told;
    let r;
    try { r = await sent(d, x); } catch (e) { if (!ONE.includes(e.code)) throw e; d.n++; return { ...told, state: "refused", why: e.code }; }
    d.n++;
    d.over = Math.max(d.over, r.over ?? 0);
    Object.assign(told.left, { refused: r.cookies.refused, kept: r.storage.refused });
    if (!r.cookies.set && !r.storage.kept) return { ...told, state: "refused" };
    told.waits = r.waits;
    if (r.cookies.refused || r.storage.refused) told.state = "partial";
    // From here on it is on the server, whatever becomes of this app's browser.
    try { told.here = (await kept.took(d.userId, d.run, d.scopes.get(site), site, x.cookies)) || x.storage.length ? "part" : "all"; } catch (e) { console.warn(`cbase: cookies of an import could not be put into this app's browser (${e?.name ?? "error"})`); told.here = "none"; }
    return told;
  }
  const progress = (d) => ({ done: d.of - d.queue.length, of: d.of });
  async function begin(order) {
    const { browser, profile, place, chosen } = order;
    if (!placeForm(place) || !Array.isArray(chosen) || !chosen.length || !chosen.every((s) => line(s, 253))) refuse("BODY");
    const { profiles = [] } = await fromReader(() => reader.open(browser)), label = profiles.find((p) => p.id === profile)?.label ?? refuse("BROWSER_DENIED");
    const key = await open(place);
    let read, scopes;
    try {
      scopes = await reach(place, chosen);
      read = await fromReader(() => reader.cookies({ browser, profile, sites: chosen }));
      if (!v.stands()) refuse("CANCELLED"); // somebody may have taken as long as they liked at the question for the key
    } catch (e) { forget(key); throw e; }
    drop();
    draft = { userId: v.view().userId, at: v.now(), late: false, asked: askedFor(order), run: { id: crypto.randomUUID(), place: { kind: place.kind, id: place.id }, browser, profile, label }, scopes, key, n: 0, queue: read, of: read.length, results: [], over: 0 };
    timer = v.later(() => { draft.late = true; overdue(); }, v.keepMs);
    timer?.unref?.();
    return draft;
  }

  const actions = {
    /** The websites somebody may be signed in at, by name alone: `[{ site, mark, tied }]`. */
    async signinNames({ browser, profile }) {
      return { sites: (await fromReader(() => reader.websites({ browser, profile }))).map((s) => ({ ...s, tied: TIED.includes(s.site) })) };
    },
    /** "Refresh": where this Mac had the website from, if it was this Mac and for this place. `known` null: the person starts from the beginning, with nothing chosen. */
    async signinKnown({ place, site }) {
      v.sound();
      const k = placeForm(place) && typeof site === "string" ? kept.known(v.view().userId, place, site) : null;
      const b = k && (await fromReader(() => reader.browsers())).find((x) => x.id === k.browser);
      return { known: b ? { site, tied: TIED.includes(site), browser: b, profile: { id: k.profile, label: k.label } } : null };
    },
    /** Takes these websites to `place`. The same order once more, or `on`, goes on where it stopped; any other one begins anew, and nothing of the former goes out any more. → `{ done, of, results, over }`: per website what became of it (`one`). */
    async signinTake(order) {
      await v.load();
      v.sound();
      if (draft && (draft.userId !== v.view().userId || (order.on !== true && draft.asked !== askedFor(order)))) drop();
      const d = draft ?? (order.on === true ? refuse("DRAFT_GONE") : await begin(order));
      running = true;
      try {
        v.emit("import", progress(d));
        while (d.queue.length) { d.results.push(await one(d, d.queue[0])); d.queue.shift(); v.emit("import", progress(d)); }
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        refuse(e.code, { ...e.more, ...progress(d), results: d.results, over: d.over });
      } finally { running = false; overdue(); if (draft !== d) letGo(d); } // a key that came after the end goes back, too
      const { results, over, of } = d;
      if (draft === d) drop();
      return { done: of, of, results, over };
    },
    /** The page went on to something else. */
    signinDrop() { drop(); return {}; },
  };
  return { actions, wake: overdue, drop };
}
