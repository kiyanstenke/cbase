// The sign-in form of a page: what it consists of, and how a value gets into it. Plain functions, in two halves:
//
//   inPage       runs INSIDE the page (its text is sent there), in a world of its own: the page's scripts see neither it nor its results, and
//                what they put on `document`, `window` and the prototypes it does not see. It is handed the elements and reads facts, or puts a
//                value into one of them. It stands alone: no import, no name from outside.
//   chooseForm   decides here, from the facts, which fields are a sign-in form. No guess: two forms are `ambiguous`.
//   chooseNew    the same for a password the website does not know yet, for a person alone: an agent never gets such a form.
//   LISTEN       the text of what waits in the page a person works in (human.js): it says that a field was stepped into, that the page has moved and
//                that a form was sent. With the last one go the name and the password that were typed, and with nothing else.
//
// A page can still lie with what is in the document itself, so `inPage` never asks a form by name (`<input name=action>` hides
// `form.action`) but through the prototype's own getters.
//
// Words are looked for in several languages; they only ever break a tie (which button, a login or a registration) or keep something OUT. No
// value goes anywhere because of a word.

/** Regular expressions as text, because half of them travel into the page. All on lower-case text. */
export const WORDS = Object.freeze({
  user: "user|login|log.?on|e-?mail|account|benutzer|nutzer|kennung|identifi|phone|mobile|member|kunden|customer|usuario|utilisateur|correo|gebruiker|utente",
  // A one-time code says what it is. The bare word stands on half of all pages (a product, a class, a customer): it counts only where the page itself is
  // about the second step (`second`).
  code: "\\botp|totp|\\b2fa|\\bmfa|one.?time|(verification|security|authenticat\\w*|auth|sms|login|access|confirmation|two.?factor|backup).?code|(\\d|six).{0,3}digit.{0,3}code|code (\u00e0|de|mit|con|with|of) (\\d|six|sechs|seis).{0,3}(digit|stellen|chiffres|d\u00edgitos)|stellige\\w* code|(authentifizierungs|authentisierungs|verifizierungs|zugangs|zwei.?faktor).?code|\\btan\\b|einmal.?(code|pass|kenn)|best(ae|\\u00e4)tigungs.?code|sicherheits.?code|code de (v|s)|c\\u00f3digo de (v|s|a)|codice di (v|s)",
  bareCode: "\\bcode\\b|\\bc(o|\u00f3)digo\\b|\\bcodice\\b|\\bpin\\b|\\btoken\\b",
  second: "two.?(factor|step)|2.?step|\\b(2|m)fa\\b|\\botp|second.?(factor|step)|verif(y|ication)|v\u00e9rification|verificaci|verifica\\b|verificatie|verifizier|weryfikac|authenticator|authentifi|autentica|zwei.?(faktor|stufen)",
  optional: "optional|\\bif (you|enabled|set|configured|activated)|only if|falls |nur wenn|\\bwenn |freiwillig|facultati|opcional|facoltativ|si vous|si tiene|optioneel",
  notCode: "zip|post|promo|coupon|country|voucher|discount|gift|plz|captcha|area.?code|referral|invit",
  newPassword: "new.?pass|confirm.?pass|repeat.?pass|pass\\w*.?(confirm|repeat|again|new)|neues.?pass|wiederhol",
  // The field for the password there is, beside one for another; and the one that asks for the new one once more.
  current: "(\\b|_)(current|old|existing|previous|present)|aktuell|alt(es)?.?(pass|kenn)|bisherig|derzeitig|actuel|ancien|actual\\b|antigu|anterior|attuale|vecchi|huidig|oud.?wacht|atual",
  repeat: "confirm|repeat|again|verify|re-?(type|enter)|wiederhol|best(ae|\\u00e4)tig|erneut|noch ?mal|r\u00e9p\u00e9t|repet|ripeti|herhaal|powt(o|\u00f3)rz|gentag|upprepa",
  // What sends a form with a new password.
  keeps: "sign.?up|regist|create|join|save|change|update|reset|set\\b|(\\b|_)(speicher|(ae|\\u00e4)nder|erstell|anleg)|crear|cr\u00e9er|enregistrer|guardar|cambiar|salva|opslaan",
  register: "sign.?up|regist|create.{0,14}(account|profile)|join.?(now|us|free)|konto.{0,5}(erstellen|anlegen|er\\u00f6ffnen)|inscri|reset.?pass|change.?pass|forgot",
  newsletter: "subscri|newsletter|abonn",
  signIn: "log.?in|sign.?in|log.?on|sign.?on|anmeld|einlogg|connexion|connecter|iniciar|acceder|entrar|accedi|inloggen|aanmelden|logga",
  onward: "continue|next|weiter|submit|continuar|suivant|avanti|verify|confirm|best(ae|\\u00e4)tig|go\\b|ok\\b|enter|unlock",
  elsewhere: "google|apple|facebook|microsoft|github|gitlab|twitter|linkedin|amazon|\\bsso\\b|single.?sign|saml|passkey|security.?key|magic|forgot|vergessen|oubli|olvid|regist|sign.?up|create|erstellen|back\\b|zur(ue|\\u00fc)ck|cancel|abbrechen|show|hide|anzeigen|resend|help|\\bqr\\b|another|different|other",
  captcha: "captcha",
  // Of these, what nobody asks who is in already. A question only when it is one about security.
  strictly: "\\bpin|\\btan\\b|passcode|\\bdigits?\\b|ziffer|stellig|\\btext(ed)? you|memorable|maiden|password|passwort|kennwort|security (question|answer)|sicherheitsfrage|first (school|pet|car)|haustier|geburtsname|birth|geburt",
  // What a field asks for that is one more step before somebody is in, and not the first thing to do there.
  further: "\\bpin|\\btan\\b|passcode|\\bdigits?\\b|ziffer|stellig|phone|mobile|telefon|handy|t\u00e9l\u00e9phone|\\bsms\\b|\\btext(ed)? (you|message)|question|frage|pregunta|domanda|vraag|answer|antwort|r\u00e9ponse|memorable|secret|geheim|maiden|\\bborn\\b|birth|geburt|"
    + "password|passwort|kennwort|confirm|verif|best(ae|\u00e4)tig|characters|security|sicherheit",
  find: "search|\\bfind|filter|\\bquery|\\bq\\b|suche|recherch|buscar|busca|cerca|zoek|szukaj|s\\u00f6k|s\\u00f8g",
});

/** A widget that asks whether somebody is a person, by its address. */
export const CHALLENGE = /recaptcha\/(api2|enterprise)\/(anchor|bframe)|hcaptcha\.com|challenges\.cloudflare\.com|arkoselabs|funcaptcha|geetest|captcha/i;

/**
 * Runs in the page. `job`:
 *   "read"    data { hit } → { origin, href, title, ready, born, worker, view, fields: [fact per element], forms: [fact per form] }. `hit`: scroll to an element and
 *             ask what lies on top of it (moves the page: only while nobody watches it). `ready`: it is complete; `born`: when this document was asked for, by the
 *             browser's clock; `worker`: a service worker answers for it, null where that is not said; `view`: its window, to find the place of a field in the picture of the browser
 *   "at"      one field: scrolls to it → its middle inside the frame
 *   "seen"    data { at }, one element (a frame): can the point `at` inside it be seen? → null, or why not
 *   "put"     data { value, origin, href, type, action, like, part, last }, one field: checks everything again and sets the value, with the events a
 *             keyboard makes around it, but without saying which key; `last`: then the field is left → "ok", "same", "refused" (it was in, the page has
 *             thrown it away), or why it was never in
 *   "clear"   data { all }, the fields: empties them, with `all` every password field of the document as well → "cleared", "empty" (there was nothing in them), "full" (still), or
 *             "moved": one of the fields is not there any more or not shown, so the page has gone a step on, and may have kept what was in it
 *   "submit"  data { button, origin, action }, [button (if `button`), field] → "ok", "enter" (press the key), "disabled", "invalid", or why not
 *   "text"    data { signOut, place, never, offer, entrance, start } → what can be seen: { lines: the title and the text from the top, loud: warnings, lang,
 *             heads: the title, the headings of the first order and the first of the second; prose: the text without what links and buttons say; links: how many of those are in sight,
 *             signOut: is a way to in sight, by its words; tucked: is there one in the document that nobody sees (a closed menu), or a picture without a word, by its words
 *             or by where it leads (`place`); offers: is a way in, or to an account, in sight }
 */
export function inPage(job, data, ...els) {
  const { document, location, getComputedStyle, Document, Element, HTMLElement, HTMLFormElement, HTMLInputElement, KeyboardEvent, Node, ShadowRoot } = globalThis;
  const view = globalThis;
  const own = (proto, name) => Object.getOwnPropertyDescriptor(proto, name).get;
  const formGet = (form, name) => own(HTMLFormElement.prototype, name).call(form);
  const attr = (el, name) => Element.prototype.getAttribute.call(el, name);
  const parentOf = (n) => {
    const slot = own(Element.prototype, "assignedSlot").call(n);
    if (slot) return slot;
    const up = own(Node.prototype, "parentNode").call(n);
    return up instanceof ShadowRoot ? up.host : up instanceof Element ? up : null;
  };
  const inside = (n, outer) => { for (let x = n; x; x = parentOf(x)) if (x === outer) return true; return false; };
  const rectOf = (el) => Element.prototype.getBoundingClientRect.call(el);
  const area = document.scrollingElement || document.documentElement;
  // Why an element cannot be seen, or null.
  const hidden = (el, { least = [20, 8], hit = false, at = null } = {}) => {
    if (!own(Node.prototype, "isConnected").call(el)) return "gone";
    if (hit) Element.prototype.scrollIntoView.call(el, { block: "center", inline: "center", behavior: "instant" });
    let clear = 1;
    for (let n = el; n; n = parentOf(n)) {
      const style = getComputedStyle(n);
      if (style.display === "none" || (n === el && style.visibility !== "visible") || style.contentVisibility === "hidden") return "hidden";
      clear *= Number(style.opacity);
      const faded = /opacity\(([\d.]+)(%?)\)/.exec(style.filter);
      if (faded) clear *= Number(faded[1]) / (faded[2] ? 100 : 1);
    }
    if (!(clear >= 0.3)) return "transparent";
    const box = rectOf(el);
    if (box.width < least[0] || box.height < least[1]) return "small";
    const x = box.left + (at ? el.clientLeft + at.x : box.width / 2), y = box.top + (at ? el.clientTop + at.y : box.height / 2);
    if (x + view.scrollX < 0 || y + view.scrollY < 0 || x + view.scrollX > Math.max(area.scrollWidth, view.innerWidth) || y + view.scrollY > Math.max(area.scrollHeight, view.innerHeight)) return "outside";
    const inView = x >= 0 && y >= 0 && x < view.innerWidth && y < view.innerHeight;
    if (!inView) return hit ? "outside" : null;
    const root = Node.prototype.getRootNode.call(el);
    const top = (root instanceof ShadowRoot ? ShadowRoot : Document).prototype.elementFromPoint.call(root, x, y);
    if (!top) return "covered";
    // Its own label may lie on it, and what is inside it.
    const label = Element.prototype.closest.call(top, "label");
    if (inside(el, top) && top !== el) return "covered"; // what is around it is hit, so it is not painted there itself
    return top === el || inside(top, el) || (label && label.control === el) ? null : "covered";
  };
  const line = (s, max = 120) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const labelOf = (el) => {
    const root = Node.prototype.getRootNode.call(el);
    const by = (attr(el, "aria-labelledby") || "").split(/\s+/).filter(Boolean).map((id) => root.getElementById?.(id)?.textContent);
    return line([...[...(el.labels || [])].map((l) => l.textContent), ...by, attr(el, "aria-label"), attr(el, "placeholder"), attr(el, "title")].filter(Boolean).join(" "));
  };
  const formOf = (el) => { let n = el.form || null; for (let x = el; !n && x; x = parentOf(x)) if (x instanceof HTMLFormElement) n = x; return n; };
  // Where the form goes if no script stops it. A button can say something else than its form.
  const sends = (form, button) => {
    const say = (name) => (button && attr(button, `form${name}`) !== null ? attr(button, `form${name}`) : attr(form, name));
    const action = say("action");
    let address = document.URL;
    try { if (action !== null && action.trim() !== "") address = new URL(action.trim(), document.baseURI).href; } catch { address = ""; }
    // A word the browser does not know means GET, too.
    const method = say("method"), known = String(method).trim().toLowerCase();
    // The answer in another window or frame: nobody would clear up there.
    const target = say("target") ?? attr(document.querySelector("base[target]") || form, "target") ?? "";
    return { method: method === null ? null : ["post", "dialog"].includes(known) ? known : "get", action: address, elsewhere: !/^(|_self|_top|_parent)$/i.test(target.trim()) };
  };
  // Does a picture belong to this field alone (letters to type off)? In what is around it as far as no other field is in there, or next to that.
  const beside = (el) => {
    const typed = (n) => [...(n.querySelectorAll?.("input") || [])].filter((i) => !["hidden", "checkbox", "radio", "submit", "button", "image"].includes(i.type)).length + Number(n.localName === "input");
    const shows = (n) => [...(/^(img|canvas)$/.test(n.localName) ? [n] : n.querySelectorAll?.("img,canvas") || [])].some((p) => { const b = rectOf(p); return b.width >= 50 && b.height >= 18 && b.width <= 500 && b.height <= 200; });
    let n = el;
    for (let up = parentOf(n); up && typed(up) === 1; up = parentOf(n)) n = up;
    if (shows(n)) return true;
    for (const side of ["previousElementSibling", "nextElementSibling"]) for (let x = n[side]; x && !typed(x); x = x[side]) if (shows(x)) return true;
    return false;
  };
  // What stands around a field and says what it is for: the nearest that says more than its own label.
  const near = (el, label) => { let n = el, text = ""; while ((n = parentOf(n)) && text.length < label.length + 15) text = line(n.innerText, 300); return text.toLowerCase(); };
  const words = (el) => line([attr(el, "name"), attr(el, "id"), attr(el, "data-testid")].filter(Boolean).join(" ")).toLowerCase();

  // A frame without an origin may not even ask.
  const answered = () => { try { return Boolean(view.navigator.serviceWorker?.controller); } catch { return null; } };
  switch (job) {
    case "read": {
      const forms = [];
      const fields = els.map((el) => {
        const tag = el.localName, kind = tag === "iframe" ? "frame" : tag === "textarea" ? "token" : tag === "input" && !["submit", "image", "button", "reset"].includes(el.type) ? "input" : "button";
        const form = kind === "frame" ? null : formOf(el);
        if (form && !forms.includes(form)) forms.push(form);
        const fact = { kind, form: form ? forms.indexOf(form) : null };
        if (kind === "input" || kind === "token") {
          fact.type = el.type;
          fact.filled = el.type === "checkbox" || el.type === "radio" ? el.checked : el.value.length > 0;
        }
        if (kind === "token" || fact.type === "hidden") return { ...fact, words: words(el), hidden: "hidden" };
        fact.hidden = hidden(el, { hit: data.hit && kind === "input", ...(kind === "frame" ? { least: [100, 40] } : kind === "button" || ["checkbox", "radio"].includes(el.type) ? { least: [8, 8] } : el.maxLength === 1 ? { least: [10, 8] } : {}) });
        const box = rectOf(el), at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        if (kind === "frame") return { ...fact, box: { x: box.left + el.clientLeft, y: box.top + el.clientTop, w: el.clientWidth, h: el.clientHeight }, src: String(el.src || "").slice(0, 500), hidden: fact.hidden === "covered" || fact.hidden === "outside" ? null : fact.hidden };
        fact.words = words(el);
        fact.label = labelOf(el).toLowerCase();
        fact.off = Boolean(el.disabled) || attr(el, "aria-disabled") === "true";
        if (kind === "button") {
          return { ...fact, type: tag === "input" || tag === "button" ? el.type : "button", text: line([el.innerText, tag === "input" ? el.value : "", fact.label].filter(Boolean).join(" ")).toLowerCase(), sends: form ? sends(form, el) : null };
        }
        const root = Node.prototype.getRootNode.call(el);
        return { ...fact, focus: own((root instanceof ShadowRoot ? ShadowRoot : Document).prototype, "activeElement").call(root) === el && Document.prototype.hasFocus.call(document), box: { x: box.left, y: box.top, w: box.width, h: box.height },
          tokens: (attr(el, "autocomplete") || "").toLowerCase().split(/\s+/).filter(Boolean), role: attr(el, "role") || "", min: el.minLength, max: el.maxLength, mode: attr(el, "inputmode") || "", fixed: el.readOnly, required: el.required || attr(el, "aria-required") === "true",
          picture: beside(el), near: near(el, fact.label), at };
      });
      const path = [location.pathname, location.hash].join(" ").toLowerCase().slice(0, 300);
      return { origin: view.origin, href: document.URL, ready: document.readyState === "complete", born: view.performance.timeOrigin, worker: answered(),
        view: { iw: view.innerWidth, ih: view.innerHeight, ow: view.outerWidth, oh: view.outerHeight, dpr: view.devicePixelRatio }, page: `${line(document.title).toLowerCase()} ${path}`, fields,
        forms: forms.map((f) => ({ ...sends(f, null), words: line([attr(f, "id"), attr(f, "name"), attr(f, "class"), attr(f, "action"), attr(f, "aria-label")].filter(Boolean).join(" "), 300).toLowerCase() })) };
    }
    case "at": { Element.prototype.scrollIntoView.call(els[0], { block: "center", inline: "center", behavior: "instant" }); const box = rectOf(els[0]); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }
    case "seen": return hidden(els[0], { least: [40, 20], hit: data.hit, at: data.at });
    case "put": {
      const [el] = els;
      const wrong = () => (view.origin !== data.origin || document.URL !== data.href || !own(Node.prototype, "isConnected").call(el) || el.type !== data.type || el.disabled || el.readOnly ? "changed" : null);
      const form = formOf(el);
      if (wrong() || (form && sends(form, null).action !== data.action)) return "changed";
      const why = hidden(el, { least: data.part ? [10, 8] : [20, 8], hit: true });
      if (why) return why;
      const value = own(HTMLInputElement.prototype, "value"), set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      if (value.call(el) === data.value) return "same";
      // A form without a method goes into the address if no script stops it: from here on it could only be sent as a body.
      if (form && attr(form, "method") === null) Element.prototype.setAttribute.call(form, "method", "post");
      HTMLElement.prototype.focus.call(el, { preventScroll: true });
      const tell = (event) => EventTarget.prototype.dispatchEvent.call(el, event);
      const key = (type) => tell(new KeyboardEvent(type, { bubbles: true, composed: true, cancelable: true }));
      key("keydown");
      // The page's own handlers ran just now. Between this question and the value nothing of the page runs.
      if (wrong() || (form && (formOf(el) !== form || sends(form, null).action !== data.action))) return "changed";
      set.call(el, data.value);
      const changed = (type) => tell(new Event(type, { bubbles: true, composed: true }));
      changed("input");
      key("keyup");
      changed("change");
      if (data.last) HTMLElement.prototype.blur.call(el);
      // A page may write a code in groups, and a name in its own way; it must not have thrown it away or made something else of it.
      const bare = (s) => (data.like === "code" ? s.replace(/[\s-]/g, "") : data.like === "name" ? s.toLowerCase().replace(/[\s()[\]{}.-]/g, "") : s);
      if (own(Node.prototype, "isConnected").call(el) && bare(value.call(el)) !== bare(data.value)) { set.call(el, ""); changed("input"); return "refused"; }
      return "ok";
    }
    case "clear": {
      const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      const full = (el) => own(Node.prototype, "isConnected").call(el) && value.get.call(el) !== "";
      const these = () => [...els, ...(data.all ? document.querySelectorAll("input[type=password]") : [])].filter(full);
      const there = these();
      for (const el of there) { value.set.call(el, ""); for (const type of ["input", "change"]) EventTarget.prototype.dispatchEvent.call(el, new Event(type, { bubbles: true, composed: true })); }
      return these().length ? "full" : els.some((el) => ["gone", "hidden"].includes(hidden(el))) ? "moved" : there.length ? "cleared" : "empty";
    }
    case "submit": {
      const [button, field] = data.button ? els : [null, els[0]];
      if (view.origin !== data.origin || !own(Node.prototype, "isConnected").call(field)) return "changed";
      const form = formOf(field);
      if (form) {
        const to = sends(form, button);
        if (to.action !== data.action || to.method === "get" || to.elsewhere) return "changed";
      }
      // What the browser itself refuses to send (an e-mail address that is none, a box that must be ticked) would only look like silence.
      if (form && !formGet(form, "noValidate") && !(button && button.formNoValidate) && !HTMLFormElement.prototype.checkValidity.call(form)) return "invalid";
      if (!button) {
        if (!form) { HTMLElement.prototype.focus.call(field, { preventScroll: true }); return "enter"; }
        HTMLFormElement.prototype.requestSubmit.call(form);
        return "ok";
      }
      if (hidden(button, { least: [8, 8] }) && hidden(button, { least: [8, 8], hit: true }) !== null) return "covered";
      if (button.disabled || attr(button, "aria-disabled") === "true") return "disabled";
      HTMLElement.prototype.click.call(button);
      return "ok";
    }
    case "text": {
      // `innerText` ends at a shadow root; the open ones are read for themselves.
      const roots = [document];
      for (const root of roots) for (const el of root.querySelectorAll("*")) if (el.shadowRoot && roots.length < 200) roots.push(el.shadowRoot);
      const every = (what, most) => roots.flatMap((root) => [...root.querySelectorAll(what)]).slice(0, most);
      const shown = (el) => { const box = rectOf(el); return box.width > 1 && box.height > 1 && getComputedStyle(el).visibility === "visible"; };
      const split = (text) => String(text ?? "").split("\n").map((l) => line(l, 300)).filter(Boolean);
      const loud = every("[role=alert],[role=status],[aria-live=assertive],[aria-live=polite],[class*=error i],[class*=alert i],[class*=invalid i],[class*=danger i],[id*=error i],[class*=message i],[class*=notice i],[class*=flash i]", 200)
        .filter(shown).flatMap((el) => split(el.innerText)).slice(0, 60);
      // The text without that of links and buttons, a line for every block.
      const LEADS = "a[href],button,[role=button],[role=link],[role=menuitem],[role=tab],select,option,textarea,script,style,noscript,template";
      const prose = [];
      const styles = new Map(), styleOf = (el) => { if (!styles.has(el)) styles.set(el, getComputedStyle(el)); return styles.get(el); };
      for (const root of document.body ? [document.body, ...roots.slice(1)] : []) {
        const filter = (n) => (n.nodeType === 3 ? 1 : Element.prototype.matches.call(n, LEADS) || styleOf(n).display === "none" ? 2 : 3); // take it, leave out all of it, look inside
        const walk = Document.prototype.createTreeWalker.call(document, root, 5, filter);
        let block = null;
        for (let n = walk.nextNode(), i = 0; n && i < 4000 && prose.length < 400; n = walk.nextNode(), i++) {
          let around = own(Node.prototype, "parentNode").call(n);
          if (around instanceof ShadowRoot) around = around.host;
          if (!around || !line(n.data) || styleOf(around).visibility !== "visible") continue;
          while (around !== document.body && parentOf(around) && /^(inline|contents)$/.test(styleOf(around).display)) around = parentOf(around);
          if (around === block) prose[prose.length - 1] += ` ${n.data}`; else prose.push(n.data);
          block = around;
        }
      }
      const heading = (what, most) => every(what, 50).filter((el) => shown(el) && line(el.innerText)).slice(0, most).map((el) => line(el.innerText, 300));
      const seen = document.body ? [document.body, ...roots.slice(1).flatMap((root) => [...root.children])].flatMap((el) => split(el.innerText)) : [];
      const [out, place, never, offer, entrance] = [data.signOut, data.place, data.never, data.offer, data.entrance].map((x) => new RegExp(x));
      // Where a link or a form leads: what stands behind the host, small. What is in a `template`, or was only written down (`noscript`), is not among these elements.
      const leads = (el) => {
        const to = el.localName === "a" ? attr(el, "href") : el.localName === "form" ? attr(el, "action") : attr(el, "formaction");
        try { const u = to && new URL(to, document.baseURI); return u && /^https?:$/.test(u.protocol) ? { all: `${u.pathname}${u.search}${u.hash}`.toLowerCase(), page: `${u.origin}${u.pathname}` } : null; } catch { return null; }
      };
      let signOut = false, tucked = false, offers = false, links = 0;
      for (const el of every("a[href],button,form[action],[role=button],[role=link],[role=menuitem],[role=tab],input[type=submit],input[type=button]", 1500)) {
        const form = el.localName === "form", to = leads(el);
        const says = form ? "" : line([el.innerText, attr(el, "aria-label"), attr(el, "title"), el.localName === "input" ? el.value : ""].filter(Boolean).join(" "), 80).toLowerCase();
        const short = says.length <= 40, goes = Boolean(to) && place.test(to.all);
        if ((short && out.test(says)) || goes) {
          if (never.test(says) || (to && never.test(to.all))) continue; // out of a newsletter, or out of this attempt
          const sight = form ? "hidden" : hidden(el, { least: [4, 4] });
          if (sight === null && short && out.test(says)) signOut = true;
          else if (sight !== null || !says) tucked = true; // in sight, and it says something else: "Not you?"
        } else if (!offers && !form && ((short && offer.test(says)) || (to && (entrance.test(to.all) || (to.page === data.start && to.page !== `${location.origin}${location.pathname}` && !/^https?:\/\/[^/]+\/$/.test(to.page)))))) {
          offers = [null, "covered"].includes(hidden(el, { least: [4, 4] })); // under a banner it is offered all the same
        }
        if (!form && links < 50 && [null, "covered"].includes(hidden(el, { least: [4, 4] }))) links += 1;
      }
      return { lines: seen.length ? [line(document.title), ...seen].filter(Boolean).slice(0, 400) : [], loud: [...new Set(loud)], heads: [line(document.title), ...heading("h1,[role=heading][aria-level='1']", 3), ...heading("h2,[role=heading]:not([aria-level='1'])", 1)].filter(Boolean),
        prose: prose.map((l) => line(l, 300)).filter((l) => /[\p{L}\d]/u.test(l)), links, signOut, tucked, offers, lang: attr(document.documentElement, "lang") || "" };
    }
    default: return null;
  }
}

const has = (words, text) => new RegExp(WORDS[words]).test(text);
const about = (f) => `${f.words} ${f.label}`;
const isName = (f) => f.tokens.some((t) => t === "username" || t === "email");
const TEXT = ["text", "email", "tel", "number", "url", ""];

/**
 * The sign-in form among the facts of one document (`inPage` "read") →
 *   { kind: "login" | "username" | "code", fields, username, password, code: [], button, form }   the numbers are places in `facts.fields`
 *   { status }   why none (`covered`: something lies over the one that is there): `no_form`, `ambiguous`, `unsupported` (a registration, a new password, more than a sign-in asks for), `captcha`
 * `kind` "username" is the first step of two: it asks for both, because the password follows. `waits`: the form has a password field
 * that cannot be seen. `left`: beside the password stands a field that stays empty, a code that is not for everybody or one nobody here knows. `after`: name and password have just been sent, so a lone
 * field for a few signs that calls itself a code is one (`late`: only that makes it one). `form` null: fields without a form.
 */
export function chooseForm(facts, { after = false } = {}) {
  const inputs = facts.fields.map((f, i) => ({ ...f, i })).filter((f) => f.kind === "input" && !f.hidden && !f.off);
  const buttons = facts.fields.map((f, i) => ({ ...f, i })).filter((f) => f.kind === "button" && !f.hidden);
  const groups = new Map(); // place of the form, null = without one
  for (const f of inputs) groups.set(f.form, [...(groups.get(f.form) || []), f]);

  const found = [];
  let refused = null;
  for (const [form, all] of groups) {
    const mine = buttons.filter((b) => b.form === form);
    const button = theButton(mine, form);
    // What the form says of itself, and the button that would send it; if none of them would, all of them.
    const speaks = button === null ? mine.filter((b) => b.type === "submit" || b.type === "image") : mine.filter((b) => b.i === button);
    const formWords = `${form === null ? "" : facts.forms[form].words} ${speaks.map((b) => b.text).join(" ")}`;
    const texts = all.filter((f) => (TEXT.includes(f.type) || f.type === "password") && f.role !== "searchbox");
    const boxes = texts.filter((f) => f.max === 1);
    // A field that says it is for a name is none, whatever it is called.
    // Beside a password the bare word says nothing at all: an employee has a code, too, and that is the name.
    const bare = !texts.some((f) => f.type === "password") && has("second", facts.page);
    const isCode = (f) => f.tokens.includes("one-time-code") || (f.type !== "password" && f.type !== "email" && !isName(f) && !has("notCode", about(f)) && (has("code", about(f)) || (bare && has("bareCode", about(f)))));
    const asked = texts.filter(isCode);
    const late = after && !asked.length && texts.length === 1 && texts[0].type !== "password" && texts[0].type !== "email" && texts[0].max >= 4 && texts[0].max <= 10 && has("bareCode", about(texts[0])) && !has("notCode", about(texts[0]));
    if (late) asked.push(texts[0]);
    // The only field for a name, and it stands before the password: then it is that, whatever it is called.
    const first = texts.findIndex((f) => f.type === "password");
    if (asked.length === 1 && first === 1 && texts[0] === asked[0] && !asked[0].tokens.includes("one-time-code")) asked.pop();
    const codes = boxes.length >= 4 && boxes.length <= 10 ? boxes : asked.slice(0, 2);
    const passwords = texts.filter((f) => f.type === "password" && !codes.includes(f));
    const others = texts.filter((f) => f.type !== "password" && !codes.includes(f) && !f.fixed);
    // Beside a password a code that only some people have is left empty; that it is one the field has to say itself.
    const left = passwords.length > 0 && codes.length > 0 && codes.every((f) => !f.required && has("optional", about(f)));
    const code = left ? [] : codes;
    // Letters to type off a picture are called a code as well. A one-time code comes without one.
    if (passwords.length && code.some((f) => f.picture && !f.tokens.includes("one-time-code"))) { refused = "captcha"; continue; }
    const more = all.some((f) => f.type === "checkbox" && f.required && !f.filled);
    if (code.length === 2 && codes !== boxes) { refused ||= "ambiguous"; continue; }

    if (passwords.length) {
      const fresh = passwords.length > 1 || passwords[0].tokens.includes("new-password") || has("newPassword", about(passwords[0]));
      const known = passwords[0].tokens.includes("current-password");
      if (fresh || (!known && has("register", formWords) && !has("signIn", formWords)) || more) { refused = "unsupported"; continue; }
      const [password] = passwords;
      const before = others.filter((f) => f.i < password.i);
      const username = before.findLast(isName) || before.findLast((f) => f.type === "email" || has("user", about(f))) || before.at(-1) || null;
      const rest = others.filter((f) => f !== username && !f.filled && (form !== null || f.required));
      if (rest.some((f) => has("captcha", about(f)))) { refused = "captcha"; continue; }
      if (rest.some((f) => f.required) || rest.length > 1) { refused = "unsupported"; continue; }
      found.push({ kind: "login", known, fields: [...(username ? ["username"] : []), "password", ...(code.length ? ["code"] : [])], username: username?.i ?? null, password: password.i, code: code.map((f) => f.i), left: left || rest.length > 0, button, form });
    } else if (code.length) {
      found.push({ kind: "code", late, fields: ["code"], username: null, password: null, code: code.map((f) => f.i), button, form });
    } else {
      const users = others.filter((f) => f.type !== "number" && f.type !== "url" && (f.type === "email" || isName(f) || has("user", about(f))));
      if (users.length !== 1 || more || others.some((f) => f !== users[0] && f.required)) continue;
      // An address alone can be anything, a newsletter too. A sign-in says so somewhere.
      const [user] = users;
      const waits = facts.fields.some((f) => f.kind === "input" && f.type === "password" && f.form === form);
      const says = waits || user.tokens.some((t) => t === "username" || t === "webauthn") || has("signIn", `${formWords} ${about(user)} ${facts.page}`);
      if (!says || has("newsletter", formWords) || (has("register", formWords) && !has("signIn", formWords))) continue;
      found.push({ kind: "username", waits, fields: ["username", "password"], username: user.i, password: null, code: [], button, form });
    }
  }
  // A password decides over a code, a code over a first step.
  for (const kind of ["login", "code", "username"]) {
    const these = found.filter((f) => f.kind === kind);
    if (these.length === 1) return these[0];
    if (!these.length) continue;
    const known = these.filter((f) => f.known);
    return known.length === 1 ? known[0] : { status: "ambiguous" };
  }
  const covered = !refused && facts.fields.some((f) => f.hidden === "covered") && Boolean(chooseForm({ ...facts, fields: facts.fields.map((f) => ({ ...f, hidden: f.hidden === "covered" ? null : f.hidden })) }).kind);
  return { status: refused || "no_form", ...(covered ? { covered } : {}) };
}

/**
 * The fields of a form for a password the website does not know yet, among the same facts → `{ current, fresh, repeat, username, min, max, button, form }`: places in `facts.fields`, null for what is
 * not there; `min`, `max`: how many signs the website lets it have, null where it says nothing. Null as a whole: there is no such form, more than one, or it is not clear which field is
 * which; then nothing is suggested. `form`: only that one counts. No agent ever gets one: to `chooseForm` it stays `unsupported`.
 */
export function chooseNew(facts, { form: only } = {}) {
  const inputs = facts.fields.map((f, i) => ({ ...f, i })).filter((f) => f.kind === "input" && !f.hidden && !f.off && (only === undefined || f.form === only));
  const found = [];
  for (const form of new Set(inputs.map((f) => f.form))) {
    const all = inputs.filter((f) => f.form === form), mine = facts.fields.map((f, i) => ({ ...f, i })).filter((f) => f.kind === "button" && !f.hidden && f.form === form);
    const sending = mine.filter((b) => form !== null && (b.type === "submit" || b.type === "image")), says = (sending.length ? sending : mine).filter((b) => has("keeps", b.text));
    const button = says[0] ?? (sending.length === 1 ? sending[0] : null) ?? mine.find((b) => b.i === theButton(mine, form)) ?? null;
    const words = `${form === null ? "" : facts.forms[form].words} ${button?.text ?? ""} ${facts.page}`;
    const passwords = all.filter((f) => f.type === "password" && f.max !== 1 && !f.fixed && !f.tokens.includes("one-time-code"));
    const which = newAmong(passwords, has("register", words) && !has("signIn", `${form === null ? "" : facts.forms[form].words} ${button?.text ?? ""}`));
    if (!which) continue;
    const before = all.filter((f) => TEXT.includes(f.type) && f.role !== "searchbox" && f.i < passwords[0].i && !f.tokens.includes("one-time-code"));
    const username = before.findLast(isName) || before.findLast((f) => f.type === "email" || has("user", about(f))) || null;
    const asked = [which.fresh, which.repeat].filter(Boolean), most = asked.map((f) => f.max).filter((n) => n > 0), least = asked.map((f) => f.min).filter((n) => n > 0);
    found.push({ current: which.current?.i ?? null, fresh: which.fresh.i, repeat: which.repeat?.i ?? null, username: username?.i ?? null,
      min: least.length ? Math.max(...least) : null, max: most.length ? Math.min(...most) : null, button: button?.i ?? null, form });
  }
  return found.length === 1 ? found[0] : null;
}
// Which of the password fields of one form is which. A form that says nothing about them is none: into the field for the password there is, a new one must not go.
function newAmong(passwords, registers) {
  const [a, b, c] = passwords, token = (f, t) => f.tokens.includes(t);
  const current = (f) => token(f, "current-password") || (!token(f, "new-password") && has("current", about(f)));
  const again = (f) => !token(f, "current-password") && has("repeat", about(f));
  const fresh = (f) => !current(f) && (token(f, "new-password") || (has("newPassword", about(f)) && !again(f)));
  if (passwords.length === 1) return !current(a) && (fresh(a) || (registers && !again(a))) ? { current: null, fresh: a, repeat: null } : null; // "Confirm your password" alone asks for the one there is
  if (passwords.length === 2) {
    if (current(a)) return current(b) || (again(b) && !fresh(b)) ? null : { current: a, fresh: b, repeat: null };
    return !current(b) && !again(a) && (again(b) || (fresh(a) && fresh(b))) ? { current: null, fresh: a, repeat: b } : null;
  }
  if (passwords.length !== 3 || current(b) || current(c) || fresh(a) || again(a) || again(b)) return null;
  return (current(a) || fresh(b)) && (again(c) || fresh(c)) ? { current: a, fresh: b, repeat: c } : null;
}

// Runs in the page, once per document and in a world of its own; what it says goes to whoever asks for it (`cbaseNext()` → a promise of the next messages, null once it is over), so
// nothing has to be switched on in the page that its scripts could notice. `cbaseHolds()`: does the password field that was sent last still stand in the document, in sight or not? `what`:
//   "press"  the pointer went down; `at`: where, in the page and on the screen, only from the page itself, not from a frame
//   "focus"  somebody stepped into a field; `mine`: right after a key or a click in this document
//   "blur", "moved"  the field was left, or the page is no longer the one in front; the page was scrolled, or its window has another size
//   "sent"   a form was sent, or is about to be: `kind` "login", "username" (a first step) or "new", `username`, `password`, `by` "submit", "button" or "enter"; `own`: the password was typed here
//            by hand since this listener is there, in a field that was empty at the start; `origin`, `around`: of the frame, and of those around it
// Read when the button goes DOWN: a page may empty the field in its own handler, or be gone by the time it is up.
function listen() {
  const { document, location, performance, setTimeout, Node, Element, HTMLInputElement, HTMLFormElement } = globalThis;
  const NEAR_MS = 1_000, SCROLL_MS = 120, LONGEST = 1_024;
  const top = globalThis.parent === globalThis.self, stop = new AbortController();
  let queue = [], tell = null, over = false, near = -NEAR_MS, moving = false;
  const say = (m) => { queue.push(m); tell?.(); };
  globalThis.cbaseNext = () => new Promise((heard) => {
    const go = () => { const all = queue; queue = []; heard(over ? null : all); };
    if (over || queue.length) go(); else tell = () => { tell = null; queueMicrotask(go); };
  });
  let went = null; // the password field of the form that was sent last
  globalThis.cbaseHolds = () => Boolean(went?.isConnected);
  globalThis.cbaseStop = () => { stop.abort(); over = true; queue = []; went = null; tell?.(); };
  const on = (type, fn) => globalThis.addEventListener(type, (e) => { try { fn(e); } catch { /* the page may have put anything there */ } }, { capture: true, passive: true, signal: stop.signal });
  const isField = (el) => el instanceof HTMLInputElement && /^(text|email|tel|number|url|password)$/.test(el.type);
  const elements = () => {
    const all = [];
    const walk = (root) => { for (const el of root.querySelectorAll("*")) { if (all.length >= 400) return; if (/^(input|button)$/.test(el.localName) || Element.prototype.getAttribute.call(el, "role") === "button") all.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
    walk(document);
    return all;
  };
  // What stood in a field when this began is nobody's of whom it is known here: an agent's perhaps.
  const typed = new WeakSet(), secret = new WeakSet(), foreign = new WeakSet(elements().filter((el) => isField(el) && el.value));
  const focused = () => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return el; };

  function sent(el, by) {
    const els = elements(), i = els.indexOf(el);
    if (i < 0) return;
    const facts = inPage("read", { hit: false }, ...els), { form } = facts.fields[i];
    facts.fields.forEach((f, n) => { if (secret.has(els[n])) f.type = "password"; }); // shown in clear just now
    const login = chooseForm(facts), fits = login.kind && login.kind !== "code" && login.form === form, fresh = fits ? null : chooseNew(facts, { form });
    const chosen = fits ? login : fresh && { ...fresh, kind: "new", password: fresh.fresh };
    if (!chosen || (by === "button" && i !== chosen.button)) return;
    const value = (n) => (n === null ? "" : String(els[n].value));
    const username = value(chosen.username).trim(), password = value(chosen.password), field = chosen.password === null ? null : els[chosen.password];
    if ((!username && !password) || username.length > LONGEST || password.length > LONGEST) return;
    went = field;
    say({ what: "sent", by, kind: chosen.kind, username, password, own: field !== null && typed.has(field) && !foreign.has(field), origin: facts.origin, around: [...(location.ancestorOrigins || [])] });
  }

  on("pointerdown", (e) => {
    if (!e.isTrusted) return;
    near = performance.now();
    say({ what: "press", at: top ? { x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY } : null });
    const button = e.composedPath().find((n) => n instanceof Element && (/^button$/.test(n.localName) || (n instanceof HTMLInputElement && /^(submit|image|button)$/.test(n.type)) || Element.prototype.getAttribute.call(n, "role") === "button"));
    if (button) sent(button, "button");
  });
  on("click", (e) => { const [el] = e.composedPath(); if (e.isTrusted && isField(el) && focused() === el) say({ what: "focus", mine: true }); }); // it had the focus already
  on("keydown", (e) => {
    if (!e.isTrusted) return;
    near = performance.now();
    const [el] = e.composedPath();
    if (e.key === "Enter" && isField(el)) sent(el, "enter");
  });
  on("input", (e) => {
    const [el] = e.composedPath();
    if (!isField(el)) return;
    if (el.type === "password") secret.add(el);
    if (!e.isTrusted) return;
    typed.add(el);
    if (!el.value) foreign.delete(el);
  });
  on("submit", (e) => { const form = e.composedPath()[0], el = form instanceof HTMLFormElement && [...form.elements].find(isField); if (el) sent(el, "submit"); });
  on("focusin", (e) => { if (isField(e.composedPath()[0])) say({ what: "focus", mine: performance.now() - near < NEAR_MS }); });
  const left = () => { setTimeout(() => { if (!isField(focused()) || !document.hasFocus()) say({ what: "blur" }); }, 0); };
  on("focusout", left);
  on("blur", (e) => { if (e.target === globalThis.self) left(); });
  on("visibilitychange", () => { if (document.visibilityState === "hidden") say({ what: "blur" }); });
  const moved = () => { if (moving || !/^(input|iframe)$/.test(focused()?.localName)) return; moving = true; setTimeout(() => { moving = false; say({ what: "moved" }); }, SCROLL_MS); };
  on("scroll", moved);
  on("resize", moved);
  if (document.hasFocus() && isField(focused())) say({ what: "focus", mine: false }); // the page has put it there meanwhile
}

/**
 * Does the page of these facts still want something: an empty field anybody can see, or a choice nobody has made, with a way to send it? Only a search does
 * not count. → "" nothing; "more": it asks for a code, a number to call, the answer to a question, another password, a confirmation, so whoever has just signed in may
 * not be through yet; "must": a code, a password, an answer about security, which nobody asks who is in; "any": something else, as on the first page of many a program.
 */
export function openQuestion(facts) {
  const seen = facts.fields.filter((f) => f.kind === "input" && !f.hidden && !f.off && !f.fixed);
  const sends = (f) => f.form !== null || facts.fields.some((b) => b.kind === "button" && !b.hidden && b.form === null);
  const choices = seen.filter((f) => f.type === "radio");
  const open = choices.filter((f) => sends(f) && !choices.some((c) => c.form === f.form && c.filled));
  open.push(...seen.filter((f) => (TEXT.includes(f.type) || f.type === "password") && !f.filled && f.role !== "searchbox" && !has("find", `${about(f)} ${f.form === null ? "" : facts.forms[f.form].words}`) && sends(f)));
  if (!open.length) return "";
  return open.some(mustHave) ? "must" : open.some(wantsMore) ? "more" : "any";
}
function mustHave(f) {
  const all = `${about(f)} ${f.near || ""}`;
  return f.type === "password" || f.max === 1 || f.tokens.some((t) => /^(one-time-code|new-password)/.test(t)) || has("strictly", all) || (!has("notCode", all) && (has("code", all) || has("bareCode", all)));
}
function wantsMore(f) {
  const all = `${about(f)} ${f.near || ""}`;
  return f.type === "tel" || f.tokens.some((t) => /^tel/.test(t)) || /\?\s*\*?$/.test(f.label) || has("further", all);
}

// The button that sends it: the only one, the one that says so, or none (then the form is sent as with the Enter key).
function theButton(buttons, form) {
  const free = buttons.filter((b) => !has("elsewhere", b.text) || /^(log|sign).?in$/.test(b.text));
  const sending = form === null ? [] : free.filter((b) => b.type === "submit" || b.type === "image");
  if (sending.length === 1) return sending[0].i;
  const pool = sending.length ? sending : free;
  for (const words of ["signIn", "onward"]) {
    const says = pool.filter((b) => has(words, b.text));
    if (says.length === 1 || (says.length && sending.length)) return says[0].i;
  }
  return sending[0]?.i ?? null;
}

/** Where a chosen form goes, from the facts: `{ method, action, elsewhere }` (method null: none is written down; `elsewhere`: into another window), null without a form. */
export const sentWith = (facts, chosen) => (chosen.form === null ? null : (chosen.button !== null && facts.fields[chosen.button].sends) || facts.forms[chosen.form]);

/** `listen` with everything it needs, as text for a world of its own; evaluated twice in one it does nothing more. */
export const LISTEN = `(() => { if (globalThis.cbaseNext) return;
const WORDS = ${JSON.stringify(WORDS)}, TEXT = ${JSON.stringify(TEXT)}, has = ${has}, about = ${about}, isName = ${isName};
${[inPage, chooseForm, chooseNew, newAmong, theButton, listen].join("\n")}
listen(); })()`;
