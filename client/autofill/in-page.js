// What runs inside a page of the native browser: in a world of its own, which the scripts of the page can neither see nor change. What a sign-in form is, is said by
// the backend's detector (server/backend/electron/server/vault/field-detector.js, one source for both, packed beside this file); here stands what is
// different when a person sits in front of the page: which field they are in, what they send, and that nothing is ever sent for them.
//
// Main frame only: Electron runs such code in no other one. A form in a frame gets no chip.
//
// Nothing here throws outwards and nothing logs: the text of an error could quote a value, and the console belongs to the page.
import fs from "node:fs";

const beside = new URL("./field-detector.js", import.meta.url);
const DETECTOR = fs.readFileSync(fs.existsSync(beside) ? beside : new URL("../../server/backend/electron/server/vault/field-detector.js", import.meta.url), "utf8").replace(/^export /gm, "");

/** The world of these scripts. Any number but 0 (the page) and 999 (a preload). */
export const WORLD = 1717;
/** The code for one question. */
export const question = (job, data = {}) => `(() => { try { ${DETECTOR}\nreturn (${inTab})(${JSON.stringify(job)}, ${JSON.stringify(data)}, { inPage, chooseForm, chooseNew, sentWith }); } catch { return null; } })()`;

/**
 * `job`:
 *   "look"   → null, or the form the cursor stands in: { token, origin, href, kind, field, empty, name, rect, sends, min, max }. `kind`: "login" | "username" | "code"
 *            (chooseForm) | "new" (chooseNew, the cursor in a field for the new password); `field`: which one the cursor is in; `name`: the user name that stands there; `sends`: where button and
 *            form send it. `token` names this look at this document.
 *   "fill"   data { token, origin, href, sends, values } → "ok", "moved" (not that document, not that form or not in sight any more), "partly" (the same, after a first value was in),
 *            { refused: true, typed } (the page has thrown a value away; `typed`: one before it is in), { tooLong }. A new password goes into its field and the one that asks for it again, never into the one for the password there is.
 *   "sent"   data { at } (where the button of the mouse went down) or { at: null } (Enter): what this is about to send → null, or { origin, kind: "login" | "username" | "new", username, password }.
 *   "still"  data { kind } → whether such a form still stands there. Whatever is unclear is a yes: a form that is only switched off, and one out of sight whose password still stands in the document, too. null: the
 *            document is not complete.
 */
function inTab(job, data, { inPage, chooseForm, chooseNew, sentWith }) {
  const kept = (globalThis.cbaseAutofill ??= { token: null, secret: new WeakSet() }); // of this world and this document alone
  const TYPES = /^(|text|email|tel|number|url|password|checkbox|radio|submit|image|button)$/, TEXT = /^(text|email|tel|number|url|password)$/;
  const wanted = (e) => (e.localName === "input" ? TYPES.test(e.type) : e.localName === "button" || e.localName === "iframe" || e.getAttribute("role") === "button");
  /** The elements worth a question, fields first when there are too many. Open shadow roots are looked into, closed ones cannot be. */
  const elements = () => {
    const roots = [document];
    for (const root of roots) for (const e of root.querySelectorAll("*")) if (e.shadowRoot && roots.length < 200) roots.push(e.shadowRoot);
    const all = roots.flatMap((root) => [...root.querySelectorAll("input,button,iframe,[role=button]")]).filter(wanted);
    for (const e of all) if (e.type === "password") kept.secret.add(e);
    return [...all.filter((e) => e.localName === "input"), ...all.filter((e) => e.localName !== "input")].slice(0, 400);
  };
  const focused = () => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return e; };
  /** The same way out as before. The method may have become "post": the first value that went in saw to it (`inPage` "put"). */
  const leadsAlike = (a, b) => a.every((s, i) => s?.action === b[i]?.action && s?.method !== "get");
  /** The form as it stands now, with its elements. */
  const measure = () => {
    const all = elements(), facts = inPage("read", { hit: false }, ...all), form = chooseForm(facts), fresh = form.kind ? null : chooseNew(facts), chosen = form.kind ? form : fresh && { ...fresh, kind: "new" };
    if (!chosen) return null;
    const at = (i) => (i === null || i === undefined ? null : all[i]);
    return { origin: facts.origin, href: facts.href, kind: chosen.kind, min: chosen.min ?? null, max: chosen.max ?? null,
      fields: fresh ? { username: at(fresh.username), fresh: at(fresh.fresh), repeat: at(fresh.repeat) } : { username: at(form.username), password: at(form.password), code: form.code.map(at) },
      sends: [sentWith(facts, chosen), chosen.form === null ? null : { method: facts.forms[chosen.form].method, action: facts.forms[chosen.form].action }].map((s) => s && { method: s.method, action: s.action }) };
  };

  /** What a press is about to send. `el`: the element under the mouse (`mouse`) or the field Enter is pressed in. */
  const sending = (el, mouse) => {
    if (mouse) el = el?.closest("button, input[type=submit], input[type=image], input[type=button], [role=button]");
    if (!el || (!mouse && !(el.localName === "input" && TEXT.test(el.type)))) return null;
    const all = elements(), i = all.indexOf(el);
    if (i < 0) return null;
    const facts = inPage("read", { hit: false }, ...all), { form } = facts.fields[i];
    facts.fields.forEach((f, n) => { if (f.kind === "input" && kept.secret.has(all[n])) f.type = "password"; }); // shown in clear just now
    const login = chooseForm(facts), fits = login.kind && login.kind !== "code" && login.form === form, fresh = fits ? null : chooseNew(facts, { form });
    const chosen = fits ? login : fresh && { ...fresh, kind: "new", password: fresh.fresh };
    if (!chosen || (mouse && i !== chosen.button)) return null;
    const value = (n) => (n === null ? "" : String(all[n].value));
    const username = value(chosen.username).trim(), password = value(chosen.password);
    if (chosen.kind === "username" ? !username : !password || (fresh && chosen.repeat !== null && value(chosen.repeat) !== password)) return null;
    kept.went = chosen.kind === "username" ? null : all[chosen.password];
    return { origin: facts.origin, kind: chosen.kind, username, password };
  };
  // The question of the main process may arrive after the page's own handlers, and a form a script sends is gone by then. So this world keeps what a press found, for that question alone.
  if (!kept.listens && (job === "look" || job === "sent")) {
    kept.listens = true;
    const press = (type, find) => window.addEventListener(type, (e) => { try { if (e.isTrusted) { const now = find(e); if (now) kept.sent = { now, at: performance.now() }; } } catch { /* no word about it */ } }, { capture: true, passive: true });
    press("keydown", (e) => (e.key === "Enter" && !e.repeat && !e.isComposing ? sending(e.composedPath()[0], false) : null));
    press("pointerdown", (e) => (e.button === 0 ? sending(e.composedPath().find((n) => n instanceof Element), true) : null));
  }

  if (job === "look") {
    const now = measure(), here = focused();
    const field = now && Object.keys(now.fields).find((k) => here && [now.fields[k]].flat().includes(here));
    kept.token = null;
    if (!field || (now.kind === "new" && field === "username")) return null;
    const box = here.getBoundingClientRect();
    Object.assign(kept, { token: crypto.randomUUID(), fields: now.fields });
    return { token: kept.token, origin: now.origin, href: now.href, kind: now.kind, field, empty: here.value === "", name: now.fields.username?.value ?? "", rect: { x: box.x, y: box.y, w: box.width, h: box.height },
      sends: now.sends, min: now.min, max: now.max };
  }
  if (job === "fill") {
    // The document is the one that was looked at, or this world would not know the token. `fields`: the very elements; "put" says when one of them is gone, covered or another kind of field.
    if (!data.token || kept.token !== data.token) return "moved";
    const { fields } = kept, { values } = data;
    const still = () => { const now = measure(); return now !== null && now.origin === data.origin && now.href === data.href && leadsAlike(now.sends, data.sends); };
    const boxes = fields.code ?? [], digits = boxes.length > 1 ? [...(values.code ?? "")] : [values.code];
    const plan = [["username", fields.username, values.username], ["password", fields.password, values.password], ["fresh", fields.fresh, values.fresh], ["repeat", fields.repeat, values.fresh],
      ...(values.code && boxes.length === digits.length ? boxes.map((e, i) => ["code", e, digits[i]]) : [])].filter(([, e, v]) => e && v);
    if (!plan.length) return "moved";
    const short = plan.find(([, e, v]) => e.maxLength > 0 && v.length > e.maxLength);
    if (short) return { tooLong: short[1].maxLength };
    const area = document.scrollingElement, before = area && [area.scrollLeft, area.scrollTop];
    // "put" brings the field to the middle to see what lies on it; the person finds the page where it was.
    const end = (answer) => { if (area) area.scrollTo({ left: before[0], top: before[1], behavior: "instant" }); return answer; };
    let first = true;
    for (const [what, element, value] of plan) {
      // Before every value anew: the page's own scripts ran on the one before.
      if (!still()) return end(first ? "moved" : "partly");
      const done = inPage("put", { value, origin: data.origin, href: data.href, type: element.type, action: data.sends[1]?.action, like: what === "code" ? "code" : what === "username" ? "name" : "", part: boxes.length > 1 && what === "code", last: false }, element);
      if (done === "refused") return end({ refused: true, typed: !first });
      if (done !== "ok" && done !== "same") return end(first ? "moved" : "partly");
      first = false;
    }
    return end("ok");
  }
  if (job === "sent") {
    const { sent } = kept;
    kept.sent = null;
    if (sent && performance.now() - sent.at < 1_000) return sent.now;
    let el = data.at ? document.elementFromPoint(data.at.x, data.at.y) : focused();
    while (data.at && el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(data.at.x, data.at.y); if (!inner || inner === el) break; el = inner; }
    return sending(el, data.at !== null);
  }
  if (job === "still") {
    if (document.readyState !== "complete") return null;
    const facts = inPage("read", { hit: false }, ...elements());
    for (const f of facts.fields) f.off = false; // while the website checks, many a page switches its fields off
    const form = chooseForm(facts);
    if (data.kind === "new" ? chooseNew(facts) || ["ambiguous", "unsupported"].includes(form.status) : form.status ? form.status !== "no_form" || form.covered : form.kind !== "code") return true;
    return form.kind !== "code" && Boolean(kept.went?.isConnected); // a page that asks for a code has taken the password
  }
  return null;
}
