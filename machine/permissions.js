// What may work on this machine, decided here. The server names WISHES (its grants); one of them applies only once this machine has noted
// it: after a person said so at the machine, or after the signature of a phone this machine knows (approval.js holds the verdict).
// Taking away needs nobody: what the server no longer names, it no longer allows.
//
// AN ID COUNTS ONCE. A grant that was noted and went away again, by whomever, is dead; the same permission later is a new id and needs a
// new yes. So an old signature is worth nothing, and nor is a server that names an old grant again.
//
// HOW FAR IT REACHES. The project and workspace of a start come from the server: this check finds mistakes, not a server that was taken
// over. What holds against that one: with nothing allowed here, nothing starts and no file moves, and nobody but the person can change it.
import crypto from "node:crypto";
import { approverFits, judge } from "./approval.js";

export const PHONES = 5;
/** What the server may name at most, far beyond what it does: a longer list is no answer and changes nothing, like a missing one. */
const LISTS = { grants: 1_000, approvers: 100, approvals: 200 };
/** An id or a reference as it is kept here and sent back in `hello`. */
const isId = (x) => typeof x === "string" && /^[^\u0000-\u001f\u007f]{1,200}$/.test(x);
export const CODE_MS = 5 * 60_000;

/** Text of the server for a person: one line, without anything that moves a cursor or turns the writing round. */
export const plain = (s, max = 80) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").trim().slice(0, max);

/** What the code on the machine's screen says; the phone reads it (values in approval-vectors.json). */
export const phoneCode = (machine, secret) => `cbase-approver:1:${machine}:${Buffer.from(secret).toString("base64url")}`;

// Signing in works before anything is allowed: these terminals, exactly like this. The service starts them in the chats' own folder, whatever
// folder the server names (service.js).
const SIGN_IN = [["claude", "auth", "login"], ["codex", "login"], ["codex", "login", "--device-auth"]].map((x) => JSON.stringify(x));
export const isSignIn = (frame) => frame.purpose === "terminal" && Boolean(frame.pty) && Object.keys(frame.env).length === 0 && SIGN_IN.includes(JSON.stringify([frame.program, ...frame.args]));

export class Permissions {
  #state; #log; #notify; #now; #code = null; #told = new Set(); #judged = new Set();
  /** `notify(title, text)`: the platform's. */
  constructor({ state, log, notify, now = Date.now }) { this.#state = state; this.#log = log; this.#notify = notify; this.#now = now; }

  get grants() { return this.#state.get().grants; }
  get confirmed() { return this.grants.map((g) => g.grant); }
  /** Wishes nobody has answered yet. */
  get open() { const { wishes, used } = this.#state.get(); return wishes.filter((w) => !used.includes(w.grant)); }
  /** Wishes whose permission went away again on this machine: the server can take them off its list. */
  get takenBack() { const { wishes, used } = this.#state.get(); return wishes.filter((w) => used.includes(w.grant) && !this.confirmed.includes(w.grant)).map((w) => w.grant); }
  /** Approvals nothing more comes of: the server need not send them again. */
  get judged() { return [...this.#judged]; }
  /** null, or why not. */
  refuses({ projectId, workspaceId }) {
    const covers = (g) => (g.kind === "workspace" ? g.ref === workspaceId : g.ref === projectId);
    return this.grants.some(covers) ? null : "nobody has allowed this project on this machine";
  }

  // ── What the server says ───────────────────────────────────────────────────────────────────────────────────────────────
  /** Takes the lists of a session answer. → { changed: the server should hear of it, lifted: the stop is over }. A missing list says nothing. */
  take(said) {
    const list = (n) => (Array.isArray(said[n]) && said[n].length <= LISTS[n] ? said[n] : undefined);
    const answer = { grants: list("grants"), approvers: list("approvers"), approvals: list("approvals") };
    const before = JSON.stringify([this.confirmed, this.phones.map((p) => p.id)]);
    if (answer.grants) this.#wishes(answer.grants);
    if (answer.approvers) this.#phonesOf(answer.approvers);
    let lifted = false;
    if (answer.approvals) for (const id of this.#judged) if (!answer.approvals.some((a) => a?.id === id)) this.#judged.delete(id);
    if (answer.approvals) for (const a of answer.approvals) lifted = this.#approval(a, Boolean(answer.grants)) || lifted;
    return { changed: before !== JSON.stringify([this.confirmed, this.phones.map((p) => p.id)]), lifted };
  }
  #wishes(list) {
    const wishes = list.filter((g) => g && isId(g.grant) && isId(g.ref) && ["workspace", "project"].includes(g.kind))
      .map((g) => ({ grant: g.grant, kind: g.kind, ref: g.ref, name: plain(g.name) }));
    const { grants } = this.#state.get();
    const stands = (g) => wishes.some((w) => w.grant === g.grant && w.kind === g.kind && w.ref === g.ref);
    const gone = grants.filter((g) => !stands(g));
    try {
      if (gone.length || JSON.stringify(wishes) !== JSON.stringify(this.#state.get().wishes)) this.#state.restrict({ wishes, grants: grants.filter(stands) });
    } finally { for (const g of gone) this.#log.add({ event: "taken-back", kind: g.kind, name: g.name, by: "cbase" }); }
  }
  #approval(a, withWishes) {
    const { id, phones, wishes, used, stopId } = this.#state.get();
    if (!a || typeof a !== "object") return false;
    const verdict = judge(a, { machine: id, now: this.#now(), approvers: phones, wishes: withWishes ? wishes : [], used, stopId });
    const phone = phones.find((p) => p.id === a.approver)?.name || "";
    for (const grant of verdict.grants) this.#note(grant, "phone", phone);
    if (verdict.start) this.lift("phone", phone);
    const over = [null, "signature", "body", "machine", "stop", ...(withWishes ? ["grant"] : [])].includes(verdict.refused);
    if (over && isId(a.id)) this.#judged.add(a.id);
    // The server hands an approval over again and again until it is old. Only a reason that says something is noted, and once.
    if (["signature", "body", "machine"].includes(verdict.refused)) {
      const print = crypto.createHash("sha256").update(`${a.approver}\n${a.body}\n${a.signature}`).digest("hex");
      if (this.#told.size > 1_000) this.#told.clear(); // the log keeps the count of an hour by itself
      if (!this.#told.has(print)) { this.#told.add(print); this.#log.add({ event: "refused", what: "approval", reason: verdict.refused, phone }); }
    }
    return verdict.start;
  }

  // ── What applies ───────────────────────────────────────────────────────────────────────────────────────────────────────
  #note(grant, way, phone = "") {
    const { wishes, grants, used } = this.#state.get();
    const wish = wishes.find((w) => w.grant === grant);
    this.#state.set({ grants: [...grants, { ...wish, at: this.#now(), way, phone }], used: [...used, grant] });
    this.#log.add({ event: "allowed", kind: wish.kind, name: wish.name, ref: wish.ref, way, phone: phone || undefined });
    const what = wish.kind === "workspace" ? `Everything in ${wish.name}` : `Project ${wish.name}`;
    this.#notify("cbase", `${what} may now run on this machine, ${way === "phone" ? `approved on ${phone}` : "approved here"}.`);
  }
  /** A person at this machine said yes. → how many were noted */
  allowHere(ids) {
    const some = this.open.filter((w) => ids.includes(w.grant));
    for (const w of some) this.#note(w.grant, "here");
    return some.length;
  }
  /** A person at this machine takes one back. */
  takeBack(grant) {
    const g = this.grants.find((x) => x.grant === grant);
    if (!g) return false;
    try { this.#state.restrict({ grants: this.grants.filter((x) => x !== g) }); } finally { this.#log.add({ event: "taken-back", kind: g.kind, name: g.name, by: "here" }); }
    return true;
  }

  // ── The stop ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  get stopId() { return this.#state.get().stopId; }
  /** `by`: "here" | "cbase". Every stop has an id of its own, so an approval to start again fits only this one. */
  stopped(by) {
    if (this.stopId) return;
    const change = { stopId: crypto.randomUUID(), stoppedBy: by, starting: false };
    try { this.#state.restrict(change); } finally { this.#log.add({ event: "stopped", by }); }
  }
  lift(way, phone = "") {
    if (!this.stopId) return;
    this.#state.set({ stopId: null, stoppedBy: null, starting: this.stopId });
    this.#log.add({ event: "lifted", way, phone: phone || undefined });
    this.#notify("cbase", `Agents may run on this machine again, ${way === "phone" ? `approved on ${phone}` : "approved here"}.`);
  }

  // ── Phones ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  get phones() { return this.#state.get().phones; }
  /** A code for one phone, valid once and for five minutes; a new one ends the one before. */
  openCode() {
    if (this.phones.length >= PHONES) throw new Error(`this machine knows ${PHONES} phones already; remove one in cbase first`);
    this.#code = { secret: crypto.randomBytes(32), until: this.#now() + CODE_MS, phone: null };
    return { text: phoneCode(this.#state.get().id, this.#code.secret), until: this.#code.until };
  }
  /** Is somebody holding a phone in front of a code right now? */
  get codeOpen() { return Boolean(this.#code) && this.#now() < this.#code.until; }
  closeCode() { this.#code = null; }
  #phonesOf(list) {
    const { id, phones } = this.#state.get();
    const left = phones.filter((p) => list.some((a) => a?.id === p.id && a.publicKey === p.publicKey));
    if (left.length !== phones.length) {
      try { this.#state.restrict({ phones: left }); } finally { for (const p of phones) if (!left.includes(p)) this.#log.add({ event: "phone-removed", name: p.name }); }
    }
    for (const a of list) {
      if (!this.codeOpen || !a || !isId(a.id) || !isId(a.publicKey) || typeof a.name !== "string") continue;
      if (this.phones.some((p) => p.id === a.id) || !approverFits(this.#code.secret, { machine: id, publicKey: a.publicKey, name: a.name, mac: a.mac })) continue;
      const phone = { id: a.id, name: plain(a.name, 40), publicKey: a.publicKey, at: this.#now() };
      this.#state.set({ phones: [...this.phones, phone] });
      this.#code = null;
      this.#log.add({ event: "phone", name: phone.name });
      this.#notify("cbase", `${phone.name} may now approve for this machine.`);
    }
  }
}
