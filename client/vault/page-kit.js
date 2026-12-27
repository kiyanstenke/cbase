// The small kit of the vault window. Classic scripts on one global (`V`), because a page from a file gets no module of another file.
// Everything shown goes in as text (`h` knows no HTML), and nothing here keeps a value longer than its element stands on the page.
"use strict";
const V = { holding: null };
(() => {
  const { onEvent } = window.cbaseVault;
  let texts = null;
  const page = document.getElementById("page"), sheet = document.getElementById("sheet"), bar = document.getElementById("notices");

  // ── What comes from outside ──
  // Every object of an answer is remembered as foreign. `h` takes none of them as properties of an element: a server that sends an object
  // where a name belongs would otherwise choose what the element does. (vault.js lets no such answer through; this is the second lock.)
  const foreign = new WeakSet();
  const mark = (v) => { if (v && typeof v === "object" && !foreign.has(v)) { foreign.add(v); Object.values(v).forEach(mark); } return v; };
  /** These may run beside a screen; while any other call runs, the screen stays. */
  const BESIDE = ["boot", "state", "places", "log", "request", "lock", "cancelTouch", "suggest", "check", "close"];
  let running = 0;
  async function call(action, given = {}) {
    // Whatever is asked for belongs to the account the screen was drawn for; vault.js compares it (OTHER_USER).
    const args = { userId: V.state?.user.id ?? null, ...given };
    if (BESIDE.includes(action)) return mark(await window.cbaseVault.call(action, args));
    running++;
    drawNotices();
    try { return mark(await window.cbaseVault.call(action, args)); } finally { running--; drawNotices(); }
  }

  /** The text in the language of the app. English is the key; the German pair stands in i18n-de.js.
   *  "##…" after a key tells two German ones apart and is never shown. */
  const t = (text, params = {}) => (texts?.[text] ?? text.split("##")[0]).replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m);
  /** What of a list stands on the page: `x && …` leaves null or false, which the browser would write out as words. */
  const real = (children) => children.flat(4).filter((c) => c !== null && c !== undefined && c !== false && c !== "");
  const put = (box, ...children) => box.replaceChildren(...real(children));
  function h(tag, given = {}, ...children) {
    const [name, ...classes] = tag.split("."), e = document.createElement(name || "div");
    if (classes.length) e.className = classes.join(" ");
    const own = given && typeof given === "object" && !(given instanceof Node) && !Array.isArray(given);
    if (own && foreign.has(given)) throw new TypeError("an answer is no set of properties");
    const props = own ? given : (children.unshift(given), {});
    for (const [k, v] of Object.entries(props)) if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k in e) e[k] = v; else e.setAttribute(k, v);
    e.append(...real(children));
    return e;
  }
  const button = (kind, text, onclick, more = {}) => h(`button${kind ? `.${kind}` : ""}`, { type: "button", onclick, ...more }, text);
  const hint = (kind, ...content) => h(`div.hint.${kind}`, kind === "bad" ? { role: "alert" } : {}, content.map((c) => (typeof c === "string" ? h("p", c) : c)));
  const field = (label, input, below = null) => h("label.field", label, input, below && h("span", below));
  const passwordField = (more = {}) => h("input", { type: "password", autocomplete: "off", spellcheck: false, ...more });
  const tick = (label, checked, onchange, below = null, more = {}) => h("label.tick", h("input", { type: "checkbox", checked, onchange: (e) => onchange?.(e.target.checked), ...more }), h("span.tight", h("span", label), below && h("span.dim.small", below)));

  /** Puts what an attempt came to where it belongs, and brings it into view: each time, a second one of the same words included. */
  const tell = (box, ...content) => { put(box, ...content); box.scrollIntoView({ block: "nearest" }); };

  // ── Screens ──
  // A screen the page of the server asked for (`unasked`) puts no cursor anywhere, and for a moment no Enter counts: it can come up under the
  // hand of somebody who is typing elsewhere. The first click of the person ends that.
  const ENTER_MS = 1_000;
  let unasked = false, drawn = 0;
  document.addEventListener("keydown", (e) => { if (unasked && (e.key === "Enter" || e.key === " ") && performance.now() - drawn < ENTER_MS) { e.preventDefault(); e.stopPropagation(); } }, true);
  document.addEventListener("click", () => { unasked = false; }, true);
  const focusIn = (box, wanted) => {
    if (unasked) document.activeElement?.blur?.(); else box.querySelector(wanted)?.focus();
  };
  /** One screen. The old one goes with every value that stood on it. `leave` runs when the next comes. */
  let leave = null;
  function show(content, onleave = null) {
    dropWaiting(); // they belong to the screen that goes
    leave?.();
    leave = onleave;
    V.onlock = V.dirty = V.reading = null; // the new screen says itself what it does on a lock, whether something would be lost with it, and whether somebody has to read it
    put(page, content);
    drawn = performance.now();
    window.scrollTo(0, 0);
    focusIn(page, "[data-first], input:not([type=checkbox]):not([type=radio])");
  }
  /** While an order is on its way the screen it came from takes nothing: what somebody typed there now would be lost, and whoever left would
   *  find its answer on another screen. A sheet over it and the red button of the window still work. */
  let orders = 0;
  async function ordered(run) {
    const at = document.activeElement;
    orders++;
    page.inert = true;
    try { return await run(); } finally {
      if (!--orders) {
        page.inert = false;
        if (!unasked && document.activeElement === document.body && at?.isConnected && page.contains(at)) at.focus();
      }
    }
  }
  /** A sheet over the screen; resolves with what `close(value)` got, `null` for Escape or when the screen goes. `ended` runs in every case.
   *  One that comes while another is open waits until that one is closed: it never lies over what somebody reads or types there. */
  let endSheet = null, waiting = [];
  function ask(build, ended = null) {
    return new Promise((resolve) => {
      const open = () => {
        const end = (value) => {
          if (endSheet !== end) return;
          endSheet = null;
          if (sheet.open) sheet.close();
          put(sheet);
          drawNotices();
          ended?.();
          resolve(value);
          if (!endSheet) waiting.shift()?.open();
        };
        endSheet = end;
        put(sheet, build((value = null) => end(value)));
        if (endSheet !== end) return; // answered while it was built
        sheet.showModal();
        drawNotices();
        focusIn(sheet, "[data-first], input");
      };
      if (endSheet) waiting.push({ open, drop() { ended?.(); resolve(null); } }); else open();
    });
  }
  const dropWaiting = () => { for (const w of waiting.splice(0)) w.drop(); };
  // The event comes late: by then another sheet can stand there, and that one is open.
  sheet.addEventListener("close", () => { if (!sheet.open) endSheet?.(null); });
  const closeSheet = () => { dropWaiting(); endSheet?.(null); };

  // ── What waits beside the screen ──
  const written = () => [...document.querySelectorAll("textarea, input:not([type=checkbox]):not([type=radio]):not([type=search])")].some((e) => e.value !== "");
  /** Whether a person is in the middle of something: a field holds something, a sheet is open, a call runs, or there is something to read (`V.reading`: closing does not ask about it). Then nothing
   *  takes the screen. */
  const occupied = () => running > 0 || sheet.open || V.reading || !!V.dirty?.() || !!V.holding || written();
  const notices = new Map(); // key → { text, go }
  function drawNotices() {
    put(bar, [...notices].map(([key, { text, go }]) => h("div.line", h("span.grow", text), button("plain", t("Show"), async () => {
      closeSheet();
      if ((V.dirty?.() || V.holding || written()) && !(await leaves())) return;
      if (running > 0 || !notices.delete(key)) return;
      V.holding?.(); // a typed login that waited for its yes: this was the no
      drawNotices();
      go();
    }, { disabled: running > 0 }))));
    (sheet.open ? sheet : document.body).append(bar); // beside an open sheet nothing can be clicked
  }
  const leaves = () => ask((done) => h("div.stack", h("h2", t("An agent waits for you")), h("p", t("Leave this page? What you have not saved or read yet is lost.")),
    h("div.line.right", button("", t("Stay"), () => done()), button("main", t("Leave"), () => done(true)))));
  const notify = (key, text, go) => { notices.set(key, { text, go }); drawNotices(); };
  const forgetNotice = (key) => { if (notices.delete(key)) drawNotices(); };

  /** A form whose button waits for the answer. `submit` returns a failed answer to show, or nothing when it moved on. */
  function form(content, label, submit, { cancel = null, kind = "main", busy = null } = {}) {
    const problem = h("div.stack");
    const go = h(`button.${kind}`, { type: "submit" }, label);
    const f = h("form.stack", {
      onsubmit: async (e) => {
        e.preventDefault();
        if (go.disabled) return;
        go.disabled = true;
        if (busy) go.textContent = busy;
        put(problem);
        const r = await submit();
        go.disabled = false;
        go.textContent = label;
        if (r && r.ok === false) put(problem, hint("bad", errorText(r)));
        f.querySelector(".hint.bad")?.scrollIntoView({ block: "nearest" });
      },
    }, content, problem, h("div.line.right", cancel && button("", t("Cancel"), cancel), go));
    return f;
  }

  const RULE = (r) => ({
    short: t("The password needs at least 14 characters."),
    minimum: t("The password needs at least 8 characters."),
    name: t("The password contains your user name or the name of the server."),
    common: t("Many people use this password. Choose another one."),
    weak: t("This password is easy to guess: it repeats itself or consists of common words. Make it longer or take the suggestion."),
    form: t("The password contains characters that cannot be typed, or it is too long."),
  })[r.fault] ?? t("This password is not possible.");
  /** What went wrong, in a sentence a person can act on. */
  const errorText = (r) => (r.code === "RULE" ? RULE(r) : r.code === "NO_FORM" ? V.notFilled(r.status, r.detail, r.human) : ({
    OFFLINE: t("The server does not answer. Check your connection and try again."),
    UNKNOWN: t("The server did not answer. Nobody knows whether the change arrived: look at it before you try again."),
    TOO_WEAK: t("This password is too easy to guess for the vault. Change your password first."),
    SERVER: t("The server answered in a way this app does not understand."),
    WRONG: t("User name or password is wrong."),
    PROOF: t("The password is wrong."),
    LAST_ADMIN: t("You are the last active administrator. Make someone else one first, then delete your account."),
    CURRENT: t("The current password is wrong."),
    BRAKE: t("Too many attempts. Wait a few minutes."),
    KDF: t("The server asks for a sign-in that would weaken your password. Nothing was sent."),
    SIGNED_OUT: t("You are no longer signed in. Sign in, then try once more."),
    OTHER_USER: t("Another account is signed in. Nothing was sent. Sign in with the former one, or close this window."),
    OTHER_NAME: t("The server names another account than {name}, which you signed in with at this Mac. Nothing is shown of it. Sign in again.", { name: r.name }),
    TROUBLE: t("The server shows an older or another vault. Close this window and open it again."),
    LOCKED: t("The vault was locked in the meantime. Try once more."),
    SAME: t("This is your current password. Choose a new one."),
    SIGN_IN_NEW: t("Your password is changed. Sign in with the new one."),
    DOWNGRADE: t("This server suddenly wants your readable password, although it has been doing without for a while. It was not sent. Ask the person who runs the server what happened."),
    SIGN_IN_AGAIN: t("Sign out and in again first, then try once more."),
    NEW_PASSWORD: t("The server or an administrator knew this password. Choose a password of your own first."),
    UNSURE: t("The server did not answer. Your new password may already apply: try it at the next sign-in first, then the old one."),
    CANCELLED: t("Cancelled."),
    TOUCH_OFF: t("Touch ID is not available right now. Use your password."),
    TOUCH_LOCKED: t("Touch ID is locked after too many attempts. Use your password."),
    FINGERS: t("The fingerprints of this Mac have changed. Open the vault with your password once, then you can switch Touch ID on again."),
    REMOVED: t("This Mac was taken out of the vault, or the vault has a new key. Use your password."),
    NO_PASSWORD_WAY: t("The server cannot hand out the way in by password right now. Open the vault on a device with Touch ID or Face ID."),
    UNREADABLE: t("This cannot be opened. The server returned something else than was stored."),
    KEY_GEN: t("The vault got a new key on another device. Open it again."),
    VAULT_KEY: t("The server cannot keep this at the moment: a key file is missing there. Tell the person who runs it."),
    FULL: t("The vault is full."),
    ASIDE_FULL: t("There are too many suggested passwords nobody confirmed. Discard some under Logins, More."),
    SHORT_PASSWORDS: t("This website takes only short passwords. cbase suggests none that is shorter than 12 characters."),
    TOO_LARGE: t("This login is too large. Shorten the note."),
    NOT_FOUND: t("This is no longer there."),
    SITE: r.site ? t("“{site}” is not a website address.", { site: r.site }) : t("Enter the website."),
    TOO_MANY: t("At most {limit} websites per login.", { limit: r.limit }),
    EMPTY: t("Something is missing."),
    NO_NAME: t("The website asks for a user name. Enter it as well."),
    STANDING_HTTP: t("A standing permission needs a website over https."),
    BUSY: t("Somebody is answering this sign-in right now."),
    NEEDS_PASSWORD: t("The vault is locked. Enter your password as well."),
    NO_SECRET: t("Enter a password or a one-time code."),
    TOTP: t("This is neither a setup key nor an otpauth address."),
    PASSWORD_FORM: t("The password contains characters that cannot be typed, or it is too long."),
    NOTE_FORM: t("The note is too long or contains characters that cannot be typed."),
    COPY: t("Copying did not work."),
    FILE: t("The file could not be written."),
    NAME: t("This is not your user name."),
    OTHER_SITE: t("This login belongs to another website. Nothing was sent."),
    LAST_PLACE: t("This login is allowed nowhere else. Open it to choose another place, or delete it."),
    MANY_PLACES: t("A login can be allowed in at most {n} places.", { n: r.limit }),
    REV: t("This was changed on another device in the meantime. Look at it again."),
    NO_VAULT: t("There is no vault any more. It was deleted on another device."),
    VAULT_EXISTS: t("Your vault is already set up."),
    VAULT_REWRAP: t("Your vault was set up in the meantime. Open it, then try once more."),
    CHANGED: t("The page has changed in the meantime. Look at the request again."),
    MEMORY: t("This Mac cannot read its notes. Close this window and open it again."),
    OLD_APP: t("This server no longer works with this version of the app. Update the app."),
    OLD_SERVER: t("This server has no vault yet"),
    BODY: t("The server did not accept this input."),
    ORIGIN: t("The server does not know this address as its own. Tell the person who runs it."),
    HTTPS: t("This server only works over https."),
    ENTRY: t("This login no longer fits the request. Look at it again."),
    MOVED: t("The page has changed in the meantime, so nothing was filled in. Click the field in the browser again."),
    REFUSED_THERE: t("The page did not take what was filled in. Type it in yourself, or copy it from the vault."),
    FORM_GONE: t("This form no longer waits. Click the field in the browser again."),
    GRANT_GONE: t("That took too long. Please confirm once more."),
    REQUEST_GONE: t("This sign-in is no longer waiting."),
    BACKEND: t("Your environment does not answer. Try again in a moment."),
    TYPED_GONE: t("What you typed is no longer there. It is kept for ten minutes at most, and only for the account that typed it."),
    DRAFT_GONE: t("What was read is no longer there. It is kept for ten minutes at most. Start the import once more."),
    FILE_LARGE: t("This file is too large for a list of logins."),
    FILE_READ: t("The file cannot be read."),
    FILE_FORM: t("This is not a text file. Export the logins as CSV."),
    FILE_BROKEN: t("The quotation marks in this file do not fit together, from line {n} on: logins behind it would be lost. Nothing was imported. Export the file again.", { n: r.line }),
    FILE_EMPTY: t("There is nothing in this file."),
    NO_LOGINS_THERE: t("There are no passwords in this profile."),
    NO_SIGNINS_THERE: t("You are signed in nowhere in this profile, or not in a way that can be taken over."),
    NO_IMPORTS: t("This server cannot take over sign-ins yet. Ask the person who runs it to update it."),
    SCOPE: t("This place no longer exists."),
    HOST: t("The server does not know its own address, so it cannot leave out its own sign-in. Tell the person who runs it."),
    STOCK: t("The sign-ins kept in your container cannot be opened right now. Try again in a moment."),
    OVER: t("The import took too long. Start it once more."),
    BROWSER_DENIED: t("macOS did not let cbase read the data of the browser."),
    BROWSER_BUSY: t("The browser is writing its data right now. Close it, then try once more."),
    BROWSER_UNREADABLE: t("The data of this browser cannot be read: it is damaged, or in a form this app does not know yet."),
    BROWSER_NO_KEY: t("The key of the browser could not be read, so its data stays closed. Open the browser once, then try again."),
    BROWSER_NOT_CONFIRMED: t("Touch ID or the password of this Mac did not confirm it, so the data of the browser stays closed. Try again. A Mac without a password needs one first."),
    BROWSER_CANCELLED: t("Cancelled. Nothing was imported."),
    REPLACES: t("The vault already has a login with this user name. It gets the new password."),
  })[r.code] ?? t("That did not work. Try again."));

  const when = (at) => new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" }).format(at);
  const day = (at) => new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium" }).format(at);
  /** A website, always as a whole, with its end set apart: that says whose it is. Two labels are enough for it; under a suffix like "co.uk" that
   *  looks odd, and the whole name stands there anyway. */
  const site = (origin) => {
    const [, scheme, host, rest] = /^((?:http:\/\/)?)(\[[^\]]*\]|[^:/]*)(.*)$/.exec(hostOf(origin)), labels = host.split(".");
    const cut = labels.length < 3 || /^[\d.]+$|^\[/.test(host) ? 0 : labels.length - 2;
    return h("span.host", scheme + labels.slice(0, cut).map((l) => `${l}.`).join(""), h("b", labels.slice(cut).join(".")), rest);
  };
  const hostOf = (origin) => { try { const u = new URL(origin); return u.protocol === "https:" ? u.host : u.origin; } catch { return origin; } };

  Object.assign(V, {
    ordered, busy: () => orders > 0, tell, t, h, put, call, onEvent, button, hint, field, passwordField, tick, show, ask, closeSheet, form, errorText, when, day, hostOf, site,
    occupied, notify, forgetNotice, waits: () => notices.size > 0, unasked: () => { unasked = true; }, speak(lang, table) { document.documentElement.lang = lang; texts = table; },
  });
})();
