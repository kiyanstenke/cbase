// Everything around the password: signing in, setting the vault up, opening it, a new password. And the screens for what can be wrong
// before any of it: no connection, an older server, a server whose vault is an earlier one.
"use strict";
(() => {
  const { t, h, put, call, button, hint, field, passwordField, tick, show, ask, form } = V;
  V.state = null; // the last answer of "state": metadata alone

  const centered = (title, text, ...actions) => show(h("div.stack.center", h("h1", title), text && h("p.dim", text), h("div.line", actions)));
  const close = () => call("close");

  // ── Loading and what comes in between ──
  let round = 0;
  let stranger = false; // whether somebody else may be signed in: then a form goes on only after its account is found to be back
  /** Asks the server for the state and goes on with `next`, or shows why it cannot. */
  V.load = async (next) => {
    const mine = ++round;
    const slow = setTimeout(() => { if (mine === round) centered(t("One moment…"), ""); }, 250);
    const r = await call("state", { userId: null }); // whoever is signed in: the screen that comes is theirs
    clearTimeout(slow);
    if (mine !== round) return;
    if (!r.ok) { V.blocked(r, () => V.load(next)); return; }
    V.state = r;
    stranger = false;
    if (r.trouble) V.trouble(r.trouble, next); else next();
  };
  V.blocked = (r, again) => {
    if (r.code === "SIGNED_OUT" && r.setup) centered(t("This server is new"), t("Create the first account on its page, then come back here."), button("plain", t("Close"), close));
    else if (r.code === "SIGNED_OUT") V.signIn(again);
    else if (r.code === "OTHER_NAME") V.signIn(again, V.errorText(r));
    else if (r.code === "OFFLINE") centered(t("No connection"), t("The server does not answer. Check your connection and try again."), button("plain", t("Try again"), again));
    else if (r.code === "OLD_SERVER") centered(t("This server has no vault yet"), t("The vault comes with version 0.16. Ask the person who runs the server to update it."), button("plain", t("Close"), close));
    else if (r.code === "OLD_APP") centered(t("Update the app"), t("This server no longer works with this version of the app."), button("plain", t("Close"), close));
    else if (r.code === "MEMORY") {
      centered(t("This Mac cannot read its notes"), t("The file in which this app remembers your servers is damaged. If you start over, it no longer notices when a server goes back to an older state, and Touch ID has to be switched on again."),
        button("", t("Close"), close), button("plain", t("Start over"), async () => { await call("forgetServer"); again(); }));
    } else centered(t("That did not work"), V.errorText(r), button("plain", t("Try again"), again));
  };
  const forget = async (again) => {
    const sure = await ask((done) => [h("div.stack", h("h2", t("Forget this server?")),
      h("p", t("This Mac then trusts whatever the server shows next, as on the first day. Do this only if you know why the server went back, for example because a backup was restored.")),
      h("div.line.right", button("", t("Cancel"), () => done()), button("main", t("Forget"), () => done(true))))]);
    if (sure) { await call("forgetServer"); again(); }
  };
  V.trouble = (kind, next) => {
    const again = () => V.load(next);
    const go = (label) => button("main", label, async () => { const r = await call("accept", { trouble: kind }); if (r.ok) { V.state = r; next(); } else V.blocked(r, again); });
    const screen = (title, texts, ...actions) => show(h("div.stack", h("h1", title), hint("warn", ...texts), h("div.line.right", button("", t("Close"), close), actions)));
    if (kind === "key") {
      screen(ODD.key.title(), ODD.key.texts(), button("plain", t("Forget this server…"), () => forget(again)));
    } else screen(ODD[kind].title(), ODD[kind].texts(), go(ODD[kind].go()));
  };
  const ODD = {
    key: { title: () => t("This is an older vault"), texts: () => [t("This Mac has already seen a newer key of your vault. A key is changed when somebody else may have the old one. So nothing is opened and nothing is written here."),
      t("If a backup of the server was restored on purpose, this Mac can forget what it has seen.")] },
    epoch: { title: () => t("Your vault was set up anew"), texts: () => [t("The server shows another vault than the one this Mac knows. Go on only if you set it up again yourself. Touch ID has to be switched on again for it.")], go: () => t("Use the new vault") },
    gone: { title: () => t("Your vault is no longer there"), texts: () => [t("The server says that you have no vault. If you did not delete it yourself, ask the person who runs the server before you set up a new one.")], go: () => t("Go on without it") },
    older: { title: () => t("The server went back to an older state"), texts: () => [t("This Mac has seen newer changes to your vault. Logins you added or changed since then may be missing or old.")], go: () => t("Go on") },
  };
  /** The same in the middle of an order, over the form it came from: nothing typed is lost. `null`: the person goes on with that state, and it is
   *  taken over; else what the order ends with. */
  const goesOn = async (kind) => {
    const odd = ODD[kind], yes = await ask((done) => h("div.stack", h("h2", odd.title()), hint("warn", ...odd.texts()),
      h("div.line.right", button("", odd.go ? t("Cancel") : t("Close"), () => done()), odd.go && button("main", odd.go(), () => done(true)))));
    if (!yes) return { ok: false, code: "TROUBLE", quiet: true };
    const s = await call("accept", { trouble: kind });
    if (!s.ok) return s;
    V.state = s;
    return null;
  };

  // ── Signing in ──
  /** The fields to sign in, on a page of their own or on a sheet over a form (`cancel`). `then(answer)` after it worked. */
  function signInForm(then, again, cancel = null) {
    const { server } = V.window;
    const name = h("input", { autocomplete: "off", spellcheck: false, "data-first": "" }), password = passwordField(), notice = h("div.stack");
    let readable = false;
    const submit = async () => {
      if (!name.value.trim() || !password.value) return { ok: false, code: "EMPTY" };
      const r = await call("signIn", { username: name.value, password: password.value, readable });
      if (!r.ok && r.code === "DOWNGRADE") {
        V.tell(notice, hint("warn", V.errorText(r),
          !cancel && h("div.line", button("plain", t("Forget this server…"), () => forget(again)))));
        return null;
      }
      if (!r.ok && r.code === "MEMORY" && !cancel) { V.blocked(r, again); return null; }
      if (!r.ok) return r;
      if (r.needsReadable) {
        readable = true;
        V.tell(notice, hint("note", r.needsReadable === "old"
          ? t("This server is older than 0.16. It gets your password in readable form. Click “Sign in” once more to go on.")
          : t("The server gets your password in readable form this one time. From then on only a proof is sent. Click “Sign in” once more to go on.")));
        return null;
      }
      password.value = "";
      then(r);
      return null;
    };
    // Another name is another account: what was agreed to does not count for it.
    name.addEventListener("input", () => { readable = false; put(notice); });
    return [h("div.tight", h(cancel ? "h2" : "h1", t("Sign in")), h("p.dim.copyable", server.url)),
      cancel && h("p", t("Sign in as {name} to go on. What you typed is kept.", { name: V.state?.user.username ?? "" })),
      !server.encrypted && hint("note", t("The connection to this server is not encrypted.")),
      form([field(t("User name"), name), field(t("Password"), password), notice], t("Sign in"), submit, { cancel, busy: t("Signing in…") }),
      h("p.dim.small.end", t("Type your password only here. If a page of the server asks you for it in this app, do not enter it there."))];
  }
  V.signIn = (then, why = null) => show([why && hint("warn", why), ...signInForm((r) => { if (r.provisional) V.provisional(then); else then(); }, () => V.signIn(then))]);
  /** Runs something of a form. Where the session is over, the person signs in on a sheet above it and the same is sent once more; the form
   *  keeps what was typed. Another account gets nothing of it. `quiet`: the person closed the sheet. `cancel`: the screen has a Cancel that
   *  counts while the answer is on its way. */
  V.signedIn = (run, { cancel = false } = {}) => (cancel ? signedIn(run) : V.ordered(() => signedIn(run)));
  const signedIn = async (run) => {
    const tried = async () => { const r = await run(); if (r.code === "OTHER_USER") stranger = true; return r; };
    /** Goes on only when the account of the screen answers. Without an answer nobody knows who is signed in. */
    const back = async () => {
      stranger = true;
      const s = await call("state");
      if (!s.ok) return s;
      stranger = false;
      V.state = s;
      return s.trouble ? { ok: false, code: "TROUBLE", trouble: s.trouble } : tried();
    };
    let told = stranger; // the person read that another account is signed in, and tries again: now the sign-in comes
    let r = stranger ? await back() : await tried();
    while (!r.ok && (r.code === "SIGNED_OUT" || (told && r.code === "OTHER_USER"))) {
      told = false;
      if (!(await ask((done) => h("div.stack", signInForm(() => done(true), null, () => done()))))) return { ok: false, code: "SIGNED_OUT", quiet: true };
      r = await back();
    }
    return r.code === "TROUBLE" && ["older", "epoch"].includes(r.trouble) ? (await goesOn(r.trouble)) ?? tried() : r;
  };
  V.provisional = (then) => show(h("div.stack", h("h1", t("Choose a password of your own")),
    h("p", t("An administrator set your current password and knows it.")),
    h("div.line.right", button("", t("Later"), then), button("main", t("Choose now"), () => V.load(() => V.changePassword(then))))));

  // ── A new password ──
  /** The fields for a new password: five words suggested, or an own one. `read()` gives it, or a failed answer. */
  function newPassword(suggest) {
    const box = h("div.stack"), once = passwordField(), again = passwordField();
    let words = null;
    const suggested = async () => {
      const r = await call("suggest");
      if (V.busy()) return; // the words that are being set stay on the screen: they are what the person writes down
      if (!r.ok) { own(); return; }
      words = r.password;
      again.value = "";
      put(box, h("h2", t("New password")), h("p", t("Five random words are easy to type and hard to guess. Write them down or keep them in your head.")), h("div.words", words),
        h("div.line", button("plain", t("Other words"), suggested), button("", t("Choose my own"), own)),
        field(t("Type the words once more"), again));
    };
    const own = () => {
      words = null;
      once.value = again.value = "";
      put(box, field(t("New password"), once, suggest ? t("At least 14 characters. Not a word everybody uses, not your name.") : t("At least 8 characters.")), field(t("New password once more"), again),
        suggest && h("div.line", button("", t("Suggest one"), suggested)));
      once.focus();
    };
    if (suggest) suggested(); else own();
    const read = () => {
      const password = words ?? once.value, typed = words ? again.value.trim().replace(/\s+/g, " ") : again.value;
      if (!password) return { ok: false, code: "EMPTY" };
      return typed === password ? { password } : { ok: false, code: "TWICE" };
    };
    return { box, read };
  }
  /** Beside a new password, the refusal says which of the fields is wrong. */
  const which = (r) => (r.code === "PROOF" ? { ...r, code: "CURRENT" } : r);
  const twice = (r) => hint("bad", r.code === "TWICE" ? t("The two inputs are not the same.") : V.errorText(r));

  /** `ios/0.15.0 (711); api=2` as a person says it; null = a web page that does not name itself. */
  function clientName(client) {
    const m = /^(\w+)\/([\d.]+)/.exec(client ?? "");
    return m ? `${{ ios: "iPhone app", mac: "Mac app" }[m[1]] ?? m[1]} ${m[2]}` : t("an older web page");
  }

  // ── Setting up ──
  V.setUp = (then, { choose = false, note = null, typed = "", cancel = close } = {}) => {
    const s = V.state, fresh = s.needsNewPassword || choose;
    const current = passwordField({ "data-first": "", value: typed }), next = fresh ? newPassword(true) : null, below = h("div");
    const submit = async () => {
      put(below);
      const chosen = next ? next.read() : { password: null };
      if (chosen.ok === false) { put(below, twice(chosen)); return null; }
      const r = await V.signedIn(() => call("setUp", { current: current.value, password: chosen.password }));
      if (r.ok) { V.state = r; V.ready(then); return null; }
      if (r.quiet) return null;
      // Set up on another device, or by an attempt whose answer was lost.
      if (r.code === "VAULT_EXISTS" && r.state) { V.state = r.state; if (r.state.trouble) V.trouble(r.state.trouble, then); else V.ready(then, V.errorText(r)); return null; }
      if (r.changed) { V.load(() => { if (V.state.exists) { V.ready(then); return; } V.setUp(then, { cancel, note: t("Your new password already applies, for signing in too. The vault is not set up yet: {why}", { why: V.errorText(r) }) }); }); return null; }
      if (r.code === "NEEDS_NEW") { V.setUp(then, { cancel, choose: true, typed: current.value, note: t("Your current password is not strong enough for a vault. Choose a new one.") }); return null; }
      if (r.code === "TROUBLE") { V.trouble(r.trouble, () => V.setUp(then, { cancel })); return null; }
      return which(r);
    };
    show([h("h1", t("Set up your vault")),
      h("p", t("The vault keeps logins that your agents may use without seeing them. It is locked on your device; the server stores it but cannot open it.")),
      note && hint("note", note),
      fresh && hint("note", s.needsNewPassword ? t("For this you choose a new password once, because the server has already seen the current one. It also becomes your password for signing in.")
        : t("The new password also becomes your password for signing in.")),
      form([field(t("Current password"), current), next?.box, below,
        hint("warn", t("If you forget this password and no longer have a device that opens the vault, the vault is lost. Nobody can bring it back."),
          t("Apps older than version 0.16 can no longer sign in afterwards."),
          s.oldClients.length > 0 && t("Update first: {apps}.", { apps: [...new Set(s.oldClients.map(clientName))].join(", ") }),
          fresh && t("Your other devices have to sign in again."))],
      t("Set up"), submit, { cancel, busy: t("Setting up…") }),
      !fresh && h("div.line", button("link", t("Choose a new password instead"), () => V.setUp(then, { cancel, choose: true }))),
      h("p.dim.small", t("If you also sign in with a browser: there the server delivers the page that asks for your password. Whoever takes over the server could read it there and open your vault."))]);
  };
  V.ready = (then, note = null) => show(h("div.stack", h("h1", t("Your vault is ready")), note && hint("note", note), V.touchOffer(() => then()) ?? h("p.dim", V.touchWhy()), h("div.line.right", button("main", t("Done"), then))));

  // ── Touch ID ──
  V.touchWhy = () => ({
    unset: t("No fingerprint is set up on this Mac. The vault asks for your password each time."),
    locked: t("Touch ID is locked after too many attempts. Use your password."),
    none: t("This Mac has no Touch ID here. The vault asks for your password each time."),
  })[V.state.touch] ?? t("This Mac opens the vault with Touch ID.");
  /** The offer to switch Touch ID on, where that is possible and not done yet. */
  V.touchOffer = (then) => {
    if (V.state.touch !== "ready") return null;
    const problem = h("div"), go = button("plain", t("Switch on Touch ID"), async () => {
      go.disabled = true;
      const r = await V.opened(() => call("enrol"));
      go.disabled = false;
      if (r.ok) { V.state = r; then(); } else if (!r.quiet) V.tell(problem, h("p", V.errorText(r)));
    });
    return hint("note", t("Open the vault on this Mac with Touch ID instead of your password."), h("div.line", go), problem);
  };

  // ── Opening ──
  /** Asks for the finger or the password on a sheet. true = the vault is open; an answer = what is odd about it. */
  V.unlock = (purpose = "open") => {
    let asking = false, over = false, running = 0; // `running`: questions whose answer is still on its way
    const whose = () => h("p.dim", t("Vault of {name}", { name: V.state.user.username }));
    const build = (done) => {
      const box = h("div.stack");
      const open = async (args) => {
        running++;
        const r = await call("unlock", { ...args, purpose });
        running--;
        if (over) return r;
        if (r.ok) { V.state = r; asking = false; done(true); } else if (["SIGNED_OUT", "OTHER_USER"].includes(r.code)) { asking = false; done(true); } // what needs the vault finds out and says so
        else if (r.code === "TROUBLE") { asking = false; done(r); }
        return r;
      };
      const byPassword = (problem = null) => {
        const password = passwordField({ "data-first": "" });
        const locked = !["current", "former"].includes(V.state.password);
        put(box, h("h2", t("Open the vault")), whose(), problem && hint("bad", problem),
          V.state.password === "former" && hint("note", t("An administrator set a new password for you. The vault still opens with the one you had before.")),
          locked ? [h("p", t("The server cannot hand out the way in by password right now. Open the vault on a device with Touch ID or Face ID.")), h("div.line.right", button("plain", t("Close"), () => done()))]
            : form(field(V.state.password === "former" ? t("Former password") : t("Password"), password), t("Open"), async () => {
              if (!password.value) return { ok: false, code: "EMPTY" };
              const r = await open({ password: password.value });
              return r.ok ? null : r;
            }, { cancel: () => done(), busy: t("Opening…") }));
        password.focus();
      };
      const byTouch = async () => {
        asking = true;
        put(box, h("h2", t("Open the vault")), whose(), h("p.dim", t("Confirm with Touch ID.")),
          h("div.line.right", button("", t("Cancel"), () => done()), button("plain", t("Use password"), () => { asking = false; call("cancelTouch"); byPassword(); })));
        const r = await open({});
        if (over || !asking) return;
        asking = false;
        byPassword(r.code === "CANCELLED" ? null : V.errorText(r));
      };
      if (V.state.touch === "on") byTouch(); else byPassword();
      return box;
    };
    // Also after Escape: nobody waits for that finger any more, and a password that was sent opens nothing for the next question.
    return ask(build, () => { over = true; if (running) call("cancelTouch"); });
  };
  /** Runs what needs the open vault, and opens it in between where it is shut: once. Locked while the order was on its way, or again after it was
   *  opened, the person hears that and orders anew. `quiet`: the person said no to opening it. */
  V.opened = (run, purpose) => V.ordered(async () => {
    const r = await V.signedIn(run);
    if (r.ok || r.meanwhile || !["LOCKED", "KEY_GEN"].includes(r.code)) return r;
    let open = await V.unlock(purpose);
    if (open?.code === "TROUBLE") {
      const over = await goesOn(open.trouble);
      if (over) return over;
      open = !V.state.exists || await V.unlock(purpose);
    }
    return open === true ? V.signedIn(run) : { ok: false, code: "CANCELLED", quiet: true };
  });

  /** `cancel`: where "Cancel" goes, when that is not where the change leads to. */
  V.changePassword = (then, { cancel = then } = {}) => {
    // With a former password, or none, the vault may not open. Whoever cannot open it gets rid of the present password all the same.
    const s = V.state, apart = s.exists && !s.open && s.password !== "current";
    let without = false;
    const current = passwordField({ "data-first": "" }), next = newPassword(s.exists), below = h("div");
    const submit = async () => {
      put(below);
      const chosen = next.read();
      if (chosen.ok === false) { put(below, twice(chosen)); return null; }
      const r = await V.opened(() => call("changePassword", { current: current.value, password: chosen.password, without }));
      if (r.ok) { V.state = r; V.changed(then); return null; }
      if (r.code === "SIGN_IN_NEW") { centered(t("Your password is changed"), t("Sign in with the new one."), button("main", t("Sign in"), () => V.signIn(() => V.load(then)))); return null; }
      if (r.code === "TROUBLE") { V.trouble(r.trouble, () => V.changePassword(then, { cancel })); return null; }
      return r.quiet ? null : which(r);
    };
    show([h("h1", t("Change your password")),
      h("p", s.exists ? t("You sign in with this password, and it opens your vault. Your other devices have to sign in again.") : t("Your other devices have to sign in again.")),
      s.password === "former" ? hint("note", s.user.provisional ? t("An administrator set a new password for you. Enter that one as the current password. The vault still opens with the one you had before.") : t("The vault still opens with the password you had before."))
        : s.user.provisional && hint("note", t("An administrator set your current password and knows it.")),
      form([field(t("Current password"), current), next.box, apart && tick(t("I cannot open the vault"), false, (on) => { without = on; }, t("It stays as it is. The new password is then for signing in only.")), below], t("Change password"), submit, { cancel, busy: t("Changing…") })]);
  };
  V.changed = (then) => show(h("div.stack", h("h1", t("Your password is changed")),
    V.state.password === "former" ? h("p", t("The vault still opens with the password you had before.")) : V.state.password === "current" && h("p", t("If somebody else may know the old one, give the vault a new key as well. Every other device then has to be let in again.")),
    h("div.line.right", V.state.password === "current" && button("", t("New key…"), () => V.rotate(then)), button("main", t("Done"), then))));

  // ── The end of the account ──
  V.deleteAccount = () => {
    const s = V.state, password = passwordField({ "data-first": "" });
    show([h("div.tight", h("h1", t("Delete your account?")), h("p.dim", t("{name} on {host}", { name: s.user.username, host: V.window.server.host }))),
      hint("warn", t("All your workspaces, chats, projects and provider logins on this server are deleted."), s.exists && t("So is your vault with all its logins."), t("This cannot be undone.")),
      s.password === "former" && s.user.provisional && hint("note", t("An administrator set a new password for you. Enter that one.")),
      form([field(t("Password"), password)], t("Delete account"), async () => {
        if (!password.value) return { ok: false, code: "EMPTY" };
        const r = await V.signedIn(() => call("deleteAccount", { password: password.value }));
        if (!r.ok) return r.quiet ? null : r;
        V.state = null;
        V.forgetNotice("request"); // the agent that waited is gone with the account
        centered(t("Your account is deleted"), t("This Mac has forgotten it, too."), button("main", t("Close"), close));
        return null;
      }, { cancel: close, kind: "danger", busy: t("Deleting…") })]);
  };
})();
