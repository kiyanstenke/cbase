// Logins from outside, into the vault: from the file of another password manager (csv.js) or from another browser of this Mac (../import/reader.js). One order at a
// time, a DRAFT, in the main process: the page sees websites, user names and what will happen to each row, never a password and never the file. Part of
// vault.js, which hands over what it needs (`v`) and takes the actions into its own list.
//
// Nothing is chosen for the person and nothing that is there is overwritten. A row is compared with the vault as it stands right then; what a login of it lacks (a
// website, its code, its note) can be added to it, anything else becomes a login of its own. Whatever does not get in is named, before anybody is told to delete the file.
//
// The draft ends with the window, with its page, with another account, after `v.keepMs` by the clock and when everything chosen is in. Until then `importRows` goes on where it stopped: a row that is in
// has left the queue, and a batch whose answer was lost is looked up before it is sent again, by the ids that are made here.
import crypto from "node:crypto";
import fs from "node:fs";
import { BrokenTable, columnsOf, compared, doubtful, FIELDS, fileText, hasHeader, isList, loginsFrom, parseCsv, sampleOf } from "./csv.js";
import { ImportFault } from "../import/browsers.js";
import { scopesForm } from "./answers.js";
import { sealEntry } from "./crypto.js";
import { LIMITS } from "./sheet.js";

const MAX_BYTES = 20 * 1024 * 1024;
const BATCH = 100;
/** The totp of a row in the form `write` takes it. */
const linkOf = ({ secret, algorithm, digits, period }) => `otpauth://totp/x?${new URLSearchParams({ secret, algorithm, digits, period })}`;

/** What a reader of another browser (../import/reader.js) could not do, as a code of the page; `nothing`: the one for a profile without any of what was asked for. */
export const readingWith = ({ refuse, reader }, nothing) => async (run) => {
  if (!reader) refuse("NO_BROWSER");
  try { return await run(); } catch (e) { if (e instanceof ImportFault) refuse(e.code === "NO_DATA" ? nothing : `BROWSER_${e.code}`); throw e; }
};

/** `v`: what vault.js lends: `refuse`, `Refusal`, `ask`, `key`, `load`, `settled`, `view()`, `secretOf`, `write`, `took`, `emit`, `openFile()` (the dialog → a path, null = cancelled), `openSettings()` (to
 *  Full Disk Access), `now`, `later`, `stop`, `keepMs`, `stands()` (whether the page that gave the running order is still there) and `reader` (../import/reader.js). */
export function createImports(v) {
  const { refuse, Refusal, reader } = v;
  let draft = null, timer = null, running = false; // { userId, at, late, table, columns, logins, skipped, rows, queue, of, scopes, left, over }
  const drop = () => { v.stop(timer); draft = null; };
  /** Values that nobody goes on with are not kept: like typed ones, for `v.keepMs`. Somebody may have taken as long as they liked in a dialog: for a page that is gone nothing is begun. */
  function begin(more) {
    if (!v.stands()) refuse("CANCELLED");
    drop();
    draft = { userId: v.view().userId, at: v.now(), late: false, table: null, columns: null, agreed: false, logins: null, skipped: [], rows: null, queue: null, left: [], over: [], ...more };
    timer = v.later(() => { draft.late = true; overdue(); }, v.keepMs);
    timer?.unref?.();
    return draft;
  }
  /** The time goes by the clock: while the Mac sleeps no timer runs. A run on its way comes to its end first, and then what is left of it goes. */
  function overdue() { if (draft && !running && (draft.late || v.now() - draft.at >= v.keepMs)) drop(); }
  const mine = () => { if (draft && draft.userId !== v.view()?.userId) drop(); return draft ?? refuse("DRAFT_GONE"); };
  const fromReader = readingWith(v, "NO_LOGINS_THERE");

  // ── What the page sees ──
  const shownRow = (l, i) => ({ i, row: l.row, sites: l.sites, username: l.username, state: l.state, adds: l.adds, missing: l.missing, differs: l.differs, left: l.left });
  const shown = (d) => ({ step: "choose", rows: d.rows.map(shownRow), skipped: d.skipped, room: LIMITS.entries - v.view().entries.length });
  /** The columns by their names, and without names by an address in them. */
  function columnsStep(d) {
    const { header, rows } = d.table, wide = Math.max(...rows.slice(0, 50).map((r) => r.length), header?.length ?? 0);
    return { step: "columns", named: header !== null, fields: FIELDS.map((f) => ({ field: f, at: d.columns[f] })), columns: Array.from({ length: wide }, (_, i) => ({ name: header?.[i] ?? "", sample: header ? "" : sampleOf(rows, i) })) };
  }
  /** Everything there is, compared with the vault: needs it open. */
  async function compare(d) {
    v.settled();
    v.key();
    await v.load();
    v.settled();
    const held = v.view().entries.flatMap((e) => { try { return [{ id: e.id, sites: e.sites, username: e.username, secret: v.secretOf(e) }]; } catch (x) { if (x.code !== "UNREADABLE") throw x; return []; } });
    d.rows = compared(d.logins, held).map((l) => ({ ...l, id: crypto.randomUUID() }));
    return shown(d);
  }
  async function read(d) {
    if (!d.logins) {
      const r = loginsFrom(d.table.rows, d.columns, d.table.header);
      Object.assign(d, { logins: r.logins, skipped: r.skipped, table: null });
    }
    return compare(d);
  }
  const onwards = (d) => (d.table.sure || d.agreed ? read(d) : { step: "letters", words: doubtful(d.table.rows, d.columns) });

  // ── Into the vault ──
  const alike = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /** Adds to a login what it lacks. → what stays behind, by name. */
  async function complete(l, over) {
    const e = v.view().entries.find((x) => x.id === l.into);
    if (!e) return null; // deleted elsewhere since it was compared
    const there = v.secretOf(e), { secret } = l;
    if (there.password !== secret.password) return ["password"]; // by now it is another login than the one that was meant
    const sites = l.adds.includes("site") ? [...new Set([...e.sites, ...l.missing])].sort() : e.sites, fits = sites.length <= LIMITS.sites, left = fits ? [] : ["site"];
    const note = l.adds.includes("note") && !there.note ? secret.note : null, totp = l.adds.includes("code") && !there.totp ? linkOf(secret.totp) : null;
    if (l.adds.includes("note") && there.note && there.note !== secret.note) left.push("note");
    if (l.adds.includes("code") && there.totp && !alike(there.totp, secret.totp)) left.push("code");
    const wider = fits && !alike(sites, e.sites) ? sites : null;
    if (wider === null && note === null && totp === null) return left;
    try {
      const { permissionLost } = await v.write({ id: e.id, rev: e.rev, accessRev: e.accessRev, sites: wider, note, totp });
      if (permissionLost) over.push({ row: l.row, why: permissionLost });
    } catch (x) {
      // The server claims a permission nobody gave at this Mac: with this change it would get the password in readable form. That is asked at the login itself.
      if (x.code === "STANDING") return ["standing"];
      throw x;
    }
    return left;
  }
  const arrived = (batch) => batch.every((l) => v.view().entries.some((e) => e.id === l.id));
  async function add(batch, scopes) {
    v.settled();
    const { userId, keyGen } = v.view();
    const entries = batch.map(({ id, sites: named, username, secret }) => {
      const sites = [...named].sort();
      return {
        id, rev: 0, keyGen, sites, username, hasPassword: !!secret.password, hasTotp: !!secret.totp, hasNote: !!secret.note, scopes,
        cipher: sealEntry(v.key(), secret, { userId, entryId: id, keyGen, rev: 1, sites, username }),
      };
    });
    try {
      const r = await v.ask("POST", "/gw/vault/import", { entries }, { open: true });
      if (!Array.isArray(r.entries) || r.entries.length !== entries.length) refuse("OFFLINE");
      for (const e of entries) v.took(r.entries.find((x) => x?.id === e.id), r.revision, { id: e.id, rev: 1, holds: (x) => x.cipher === e.cipher });
    } catch (e) {
      if (e.code !== "OFFLINE") throw e;
      await v.load(); // no answer: the ids are ours, so the list tells
      if (!arrived(batch)) throw e;
    }
  }
  const progress = (d) => ({ done: d.of - d.queue.length, of: d.of });
  const step = (d, n) => { d.queue.splice(0, n); v.emit("import", progress(d)); };

  const actions = {
    // ── A file ──
    async importFile() {
      const file = await v.openFile();
      if (!file) return { cancelled: true };
      let raw;
      try {
        if ((await fs.promises.stat(file)).size > MAX_BYTES) refuse("FILE_LARGE");
        raw = await fs.promises.readFile(file);
      } catch (e) { if (e instanceof Refusal) throw e; refuse("FILE_READ"); }
      const text = fileText(raw);
      raw.fill(0);
      if (!text) refuse("FILE_FORM");
      let all;
      try { all = parseCsv(text.text); } catch (e) { if (!(e instanceof BrokenTable)) throw e; refuse("FILE_BROKEN", { line: e.line }); }
      const header = all.length && hasHeader(all[0]) ? all[0] : null, rows = header ? all.slice(1) : all;
      if (!rows.length) refuse("FILE_EMPTY");
      const { columns, complete: whole } = columnsOf(header ?? []);
      const d = begin({ table: { header, rows, sure: text.sure }, columns });
      return whole ? { step: "ready" } : columnsStep(d);
    },
    /** The person's word on which column holds what: `{ url: 0, … }`, null = not in the file. */
    importColumns({ columns: given }) {
      const d = mine();
      if (!d.table) refuse("BODY");
      const wide = columnsStep(d).columns.length, fits = (at) => at === null || (Number.isInteger(at) && at >= 0 && at < wide);
      if (!given || typeof given !== "object" || !FIELDS.every((f) => fits(given[f]))) refuse("BODY");
      if (given.url === null || (given.password === null && given.totp === null)) refuse("EMPTY");
      Object.assign(d.columns, Object.fromEntries(FIELDS.map((f) => [f, given[f]])), { list: isList(d.table.header?.[given.url] ?? "") });
      return { step: "ready" };
    },
    importLetters() { const d = mine(); d.agreed = true; return { step: "ready" }; },
    /** What there is, and what would become of each row. Opens nothing by itself: LOCKED, and the page asks. */
    async importLook() { const d = mine(); if (d.queue) refuse("BODY"); return d.logins ? compare(d) : onwards(d); },

    // ── Another browser ──
    async importSources() { return reader ? fromReader(async () => ({ browsers: await reader.browsers(), fullDisk: await reader.fullDisk() })) : { browsers: [], fullDisk: null }; },
    importBrowser: ({ browser }) => fromReader(() => reader.open(browser)),
    importFolder: ({ browser }) => fromReader(() => reader.choose(browser)),
    importSettings() { v.openSettings(); return {}; },
    /** Names alone, without the key: `[{ id, site, username, list, changed }]`, and what cannot be taken. */
    async importNames({ browser, profile }) {
      const all = await fromReader(() => reader.logins({ browser, profile }));
      return { logins: all.filter((l) => !l.why).map(({ id, site, username, list, changed }) => ({ id, site, username, list, changed })), skipped: all.filter((l) => l.why).map(({ site, username, why }) => ({ site, username, why })) };
    },
    /** The values of the chosen ones, `chosen`: `[{ id, site, username }]` as they stood on the page. The vault is open before anybody is asked for the key of the browser, which goes on running:
     *  what it has deleted or changed since then is not what the person chose, and is named. */
    async importValues({ browser, profile, chosen }) {
      if (!Array.isArray(chosen) || !chosen.every((c) => typeof c?.site === "string" && typeof c.username === "string")) refuse("BODY");
      v.settled();
      v.key();
      const found = new Map((await fromReader(() => reader.passwords({ browser, profile, ids: chosen.map((c) => c.id) }))).map((l) => [l.id, l])), bad = [];
      const logins = chosen.flatMap(({ id, site, username }, i) => {
        const l = found.get(id);
        if (l?.site !== site || l.username !== username) { bad.push({ row: i + 1, name: site, username, why: "gone" }); return []; }
        const why = l.password === null ? "unreadable" : l.password.length > LIMITS.password ? "password" : l.note.length > LIMITS.note ? "note" : null;
        if (why) { bad.push({ row: i + 1, name: l.site, username: l.username, why }); return []; }
        return [{ row: i + 1, sites: [l.site], username: l.username, secret: { password: l.password, note: l.note, totp: null }, left: { sites: [], code: false, columns: [], note: l.noteLost } }];
      });
      begin({ logins, skipped: bad });
      return { step: "ready" };
    },

    // ── Both ──
    /** Takes the rows the person chose (`chosen`, by `i`) for these places. The same order once more goes on where it stopped. → `{ done, of, left, over }`: `left` names by row what a login did not get. */
    async importRows({ chosen = null, scopes = null }) {
      const d = mine();
      v.settled();
      v.key();
      if (!d.queue) {
        if (!d.rows || !scopesForm(scopes) || !Array.isArray(chosen) || !chosen.length || !chosen.every((i) => Number.isInteger(i) && d.rows[i])) refuse("BODY");
        const picked = [...new Set(chosen)].map((i) => d.rows[i]);
        if (picked.filter((l) => l.state !== "lacks").length > LIMITS.entries - v.view().entries.length) refuse("FULL");
        // The passwords that are not needed go now, the others row by row.
        Object.assign(d, { queue: [...picked.filter((l) => l.state === "lacks"), ...picked.filter((l) => l.state !== "lacks")], of: picked.length, scopes: scopes.map(({ kind, id }) => ({ kind, id })), logins: null, rows: null });
      } else if (d.queue[0]?.state !== "lacks") { // stopped at a batch: it may have arrived after all
        await v.load();
        const batch = d.queue.slice(0, BATCH);
        if (batch.length && arrived(batch)) step(d, batch.length);
      }
      running = true;
      try {
        while (d.queue[0]?.state === "lacks") {
          const l = d.queue[0], left = await complete(l, d.over);
          if (left === null) { d.queue.splice(0, 1); d.queue.push({ ...l, state: "new" }); continue; }
          if (left.length) d.left.push({ row: l.row, what: left });
          step(d, 1);
        }
        while (d.queue.length) { const batch = d.queue.slice(0, BATCH); await add(batch, d.scopes); step(d, batch.length); }
      } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        refuse(e.code, { ...e.more, ...progress(d) });
      } finally { running = false; overdue(); }
      const { left, over, of } = d;
      drop();
      return { done: of, of, left, over };
    },
    /** The page went on to something else. */
    importDrop() { drop(); return {}; },
  };
  return { actions, wake: overdue, drop: () => { drop(); reader?.stop(); } };
}
