// Browsers of the agents, played for the tests of what is kept of the sign-ins (login-start.test.js, logins-import.test.js, logins-import-lines.test.js).
import fs from "node:fs";
import path from "node:path";
import * as stock from "../electron/server/logins/stock.js";

export const cookie = (name, value = "one", over = {}) => ({ name, value: `placeholder-${value}`, domain: ".example.com", path: "/", expires: Math.floor(Date.now() / 1000) + 86_400, size: 9, httpOnly: false, secure: true, session: false, priority: "Medium", sourceScheme: "Secure", sourcePort: 443, ...over });
/** A browser that keeps cookies and nothing else. `broken`: what it does instead of saying which. */
export class Browser {
  jar = new Map();
  broken = null;
  cleared = [];
  wrote = []; // the origins a page of ours has written Local Storage at
  put(...cookies) { for (const c of cookies) this.jar.set(stock.cookieKey(c), c); }
  drop(c) { this.jar.delete(stock.cookieKey(c)); }
  has() { return [...this.jar.values()].map((c) => `${c.name}=${c.value.slice(12)}`).sort(); }
  onEvent() {}
  async send(method, { cookies, origin, url } = {}) {
    if (method === "Storage.clearCookies") this.jar.clear();
    else if (method === "Storage.setCookies") for (const { url, ...c } of cookies) { const whole = { ...c, domain: c.domain ?? new URL(url).hostname, size: 9, session: false }; if (c.expires < Date.now() / 1000) this.drop(whole); else this.put(whole); }
    else if (method === "Storage.getCookies") return this.broken ? this.broken() : { cookies: [...this.jar.values()] };
    else if (method === "Target.getTargets") return { targetInfos: [{ type: "page", targetId: "t" }] };
    else if (method === "Target.attachToTarget") return { sessionId: "s" };
    else if (method.startsWith("Storage.clearDataFor")) this.cleared.push(origin);
    else if (method === "Target.createTarget") return { targetId: "ours" };
    else if (method === "Page.navigate") this.wrote.push(new URL(url).origin);
    else if (method === "Runtime.evaluate") return { result: { value: true } };
    else if (!["Target.detachFromTarget", "Target.closeTarget", "Network.enable", "Network.setBypassServiceWorker", "Fetch.enable"].includes(method)) throw new Error(`not expected here: ${method}`);
    return {};
  }
}

export const localStorageFile = (profile) => path.join(profile, "Default", "Local Storage", "leveldb", "000003.log");
/** These keys in the log of a LevelDB, as Chromium writes them: one batch in one record (logins/leveldb-keys.js; against the real one: login-lines.test.js). */
export function levelDbLog(keys) {
  const number = (n) => (n < 128 ? [n] : [(n & 127) | 128, ...number(Math.floor(n / 128))]), body = Buffer.concat([Buffer.alloc(12), ...keys.map((k) => Buffer.concat([Buffer.from([1, ...number(Buffer.byteLength(k))]), Buffer.from(k), Buffer.from([1, 1])]))]);
  const out = [], ROOM = 32_768 - 7;
  for (let at = 0; at < body.length || !at; at += ROOM) {
    const piece = body.subarray(at, at + ROOM), head = Buffer.alloc(7), first = at === 0, last = at + ROOM >= body.length;
    head.writeUInt16LE(piece.length, 4);
    head[6] = first ? (last ? 1 : 2) : last ? 4 : 3;
    out.push(head, piece);
  }
  return Buffer.concat(out);
}
/** One whose Local Storage lies in its profile, as in the real one: `ls` = origin → { key: value }, read at its start and written by `save`. Beside the values, which no server reads, the file that says for which addresses there are any. */
export class FiledBrowser extends Browser {
  constructor(profile) {
    super();
    this.profile = profile;
    try { this.ls = JSON.parse(fs.readFileSync(localStorageFile(profile), "utf8")); } catch { this.ls = {}; }
  }
  /** Asked before every step; a promise holds it up. */
  gate = null;
  async send(method, params = {}) {
    await this.gate?.(method, params);
    if (method.startsWith("Storage.clearDataFor")) delete this.ls[params.origin ?? params.storageKey];
    if (method === "Page.navigate") this.at = new URL(params.url).origin;
    if (method === "Runtime.evaluate") this.ls[this.at] = { ...this.ls[this.at], ...Object.fromEntries(JSON.parse(/of (\[.*\])\) localStorage/.exec(params.expression)[1])) };
    return super.send(method, params);
  }
  save() {
    const file = localStorageFile(this.profile);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(this.ls));
    fs.writeFileSync(path.join(path.dirname(file), "000004.log"), levelDbLog(["VERSION", ...Object.keys(this.ls).flatMap((origin) => [`META:${origin}`, `_${origin}\0token`])]));
  }
}
