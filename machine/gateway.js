// What the machine asks the gateway over HTTPS: pairing, `session`, start again, the package. Every question that counts is signed with the
// key of the machine; nothing lasting lies on the disk that somebody could take along.
//
//   POST /gw/machine/pairings   { name, platform } → { pairing, secret, code, expiresAt }
//   POST /gw/machine/pair       { pairing, secret, name, platform, version, publicKey } → 200 { id, user } | 202 { state:"open", user? }
//                               without `publicKey` it only looks who has approved; nothing is connected before the person here agreed
//   POST /gw/machine/session    { id, at, nonce, signature, version, live, log:{ count, head }|null, confirmed, takenBack, approvers, judged, stopId }
//                               → protocol.js sessionMeans
//   POST /gw/machine/start      { id, at, nonce, signature, stopId } → { ok:true } | 409 STOP_OTHER: `stopId` is the stop that was lifted here, and another
//                               one holds there by now
//   POST /gw/machine/disconnect { id, at, nonce, signature } → { ok:true }
//   GET  /gw/machine/package/<sha256>
//
// ONLY ENCRYPTED, except to this very machine, and no redirect is followed. An answer is JSON of a limited size or none (null).
import crypto from "node:crypto";
import fs from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { requestText } from "./approval.js";

const LARGEST = 4 * 1024 * 1024;

/** The address of a server as the person gave it → its origin; throws for anything not encrypted. */
export function serverOrigin(text) {
  const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error(`refused, not encrypted: ${url.origin}`);
  return url.origin;
}

export class Gateway {
  /** `fetch`: that of the desktop app, which knows the proxy and the certificates of the system */
  constructor({ server, key, timeoutMs = 30_000, fetch = globalThis.fetch }) { Object.assign(this, { origin: serverOrigin(server), key, timeoutMs, fetch }); }

  get channel() { return `${this.origin.replace(/^http/, "ws")}/gw/machine/channel`; }

  /** → { status, body }; body null: no JSON. Throws without a network. */
  async post(name, body) {
    const res = await this.fetch(`${this.origin}/gw/machine/${name}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(this.timeoutMs),
    });
    let text = "";
    for await (const part of Readable.fromWeb(res.body ?? new ReadableStream({ start: (c) => c.close() })).setEncoding("utf8")) {
      text += part;
      if (text.length > LARGEST) return { status: res.status, body: null };
    }
    try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: null }; }
  }
  async #signed(purpose, id, more = {}) {
    const [at, nonce] = [Date.now(), crypto.randomUUID()];
    const signature = await this.key.sign(Buffer.from(requestText(purpose, { id, at, nonce }), "utf8"));
    return this.post(purpose, { id, at, nonce, signature, ...more });
  }
  /** The answer that has a meaning, or null: only a 200 with JSON counts. */
  async session(id, more) { const { status, body } = await this.#signed("session", id, more); return status === 200 ? body : null; }
  /** The stop `stopId` is over. → "ok" | "other": somebody has stopped it anew since | null: no answer that counts, ask again */
  async start(id, stopId) {
    const { status, body } = await this.#signed("start", id, { stopId });
    if (status === 200 && body?.ok === true) return "ok";
    return status === 409 && body?.code === "STOP_OTHER" ? "other" : null;
  }

  /** This machine leaves by itself; the same again for one that is gone already. */
  async disconnect(id) { return (await this.#signed("disconnect", id)).status === 200; }

  /** The package into `file`, checked against its checksum while it comes; throws and leaves nothing otherwise. `came(bytes)`: so much of it so far. */
  async download({ sha256, token = null, file, most, came = () => {}, signal = null }) {
    const ends = [AbortSignal.timeout(60 * 60_000), ...(signal ? [signal] : [])];
    const res = await this.fetch(`${this.origin}/gw/machine/package/${sha256}`, { headers: token ? { authorization: `Bearer ${token}` } : {}, redirect: "error", signal: AbortSignal.any(ends) });
    if (res.status !== 200) throw new Error(`no package: ${res.status}`);
    const hash = crypto.createHash("sha256");
    let size = 0;
    const check = new Transform({ transform(part, _e, done) { size += part.length; hash.update(part); came(size); done(size > most ? new Error("the package is too large") : null, part); } });
    try {
      await pipeline(Readable.fromWeb(res.body), check, fs.createWriteStream(file, { mode: 0o600 }));
      if (hash.digest("hex") !== sha256) throw new Error("the package is not the announced one");
    } catch (e) { fs.rmSync(file, { force: true }); throw e; }
  }
}
