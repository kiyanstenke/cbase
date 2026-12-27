// The page "confirm": an agent waits for a sign-in, or the person has begun one themselves at a field of a streamed browser (`purpose` "human"): then nobody waits, and with the one login there is
// the question for the finger comes at once. Large stands the website the gateway names; what an agent writes stands in a block of its own. One login chosen by the person, or typed for a website the vault does not know. What became of it comes as an event.
"use strict";
(() => {
  const { t, h, put, call, button, hint, field, passwordField, tick, show, form } = V;
  const close = () => call("close");
  let shown = null; // the request on the screen, with the grant it stands for: every answer names both
  let unanswered = null; // the request that waits for the person on this screen, from its opening to the answer
  let held = null; // the request whose typed login the save screen stands for
  let straight = false; // the click at the field was the choice: the finger is asked for once without another one
  let asked = 0; // openings so far: the answer to an earlier one draws nothing
  // Request → `{ scopes }`: what the person ticked for saving what they typed. The values themselves are in the main process.
  const wishes = new Map();

  V.confirm = (id) => {
    const mine = ++asked, again = () => V.confirm(id);
    // The former request goes before the next one is asked for: nobody can answer what no longer waits.
    shown = null;
    unanswered = id;
    show(h("div.stack.center", h("h1", t("One moment…"))));
    // An account without a vault can answer too: by typing.
    V.load(async () => {
      const r = await call("request", { id });
      if (mine !== asked) return;
      if (r.ok) { shown = { id, ...r.request }; straight = shown.purpose === "human"; choose(); } else if (["REQUEST_GONE", "NOT_FOUND"].includes(r.code)) over(t("No longer waiting"), t("This sign-in was answered or called off in the meantime."));
      else if (["NO_FORM", "BUSY"].includes(r.code)) over(t("Not possible right now"), V.errorText(r), button("plain", t("Try again"), again));
      else V.blocked(r, again);
    });
  };
  /** Another page takes the window. → the request that still waited here for an answer, or null: whoever takes its screen puts it on the bar. */
  V.noRequest = () => { const waited = unanswered; asked++; shown = unanswered = null; return waited; };
  V.showsRequest = (id) => shown?.id === id;
  const over = (title, text, ...actions) => { unanswered = null; show(h("div.stack.center", h("h1", title), text && h("p.dim", text), h("div.line", actions, button("main", t("Close"), close)))); };
  const on = () => ({ requestId: shown.id, grantId: shown.grantId });

  /** The button to say no. "Declined" is true only when the server took it: anything else is said, and the request stays. */
  const decline = () => {
    const problem = h("div"), b = button(shown.purpose === "human" ? "" : "danger", shown.purpose === "human" ? t("Cancel") : t("Decline"), async () => {
      put(problem);
      b.disabled = true;
      const r = await V.signedIn(() => call("decline", on()));
      b.disabled = false;
      if (r.ok) V.finish(shown?.purpose === "human" ? t("Nothing was filled in") : t("Declined")); else if (r.code === "REQUEST_GONE") V.finish(t("No longer waiting")); else if (r.code === "CHANGED") failed(r); else if (!r.quiet) V.tell(problem, hint("bad", V.errorText(r)));
    });
    return { b, problem };
  };
  /** Named is what one approval gives away, by the fields of the request and not by its purpose. */
  const gives = ({ purpose, fields }) => {
    const human = purpose === "human";
    if (fields.includes("new-password")) return t("A new password for this website:");
    if (fields.includes("code")) return human ? t("Fill in a one-time code on this website:") : t("An agent needs a one-time code for:");
    if (!fields.includes("password")) return human ? t("Fill in a user name on this website:") : t("An agent wants to enter a user name on:");
    return human ? t("Fill in on this website:") : t("An agent wants to sign in to:");
  };
  function heading() {
    const q = shown;
    return [h("div.tight", h("p.dim", gives(q)), h("div.site", V.site(q.site.origin)),
      q.site.readable && h("p.dim", t("shown as {name}", { name: q.site.readable }))),
    q.site.readable && hint("warn", t("This address contains letters of another alphabet and can look like a website you know. Check it.")),
    q.site.unprotected && hint("warn", t("The connection to this website is not encrypted.")),
    q.top && hint("warn", t("The form stands inside a page of {host}.", { host: q.top.host })),
    // In a block of its own: no mark in its words can end it and go on as cbase.
    q.reason && h("div.said", h("p.dim.small", t("The agent writes:")), h("p", q.reason))];
  }
  /** After a failed answer: shows the request as it is now, with the reason. */
  const failed = (r) => {
    if (r.quiet) { choose(); return; }
    if (r.code === "CHANGED") { shown = { ...r.request }; choose(V.errorText(r)); return; }
    if (r.code === "REQUEST_GONE") { over(t("No longer waiting"), t("This sign-in was answered or called off in the meantime.")); return; }
    if (r.code === "TROUBLE") { V.trouble(r.trouble, () => V.confirm(shown.id)); return; }
    choose(V.errorText({ ...r, human: shown.purpose === "human" }));
  };

  const called = (c) => c.username || t("no user name");
  function choose(problem = null) {
    const q = shown, s = V.state, login = () => q.candidates.find((c) => c.id === chosen);
    if (q.fields.includes("new-password")) { fresh(problem); return; }
    if (!q.candidates.length) { type(problem); return; }
    let chosen = q.candidates.length === 1 ? q.candidates[0].id : null;
    const go = button("main", s.touch === "on" ? t("Confirm with Touch ID") : t("Confirm"), () => { if (s.touch === "on") byTouch(); else byPassword(); }, { disabled: !chosen });
    const row = (c) => h("label.row", h("input", { type: "radio", name: "login", checked: c.id === chosen, onchange: () => { chosen = c.id; go.disabled = false; } }),
      h("span.grow.full", h("div", called(c)), c.refused === (q.fields.includes("code") ? "code" : "login") && h("div.dim.small", c.refused === "code" ? t("The website refused the code last time.") : t("The website refused this password last time."))));
    const byTouch = async () => {
      show([heading(), h("p", called(login())), h("p.end", t("Confirm with Touch ID.")), h("div.line.right", button("", t("Cancel"), () => call("cancelTouch")), button("plain", t("Use password"), async () => { asking = false; await call("cancelTouch"); byPassword(); }))]);
      let asking = true;
      const r = await V.signedIn(() => call("approve", { ...on(), entryId: chosen, username: login().username }), { cancel: true });
      if (r.ok) { sent(); return; }
      if (!asking) return;
      if (r.code === "CANCELLED") { choose(); return; }
      if (["TOUCH_OFF", "TOUCH_LOCKED", "FINGERS", "REMOVED"].includes(r.code)) { byPassword(V.errorText(r)); return; }
      failed(r);
    };
    const byPassword = (why = null) => {
      const password = passwordField({ "data-first": "" });
      let running = false, left = false; // cancelled while the answer is on its way: it must open nothing for the next choice
      show([heading(), h("p", called(login())), why && hint("bad", why), s.password === "former" && hint("note", t("An administrator set a new password for you. The vault still opens with the one you had before.")),
        form(field(t("Your cbase password, to open the vault"), password), t("Confirm"), async () => {
          if (!password.value) return { ok: false, code: "EMPTY" };
          running = true;
          const r = await V.signedIn(() => call("approve", { ...on(), entryId: chosen, username: login().username, password: password.value }), { cancel: true });
          running = false;
          if (r.ok) sent(); else if (left) return null; else if (["PROOF", "BRAKE", "NO_PASSWORD_WAY", "KDF", "OFFLINE", "SERVER", "BACKEND", "BUSY", "NO_FORM"].includes(r.code)) return r; else if (r.quiet) return null; else failed(r);
          return null;
        }, { cancel: () => { left = true; if (running) call("cancelTouch"); choose(); }, busy: t("Confirming…") })]);
    };
    const no = decline();
    show([heading(), problem && hint("bad", problem), h("h2", q.candidates.length > 1 ? t("Which login?") : t("With this login")), h("div.card", q.candidates.map(row)),
      h("div", button("link", t("Type in another one"), () => type())),
      no.problem, h("div.line.end", no.b, h("span.grow"), go)]);
    // Whatever the person should read first keeps the button.
    const plain = q.candidates.length === 1 && !q.candidates[0].refused && s.touch === "on" && !problem && !q.top && !q.site.readable && !q.site.unprotected;
    if (straight && plain) { straight = false; byTouch(); }
  }

  /** A new password into the form: made and set aside in the main process, and never shown here. */
  function fresh(problem = null) {
    const q = shown, s = V.state, no = decline();
    const about = [heading(), h("p", t("cbase makes one, keeps it in the vault and fills it in. You send the form yourself."))];
    if (q.short) { show([about, hint("warn", V.errorText({ code: "SHORT_PASSWORDS" })), no.problem, h("div.line.right.end", no.b)]); return; }
    const byTouch = async () => {
      let asking = true;
      show([about, h("p.end", t("Confirm with Touch ID.")), h("div.line.right", button("", t("Cancel"), () => call("cancelTouch")), button("plain", t("Use password"), async () => { asking = false; await call("cancelTouch"); byPassword(); }))]);
      const r = await V.signedIn(() => call("approveFresh", on()), { cancel: true });
      if (r.ok) sent(); else if (asking) { if (r.code === "CANCELLED") fresh(); else if (["TOUCH_OFF", "TOUCH_LOCKED", "FINGERS", "REMOVED"].includes(r.code)) byPassword(V.errorText(r)); else failed(r); }
    };
    const byPassword = (why = null) => {
      const password = passwordField({ "data-first": "" });
      let running = false, left = false;
      show([about, why && hint("bad", why), s.password === "former" && hint("note", t("An administrator set a new password for you. The vault still opens with the one you had before.")),
        form(field(t("Your cbase password, to open the vault"), password), t("Suggest"), async () => {
          if (!password.value) return { ok: false, code: "EMPTY" };
          running = true;
          const r = await V.signedIn(() => call("approveFresh", { ...on(), password: password.value }), { cancel: true });
          running = false;
          if (r.ok) sent(); else if (left || r.quiet) return null; else if (["PROOF", "BRAKE", "NO_PASSWORD_WAY", "KDF", "OFFLINE", "SERVER", "BACKEND", "BUSY", "ASIDE_FULL"].includes(r.code)) return r; else failed(r);
          return null;
        }, { cancel: () => { left = true; if (running) call("cancelTouch"); fresh(); }, busy: t("Confirming…") })]);
    };
    const go = button("main", s.touch === "on" ? t("Confirm with Touch ID") : t("Suggest"), () => { if (s.touch === "on") byTouch(); else byPassword(); });
    show([about, problem && hint("bad", problem), no.problem, h("div.line.end", no.b, h("span.grow"), go)]);
    if (straight && !problem && !q.top && !q.site.readable && !q.site.unprotected && s.touch === "on") { straight = false; byTouch(); }
  }

  /** `given`: what the person already typed for exactly this website. */
  function type(problem = null, given = {}) {
    const q = shown, s = V.state, code = q.fields.includes("code"), asks = (f) => q.fields.includes(f);
    const username = h("input", { autocomplete: "off", spellcheck: false, value: given.username ?? "", "data-first": "" }), password = passwordField({ value: given.password ?? "" }), digits = h("input.mono", { autocomplete: "off", inputMode: "numeric", value: given.code ?? "", "data-first": "" });
    const project = q.projectId ? { kind: "project", id: q.projectId } : q.workspaceId ? { kind: "workspace", id: q.workspaceId } : { kind: "all", id: "" };
    const where = h("div"), missing = h("div");
    let picker = null, keeps = false;
    const keep = (yes) => {
      keeps = yes;
      if (!yes) { put(where); return; }
      picker ??= V.scopePicker([project]);
      put(where, h("div.stack", h("h2", t("Allowed in")), picker.box));
    };
    if (given.keep) keep(true);
    const no = decline();
    show([heading(), problem && hint("bad", problem),
      !code && !q.candidates.length && s.exists && h("p.dim", t("The vault has no login for this website.")),
      form([asks("username") && field(t("User name"), username), asks("password") && field(t("Password for this website"), password), code && field(t("One-time code"), digits),
        !code && asks("password") && tick(t("Save in the vault"), !!given.keep, keep, s.exists ? t("After the website accepted it.") : t("After the website accepted it. You set up the vault first.")), where, missing],
      t("Sign in##fill"), async () => {
        const scopes = keeps ? picker?.read() ?? [project] : null;
        if (scopes && !scopes.length) { put(missing, hint("bad", t("Choose at least one place."))); return null; }
        const r = await V.signedIn(() => call("approveTyped", { ...on(), username: username.value, password: password.value, code: digits.value, keep: keeps }));
        if (r.code === "CHANGED") {
          // Typed values belong to the website they were typed for; for the same one they stay, and the person looks again and clicks again.
          const same = r.request.id === q.id && r.request.site.origin === q.site.origin && r.request.top?.origin === q.top?.origin;
          shown = { ...r.request };
          if (same) type(V.errorText(r), { username: username.value, password: password.value, code: digits.value, keep: keeps }); else choose(V.errorText(r));
          return null;
        }
        if (r.code === "REQUEST_GONE") { failed(r); return null; }
        if (!r.ok) return r.quiet ? null : r; // the fields stay as they are
        if (keeps) wishes.set(q.id, { scopes });
        sent();
        return null;
      }, { busy: t("Sending…") }),
      no.problem, h("div.line.end", no.b, q.candidates.length > 0 && button("", t("Back to the logins"), () => choose()))]);
    V.dirty = () => [username, password, digits].some((x) => x.value !== "");
  }

  // ── What became of it ──
  function sent() {
    unanswered = null;
    // What becomes of it is told beside the browser the person sits at.
    if (shown.purpose === "human" && !wishes.has(shown.id)) { V.finish(t("Signing in…")); return; }
    show(h("div.stack.center", h("h1", t("Signing in…")), h("p.dim", t("cbase fills in the form on {host}. You can close this window.", { host: shown.site.host })),
      wishes.has(shown.id) && h("p.dim", t("Leave it open if the login is to be saved.")), h("div.line", button("plain", t("Close"), close))));
  }
  /** The one way out: nothing is left to do here. The window goes, unless typed values still wait for their sign-in or somebody waits beside
   *  the screen. Every other button that closes asks in window.js, as the red one does. */
  V.finish = (title) => { over(title, wishes.size > 0 && t("Leave it open if the login is to be saved.")); if (!wishes.size && !V.waits()) close(); };
  V.holds = () => wishes.size > 0;
  V.dropped = ({ requestId }) => {
    wishes.delete(requestId);
    V.forgetNotice(`save ${requestId}`);
    if (held === requestId) { held = V.holding = null; V.closeSheet(); over(t("Not saved"), V.errorText({ code: "TYPED_GONE" })); }
  };
  const secondStep = () => t("The website asks for a second step, such as an approval on your phone. Do that in the browser and press “Done”.");
  /** Why nothing was filled in, and what to do about it. The words of the card in the chat, which says the same at the same moment. */
  V.notFilled = (status, detail = null, human = false) => (human ? {
    page_changed: t("The page changed before anything was filled in. Try again."),
    no_form: t("Nothing was filled in: there is no form on the page any more."),
    timeout: t("Nothing was filled in: the page did not answer in time. Try again."),
    too_long: t("Nothing was filled in: the field takes fewer characters."),
    name_missing: t("Nothing was filled in: this login has no user name, but the website asks for one. Add it to the login."),
    certificate_warning: t("Nothing was filled in: a certificate warning was clicked away in this browser. Close the browser and open it again, then try again."),
  }[status] ?? t("cbase cannot fill in this form. Type the login yourself.") : {
    page_changed: t("The page changed before anything was filled in. Try again."),
    foreign_frame: t("The form belongs to a website that does not fit the page, so nothing was filled in. You can finish it in the browser."),
    ambiguous: t("There is more than one form on the page, so nothing was filled in. You can finish it in the browser."),
    unsupported: t("cbase cannot fill in this form. You can finish it in the browser."),
    no_form: t("There is no sign-in form on the page any more. Look in the browser: if you are signed in there, press “Done”."),
    timeout: t("The page did not answer in time. Try again, or finish it in the browser."),
    name_missing: t("Nothing was filled in: this login has no user name, but the website asks for one. Add it to the login, or finish it in the browser."),
    too_long: detail ? t("Nothing was filled in: the field takes only {n} characters. Try again with something shorter, or finish it in the browser.", { n: detail })
      : t("Nothing was filled in: the field takes fewer characters. Try again with something shorter, or finish it in the browser."),
    // Nobody is told to type the password into that browser by hand.
    certificate_warning: detail ? t("Nothing was filled in: a certificate warning for {host} was clicked away in the agent’s browser. Close that browser and open it again, then try again.", { host: detail })
      : t("Nothing was filled in: a certificate warning was clicked away in the agent’s browser. Close that browser and open it again, then try again."),
  }[status]);
  const NOT_FILLED = ["page_changed", "foreign_frame", "ambiguous", "unsupported", "no_form", "timeout", "name_missing", "too_long", "certificate_warning"];
  V.outcome = ({ requestId, outcome, detail = null, purpose, offer }) => {
    if (offer && held === offer.requestId) return; // it is being saved
    if (offer && wishes.has(offer.requestId)) {
      const go = () => save(offer, outcome === "second_step");
      if (V.occupied() || unanswered) V.notify(`save ${offer.requestId}`, t("A login can be saved"), go); else go();
      return;
    }
    const wish = wishes.has(requestId);
    if (outcome !== "code_needed") wishes.delete(requestId); // the values are dropped with a sign-in that did not work
    if (requestId !== shown?.id) return; // the window already shows the next request
    if (outcome === "signed_in") { V.finish(t("Signed in")); return; }
    if (outcome === "code_needed") {
      over(t("The website asks for a one-time code"), purpose === "human" ? t("cbase asks for it in a moment. Leave this window open, then the login is saved afterwards.") : wish ? t("The agent asks for it in a moment. Leave this window open, then the login is saved afterwards.") : t("The agent asks for it in a moment."));
      return;
    }
    const human = purpose === "human";
    const text = ((human && { rejected: t("The website refused the login."), captcha: t("The website wants to see that a person is there. Go on in the browser."), unknown: t("It is not clear whether that worked. Look at the page."),
      failed: t("The value did not arrive. Try again."), second_step: t("The website asks for a second step, such as an approval on your phone. Go on in the browser."), filled: t("It is filled in, but not sent. Go on in the browser.") }[outcome]) || {
      rejected: purpose === "code" ? t("The website refused the code.") : t("The website refused the login. It is not tried again without you."), captcha: t("The website wants to see a person. Finish the sign-in in the browser in cbase."),
      unknown: t("Nobody knows whether the sign-in worked. Look at the browser in cbase."), failed: t("The value did not arrive. Confirm once more if the agent asks again."), declined: t("The sign-in was declined."),
      second_step: secondStep(), filled: t("It is filled in, but not sent. Go on in the browser."),
    }[outcome]) ?? (NOT_FILLED.includes(outcome) ? V.notFilled(outcome, detail, human) : undefined) ?? t("The sign-in did not come about: {why}.", { why: V.outcomeText(outcome) });
    over(t("Not signed in"), text);
  };
  /** `more`: the website wants a second step, which is said here, too: this screen takes the place of the one that would. */
  /** `picker`: where the login is to be allowed is asked here, for one nobody ticked anything for before (page-keep.js). `done(title)`: where it goes on from there, else the window closes. */
  function save(offer, more = false, { picker = null, done = V.finish } = {}) {
    const { requestId } = offer, wish = wishes.get(requestId) ?? {};
    let { replaces, elsewhere } = offer; // the logins the screen speaks of, by id: a yes counts for them alone
    const displaced = V.noRequest();
    if (displaced) V.notify("request", t("An agent waits for you"), () => V.confirm(displaced));
    held = requestId;
    // From here to its end the typed login stands behind every screen, also behind the one that sets the vault up.
    const settle = () => { held = V.holding = null; wishes.delete(requestId); };
    V.holding = () => { settle(); call("dropTyped", { requestId }); };
    const end = (title) => { settle(); done(title); };
    const drop = async () => { await call("dropTyped", { requestId }); end(t("Not saved")); };
    const store = async () => {
      const scopes = picker ? picker.read() : wish.scopes;
      if (!replaces && picker && !scopes.length) { screen(t("Choose at least one place.")); return; }
      const once = () => V.standingAsked((standing) => V.opened(() => call("keepTyped", { requestId, scopes, standing, replaces, elsewhere }), "save"));
      let r = await once();
      if (held !== requestId) return; // dropped meanwhile, and said so
      if (r.code === "REV") r = await once(); // the state came along: the new password goes over what stands there now
      if (r.state) V.state = r.state;
      if (r.code === "REPLACES") { ({ replaces, elsewhere } = r); screen(); return; }
      if (r.ok && !r.permissionLost) { end(t("Saved")); return; }
      if (r.ok) { settle(); over(t("Saved"), V.permissionText(r.permissionLost)); return; }
      if (r.code === "TYPED_GONE") { settle(); over(t("Not saved"), V.errorText(r)); return; }
      screen(r.quiet ? null : V.errorText(r));
    };
    const start = () => { if (V.state.exists) store(); else V.setUp(store, { cancel: () => screen() }); };
    const screen = (why = null) => {
      show([h("h1", replaces ? t("Replace the stored password?") : offer.sure && !picker ? t("Signed in") : t("Save this login?")),
        !offer.sure && hint("warn", t("Nobody knows whether the website accepted the password.")), more && hint("note", secondStep()), why && hint("bad", why),
        h("div.card", h("div.row", h("span.grow.full", h("div", V.site(offer.site.origin)), h("div.dim.small", offer.username || t("no user name"))))),
        replaces && h("p", t("The vault already has a login with this user name. It gets the new password.")), replaces && !!V.state.aside && h("p.dim", t("The one it had is kept for 30 days.")),
        elsewhere && h("p", V.state.entries.find((e) => e.id === elsewhere)?.scopes.length === 0 ? t("The vault has a login with this user name that is allowed nowhere. It stays as it is, and this one is added.")
          : t("The vault has a login with this user name that is allowed in other places. It stays as it is, and this one is added.")),
        !replaces && picker && !offer.username && h("p", t("The form named no user name, so this login has none. Where a website asks for one, add it to the login under Logins.")),
        !replaces && picker && h("div.stack", h("h2", t("Which agents may ask for it?")), picker.box),
        !V.state.exists && h("p", t("To save it you set up your vault first.")),
        h("div.line.right.end", button("", t("Do not save"), drop), button("main", replaces ? t("Replace") : V.state.exists ? t("Save in the vault") : t("Set up the vault"), start))]);
      V.dirty = () => true; // the only place where the typed login still is
    };
    screen();
    // Ticked before and accepted by the website: that was the yes. Only opening the vault is left to do. It was no yes to losing a stored one,
    // nor to a second one of the same name.
    if (offer.sure && !picker && !replaces && !elsewhere && V.state.exists) store();
  }
  V.save = save;
})();
