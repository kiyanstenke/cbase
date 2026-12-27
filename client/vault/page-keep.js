// The page "keep": what a person typed at a website in the native browser or a streamed one, or let cbase suggest there, becomes a login. The question and the writing are those of page-confirm.js; here stands what
// only this way has: whose password it is when the form named nobody, and where the login is to be allowed. Also the passwords that were suggested and never confirmed.
"use strict";
(() => {
  const { t, h, put, call, button, hint, show } = V;
  const close = () => call("close");
  const over = (title, text) => show(h("div.stack.center", h("h1", title), text && h("p.dim", text), h("div.line", button("main", t("Close"), close))));

  /** `streamed`: `{ browserId, offerId }`, an offer the server's page has shown; else what the person clicked in the native browser. */
  V.keep = (streamed = null) => {
    if (!V.state.exists) { over(t("No vault yet"), null); return; }
    V.signedIn(() => (streamed ? call("streamedAsk", streamed) : call("offerAsk"))).then((r) => {
      if (r.ok) named(r.offer, r.scopes); else if (r.quiet) V.finish(t("Not saved")); else if (r.code === "TROUBLE") V.trouble(r.trouble, () => V.keep(streamed)); else over(t("Not saved"), V.errorText(r));
    });
  };
  /** The website has logins already, and the form did not say whose password it changed, or whether it is that of a new one. Asked with one login as well: replaced, that one would no longer sign in. */
  function named(offer, scopes, options = {}) {
    if (!offer.names?.length) { V.save(offer, false, { picker: V.scopePicker(scopes), ...options }); return; }
    const problem = h("div"), done = options.done ?? V.finish, fresh = h("input", { type: "text", autocomplete: "off", spellcheck: false, maxLength: 320 });
    const choose = async (username) => { const r = await call("offerName", { requestId: offer.requestId, username }); if (r.ok) named({ ...r.offer, names: [] }, scopes, options); else put(problem, hint("bad", V.errorText(r))); };
    show([h("h1", offer.kind === "login" ? t("Whose password is it?") : t("Whose new password is it?")), h("p.dim", V.site(offer.site.origin)), h("div.card", offer.names.map((n) => h("button.row", { type: "button", onclick: () => choose(n) }, h("span.grow.full", n || t("no user name")), h("span.mark", "›")))), problem,
      h("h2", t("New login")), V.form(V.field(t("User name"), fresh), t("Continue"), () => choose(fresh.value.trim()), { kind: "" }),
      h("div.line.right.end", button("", t("Do not save"), async () => { V.dirty = null; await call("dropTyped", { requestId: offer.requestId }); done(t("Not saved")); }))]);
    V.dirty = () => true; // the only place where it still is, unless it was set aside
  }

  /** The list under "More". `back`: there. */
  V.suggested = (back, note = null) => {
    const problem = h("div"), list = (V.state.aside ?? []).filter((a) => a.kind === "new").sort((a, b) => b.createdAt - a.createdAt), again = (text = null) => V.suggested(back, text);
    const act = (action, a, then) => async () => {
      const r = await V.opened(() => call(action, { id: a.id }));
      if (r.ok) then(r); else if (!r.quiet) { if (r.state) V.state = r.state; if (r.code === "NOT_FOUND") again(V.errorText(r)); else V.tell(problem, hint("bad", V.errorText(r))); }
    };
    show([V.header(t("Suggested, not confirmed"), back), h("p.dim", t("cbase suggested these passwords, and nobody knows whether the website took them. They are kept for 90 days.")), note && hint("warn", note), problem,
      list.length ? h("div.card", list.map((a) => h("div.row", h("span.grow.full", h("div", V.site(a.origin)), h("div.dim.small", a.username || t("no user name")), h("div.dim.small", t("Suggested {at}, kept until {date}", { at: V.day(a.createdAt), date: V.day(a.until) }))),
        button("", t("Copy"), act("asideCopy", a, () => V.tell(problem, h("p.dim.small", t("Copied. It leaves the clipboard after a minute."))))),
        button("", t("Use"), act("asideUse", a, (r) => named(r.offer, [{ kind: "all", id: "" }], { done: () => again() }))),
        button("", t("Discard"), act("asideDrop", a, (r) => { V.state = r; again(); }))))) : h("p.dim", t("None."))]);
  };
})();
