// What the window of the vault asks another browser for, in the order a person goes: is there one, may it be read, which profile, which names, and only then
// (`cookies`, `passwords`) the key and the values of what was chosen. Knows no Electron: the dialog, the helper and the window that reads Local Storage come
// from vault/window.js, so client/test/import-read.test.mjs drives it over profiles it makes itself.
//
// The key: asked for at the helper after the choice, each time anew and only when there is something to read with it; it is held for one pass over a fresh copy
// and overwritten. No value goes into a log, an error or a file; what is returned stays in the main process.
import fs from "node:fs/promises";
import path from "node:path";
import { browserAccess } from "./access.js";
import { BROWSERS, ImportFault, isBrowser } from "./browsers.js";
import { sweep, withDatabase } from "./database.js";
import { CAPS, cookiesOf, cookieWebsites, loginRows, passwordsOf, profilesOf } from "./profile.js";
import { localStorageOf } from "./storage.js";
import { markOf, refusedOrigin } from "./website.js";
import { isLoopback } from "../vault/entry.js";

const COOKIE_FILES = [["Cookies"], ["Network", "Cookies"]];
/** Signed in to the browser with an account, a person has a second list of passwords there. */
const LOGIN_FILES = ["Login Data", "Login Data For Account"];
/** A sign-in that Chrome can tie to the Mac it was made on: taken elsewhere it may end after a while. */
export const TIED = ["google.com"];

/** `home`: the person's folder. `work`: a folder of this app for copies. `server`: the address of the cbase server (URL). `readLevelDb`: storage.js. */
export function browserReader({ home, work, server, helper, chooseFolder, readLevelDb, lang = () => "en", now = Date.now }) {
  const access = browserAccess({ home, chooseFolder }), host = server.hostname;
  let stopped = 0;
  const known = (browser) => { if (!isBrowser(browser)) throw new ImportFault("BODY"); };
  const withProfiles = (r) => { const { state, ...rest } = r; return state === undefined ? rest : { ...rest, profiles: profilesOf(state) }; };
  /** The folder of a profile the browser itself names. */
  async function folder(browser, profile) {
    known(browser);
    const r = withProfiles(await access.look(browser));
    if (r.step !== "ready") throw new ImportFault(r.step === "absent" ? "NO_DATA" : "DENIED");
    if (!r.profiles.some((p) => p.id === profile)) throw new ImportFault("NO_DATA");
    return path.join(access.folderOf(browser), profile);
  }
  async function cookieFile(at) {
    const found = [];
    for (const f of COOKIE_FILES) { const file = path.join(at, ...f); try { found.push({ file, at: (await fs.stat(file)).mtimeMs }); } catch (e) { if (e.code !== "ENOENT") throw new ImportFault("DENIED"); } }
    return found.sort((a, b) => b.at - a.at)[0]?.file ?? path.join(at, ...COOKIE_FILES[0]);
  }
  /** Runs `use(key)` with the key of this browser and overwrites it. */
  async function withKey(browser, use) {
    const before = stopped, r = await helper.browserKey({ browser, lang: lang() }), key = Buffer.from(typeof r.key === "string" ? r.key : "", "base64url");
    try {
      if (stopped !== before) throw new ImportFault("CANCELLED");
      // "absent": the browser has made no key yet. Every other error of the helper means that nobody was confirmed, or that macOS kept the key shut.
      if (r.error) throw new ImportFault(r.error === "cancelled" ? "CANCELLED" : r.error === "absent" ? "NO_KEY" : "NOT_CONFIRMED");
      if (key.length !== 16) throw new ImportFault("UNREADABLE");
      return await use(key);
    } finally { key.fill(0); }
  }
  /** Every list of passwords of the profile: `use(db, n)` for each that is there. */
  async function eachLogins(at, use) {
    let some = false;
    for (const [n, f] of LOGIN_FILES.entries()) {
      try { await withDatabase(path.join(at, f), work, (db) => use(db, n)); some = true; } catch (e) { if (e.code !== "NO_DATA") throw e; }
    }
    if (!some) throw new ImportFault("NO_DATA");
  }
  return {
    /** The browsers of this Mac: `[{ id, name }]`. */
    async browsers() { const out = []; for (const [id, { name }] of Object.entries(BROWSERS)) if (await access.there(id)) out.push({ id, name }); return out; },
    /** access.js: `{ step }`, and with "ready" the `profiles`. */
    async open(browser) { known(browser); return withProfiles(await access.look(browser)); },
    async choose(browser) { known(browser); return withProfiles(await access.choose(browser)); },
    fullDisk: () => access.fullDisk(),

    /** The websites somebody may be signed in at: `[{ site, mark }]`, those to look at twice first. `mark`: website.js. */
    async websites({ browser, profile }) {
      const sites = await withDatabase(await cookieFile(await folder(browser, profile)), work, (db) => cookieWebsites(db, host));
      const all = sites.map((site) => ({ site, mark: markOf(site) }));
      return [...all.filter((x) => x.mark), ...all.filter((x) => !x.mark)];
    },
    /** The sign-ins of the chosen websites: `[{ site, cookies, storage, state, left, tied }]`. `state`: "read" · "partial" · "unreadable" · "empty" (nothing there any more, or it may not go). `left` says why something stays behind:
     *  `{ unreadable, expired, large, many }` in cookies, `storage`: "large" · "unreadable" · "many" · null. `tied`: see TIED. */
    async cookies({ browser, profile, sites }) {
      if (!Array.isArray(sites) || !sites.length || sites.length > CAPS.websites || !sites.every((s) => typeof s === "string")) throw new ImportFault("BODY");
      const at = await folder(browser, profile), chosen = [...new Set(sites)], file = await cookieFile(at), offered = [];
      // Asked for is only what is offered, whoever names it; without anything to read there is no question about the key.
      await withDatabase(file, work, (db) => { const there = new Set(cookieWebsites(db, host)); offered.push(...chosen.filter((s) => there.has(s))); });
      const found = offered.length ? await withKey(browser, (key) => withDatabase(file, work, (db) => cookiesOf(db, key, offered, host, now()))) : new Map(), out = [];
      for (const site of chosen) {
        const r = found.get(site);
        if (!r) { out.push({ site, cookies: [], storage: [], state: "empty", left: { unreadable: 0, expired: 0, large: 0, many: 0, storage: null }, tied: false }); continue; }
        // A website of this machine is known by its ports alone, which its cookies name. An origin that is none (nobody checks what stands in a database) is left behind by itself.
        const named = [...new Set([...(isLoopback(site) ? [] : [`https://${site}`, `https://www.${site}`]), ...r.origins])], real = named.filter((o) => URL.canParse(o));
        const all = real.filter((o) => refusedOrigin(o, server) === null), origins = all.slice(0, CAPS.origins);
        let read, why = all.length > origins.length ? "many" : real.length < named.length ? "unreadable" : null;
        try { read = await localStorageOf({ profile: at, work, origins, readLevelDb }); } catch (e) { if (e.code === "DENIED") throw e; read = []; why = "unreadable"; }
        why = read.find((x) => x.why)?.why ?? why;
        let storage = read.filter((x) => x.items);
        const size = () => Buffer.byteLength(JSON.stringify({ cookies: r.cookies, storage })), words = storage.reduce((n, x) => n + x.items.reduce((m, [k, v]) => m + Buffer.byteLength(k) + Buffer.byteLength(v), 0), 0);
        if (words > CAPS.storage || size() > CAPS.bytes) { storage = []; why = "large"; }
        const { unreadable, large, many } = r.left, some = r.cookies.length > 0 || storage.length > 0;
        out.push({ site, cookies: r.cookies, storage, state: !some ? (unreadable ? "unreadable" : "empty") : unreadable || large || many || why ? "partial" : "read", left: { ...r.left, storage: why }, tied: TIED.includes(site) });
      }
      return out;
    },

    /** The logins with a password, names alone: `[{ id, site, username, changed, list, why }]`, `why` one cannot be taken (profile.js). `list`: "mac", or "account" = the second one, see LOGIN_FILES. */
    async logins({ browser, profile }) {
      const out = [];
      await eachLogins(await folder(browser, profile), (db, n) => { out.push(...loginRows(db, server).map((r) => ({ ...r, id: `${n}.${r.id}`, list: n ? "account" : "mac" }))); });
      return out;
    },
    /** The chosen ones with their values: `[{ id, site, username, password, note, noteLost }]`; `password` null = not readable. */
    async passwords({ browser, profile, ids }) {
      if (!Array.isArray(ids) || !ids.length || !ids.every((x) => /^[01]\.\d{1,15}$/.test(x))) throw new ImportFault("BODY");
      const at = await folder(browser, profile), chosen = (db, n) => loginRows(db, server).filter((r) => !r.why && ids.includes(`${n}.${r.id}`)), out = [];
      let some = 0;
      await eachLogins(at, (db, n) => { some += chosen(db, n).length; });
      if (some) await withKey(browser, (key) => eachLogins(at, (db, n) => {
        const rows = chosen(db, n), values = passwordsOf(db, key, rows.map((r) => r.id));
        out.push(...rows.map(({ id, site, username }) => ({ id: `${n}.${id}`, site, username, ...values.get(id) })));
      }));
      return out;
    },
    /** Copies a crash has left behind. */
    sweep: () => sweep(work),
    /** The window is gone, or the person said no: an answer that still comes opens nothing. */
    stop() { stopped++; },
  };
}
