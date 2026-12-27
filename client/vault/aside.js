// The passwords that stand beside the logins (server/gateway/vault-contract.js `aside`): "new", suggested for a website that has not taken it yet, and "former", replaced by another one and kept
// for thirty days. Sealed with the key of the vault like a login. Part of vault.js, which hands over what it needs (`v`).
//
// An older server knows none of it: then `supported()` is false, nothing is suggested and a replaced password is gone, as before.
import crypto from "node:crypto";
import { openAside, sealAside } from "./crypto.js";

/** `v`: what vault.js lends: `refuse`, `ask`, `key`, `load`, `settled`, `view()`, `shown`, `toClipboard`, `changing`, `offerOf(values)`. */
export function createAside(v) {
  const { refuse, ask, key, load, settled } = v;
  const bound = (a, keyGen = a.keyGen) => ({ userId: v.view().userId, id: a.id, keyGen, kind: a.kind, origin: a.origin, entryId: a.entryId });
  const supported = () => v.view()?.aside !== null;
  const one = (id) => (v.view().aside ?? []).find((a) => a.id === id) ?? refuse("NOT_FOUND");
  const passwordOf = (a) => openAside(key(), a.cipher, bound(a)) ?? refuse("UNREADABLE");

  /** Puts a password aside, before anything else happens with it. `kept`: what this was called before with, for another attempt after an answer that was lost: the same body under the same
   *  id changes nothing. → what to call it with again. */
  async function put({ kind, entryId = null, origin, username, password }, kept = null) {
    const { keyGen } = v.view(), same = kept && kept.body.keyGen === keyGen && kept.password === password && kept.body.entryId === entryId, id = same ? kept.id : crypto.randomUUID();
    const body = same ? kept.body : { kind, entryId, origin, username, keyGen, cipher: sealAside(key(), password, { userId: v.view().userId, id, keyGen, kind, origin, entryId }) };
    try { await ask("PUT", `/gw/vault/aside/${id}`, body, { open: true }); } catch (e) {
      if (e.code === "FULL") refuse("ASIDE_FULL");
      if (e.code !== "OFFLINE") throw e;
      await load(); // carried out, if it stands there
      if (!v.view().aside?.some((a) => a.id === id && a.cipher === body.cipher)) throw e;
    }
    return { id, body, password };
  }
  /** Takes some away again. Nothing depends on it: one that stays is told among the others. */
  async function drop(...ids) { for (const id of ids) try { await ask("DELETE", `/gw/vault/aside/${id}`, {}, { open: true }); } catch (e) { if (!e.code) throw e; } }

  return {
    supported, put, drop,
    /** The suggested ones that are this password at this website: with the login they are no longer open. */
    used: (origin, password) => (v.view().aside ?? []).filter((a) => a.kind === "new" && a.origin === origin && openAside(key(), a.cipher, bound(a)) === password).map((a) => a.id),
    /** All of them under another key, for "rotate", which takes all or none. What nobody can open is left behind first, so that it cannot stand in the way for ever. `undefined`: this server has none. */
    async resealed() {
      if (!supported()) return () => undefined;
      const lost = v.view().aside.filter((a) => openAside(key(), a.cipher, bound(a)) === null).map((a) => a.id);
      if (lost.length) { await drop(...lost); await load(); settled(); }
      return (next, keyGen) => v.view().aside.map((a) => ({ id: a.id, cipher: sealAside(next, passwordOf(a), bound(a, keyGen)) }));
    },
    shown: () => v.view().aside?.map(({ id, kind, entryId, origin, username, createdAt, until }) => ({ id, kind, entryId, origin, username, createdAt, until })) ?? null,
    actions: {
      asideReveal({ id }) { settled(); return { password: passwordOf(one(id)) }; },
      asideCopy({ id }) { settled(); return v.toClipboard(passwordOf(one(id))); },
      async asideDrop({ id }) {
        settled();
        try { await v.changing(() => ask("DELETE", `/gw/vault/aside/${one(id).id}`, {}, { open: true })); } catch (e) { if (!["NOT_FOUND", "OFFLINE"].includes(e.code)) throw e; }
        await load();
        if (v.view().aside?.some((a) => a.id === id)) refuse("OFFLINE");
        return v.shown();
      },
      /** "Use": it becomes a login, or the password of the one there is, after the same question as any other offer. */
      asideUse({ id }) { settled(); const a = one(id); return { offer: v.offerOf({ requestId: a.id, origin: a.origin, username: a.username, password: passwordOf(a), kind: "aside", workspaceId: null, projectId: null }) }; },
    },
  };
}
