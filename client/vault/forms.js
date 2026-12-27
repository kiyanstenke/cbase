// Logins for a form in the native browser of this app, where a person clicked the chip (../autofill/autofill.js). Part of vault.js, which hands over what it needs (`v`) and takes the
// actions into its own list. Which page it is about was measured by the main process and comes with the job, never from the window's page or from the server.
//
// One click is one confirmation: the vault is opened anew each time, and shut again. The value goes from here straight into the page (`job.put`) and never to the window.
import { candidatesAt } from "../autofill/rules.js";
import { offerView } from "./answers.js";
import { saveReceiver, totpCode } from "./crypto.js";
import { suggestPassword } from "./suggest.js";

/** `v`: what vault.js lends: `refuse`, `ask`, `load`, `settled`, `view()`, `lock`, `open(password, reason)`, `entryOf`, `secretOf`, `shownHost`, `refusedOf`, `say`, `now`, `aside`, `offerOf`, and `job()`: what the person clicked,
 *  `{ id, kind, origin, projectId, workspaceId, name, limits, put(values) }` or, for what they typed themselves, `{ id, kind, origin, projectId, workspaceId, offer: { username, password } }`; null: nothing. */
export function createForms(v) {
  const { refuse, say } = v;
  const placeOf = ({ projectId, workspaceId }) => [projectId ? { kind: "project", id: projectId } : workspaceId ? { kind: "workspace", id: workspaceId } : { kind: "all", id: "" }];
  /** The job on the screen: another click in between is another one. */
  const mine = (id) => { const job = v.job(); return job && job.id === id ? job : refuse("FORM_GONE"); };
  /** The website for a prompt of the system, which cuts at the end, where it matters who it is. */
  const siteFor = (origin) => { const { host } = new URL(origin); return host.length > 60 ? `…${host.slice(-60)}` : host; };
  const candidates = ({ origin, projectId, workspaceId, kind }) => candidatesAt(v.view().entries, { origin, projectId, workspaceId, code: kind === "code" });
  const actions = {
    /** What to choose from. `chosen`: the one the chip named. */
    async formAsk() {
      const job = v.job() ?? refuse("FORM_GONE");
      v.settled();
      const all = candidates(job), named = all.filter((e) => e.username === job.name);
      return { form: { id: job.id, kind: job.kind, name: job.name || null, site: v.shownHost(job.origin), chosen: named.length === 1 ? named[0].id : all.length === 1 ? all[0].id : null, candidates: all.map((e) => ({ id: e.id, username: e.username, ...v.refusedOf(e) })) } };
    },
    /** One login into the page the person clicked in. `username`: the name on the row they chose. */
    async formFill({ form, entryId, username, password = null }) {
      const { origin } = mine(form), site = siteFor(origin);
      v.lock("person");
      await v.open(password, username && username.length <= 60 ? say("fill in {name} at {site}", { site, name: username }) : say("fill in your login at {site}", { site }));
      let values;
      const job = mine(form);
      try {
        const e = v.entryOf(entryId), secret = v.secretOf(e);
        // Websites and user name are bound into the ciphertext: what is compared here is what was stored, not what the server says today.
        if (!e.sites.includes(origin)) { v.lock("trouble"); refuse("OTHER_SITE"); }
        if (e.username !== username || !candidates(job).includes(e)) refuse("ENTRY");
        // A field that is not there gets nothing: the first step of two asks for the name alone.
        values = job.kind === "username" ? { username: e.username } : job.kind === "code" ? {} : { username: e.username, password: secret.password };
        if (job.kind !== "username" && secret.totp) values.code = totpCode(secret.totp, v.now());
      } finally { v.lock("used"); }
      const { code, typed, ...more } = await job.put(values);
      if (code) refuse(code, { ...more, typed });
      return {};
    },
    /** A new password into the form for one. It is set aside in the vault first: whatever becomes of the page, nobody is left with a password that stands nowhere.
     *  It goes again only where the page certainly has nothing of it, and nobody is told to put it there by hand (REFUSED_THERE). `kept`: it is still in the vault. */
    async formSuggest({ form, password = null }) {
      const { origin } = mine(form);
      v.lock("person");
      await v.open(password, say("keep a new password for {site}", { site: siteFor(origin) }));
      let fresh, kept;
      const job = mine(form);
      try {
        if (job.kind !== "new" || !v.aside.supported()) refuse("FORM_GONE");
        fresh = suggestPassword(job.limits ?? {}) ?? refuse("FORM_GONE");
        kept = await v.aside.put({ kind: "new", origin, username: job.name || "", password: fresh });
        const { code, typed, ...more } = await job.put({ fresh }), stays = typed || code === "REFUSED_THERE";
        if (code && !stays) await v.aside.drop(kept.id);
        if (code) refuse(code, { ...more, typed, kept: stays });
      } finally { v.lock("used"); }
      return {};
    },
    /** What the person typed at a website and wants to keep. From here on it lies with the other typed values, for as long as those. */
    offerAsk() {
      const job = v.job() ?? refuse("FORM_GONE");
      v.settled();
      const { offer } = job;
      if (!offer) refuse("TYPED_GONE");
      job.offer = null;
      return { offer: v.offerOf({ requestId: job.id, kind: job.kind, origin: job.origin, projectId: job.projectId, workspaceId: job.workspaceId, ...offer }), scopes: placeOf(job) };
    },
    /** The same for what they typed in a streamed browser. The page of the server names the offer and nothing else: website, user name, kind and place come from the backend with the password, which is
     *  sealed for this process and handed out once (server/backend/electron/server/vault/save-offer.js). */
    async streamedAsk({ browserId, offerId }) {
      v.settled();
      const receiver = saveReceiver(), at = `/api/browsers/${encodeURIComponent(browserId)}/offers/${encodeURIComponent(offerId)}/take`;
      const answer = await v.ask("POST", at, { publicKey: receiver.publicKey }).catch((e) => (["OFFLINE", "SIGNED_OUT", "CANCELLED"].includes(e.code) ? Promise.reject(e) : refuse("TYPED_GONE")));
      const offer = offerView(answer) ?? refuse("SERVER"), password = receiver.open(offer.sealed, { offerId, origin: offer.origin, username: offer.username }) ?? refuse("SERVER");
      const { origin, username, kind, projectId, workspaceId } = offer;
      return { offer: v.offerOf({ requestId: offerId, kind, origin, projectId, workspaceId, username, password }), scopes: placeOf(offer) };
    },
  };
  return { actions };
}
