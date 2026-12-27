// The page "fill": a person clicked the chip at a form in the native browser, and one login goes into it, or a new password. Reached from the app itself, never from the page of the server
// (shell-rules.js VAULT_PAGES does not name it). What the chip named is asked for at once; of several the person chooses first.
"use strict";
(() => {
  const { t, h, call, button, hint, field, passwordField, show, form } = V;
  const close = () => call("close");
  const over = (title, text, ...actions) => show(h("div.stack.center", h("h1", title), text && h("p.dim", text), h("div.line", actions, button("main", t("Close"), close))));
  /** The person or the filling is through here. The window goes, unless an agent still waits beside it. */
  const nothing = () => V.finish(t("Nothing was filled in"));
  const called = (c) => c.username || t("no user name");

  V.fill = () => {
    if (!V.state.exists) { over(t("No vault yet"), null); return; }
    V.signedIn(() => call("formAsk")).then((r) => {
      if (r.ok) start(r.form); else if (r.quiet) nothing(); else if (r.code === "TROUBLE") V.trouble(r.trouble, V.fill); else over(t("Nothing was filled in"), V.errorText(r));
    });
  };
  const heading = (q) => [h("div.tight", h("p.dim", q.kind === "new" ? t("A new password for this website:") : q.kind === "code" ? t("Fill in a one-time code on this website:") : t("Fill in on this website:")), h("div.site", V.site(q.site.origin)),
    q.site.readable && h("p.dim", t("shown as {name}", { name: q.site.readable }))),
  q.site.readable && hint("warn", t("This address contains letters of another alphabet and can look like a website you know. Check it."))];
  const start = (q) => {
    if (q.kind === "new") { confirm(q, null); return; }
    if (!q.candidates.length) { over(t("Nothing was filled in"), t("The vault has no login for this website.")); return; }
    const one = q.candidates.find((c) => c.id === q.chosen);
    if (one) confirm(q, one); else choose(q);
  };

  function choose(q, problem = null) {
    const go = (c) => () => confirm(q, c);
    show([heading(q), problem && hint("bad", problem), h("h2", t("Which login?")),
      h("div.card", q.candidates.map((c) => h("button.row", { type: "button", onclick: go(c) }, h("span.grow.full", h("div", called(c)), refused(q, c)), h("span.mark", "›")))),
      h("div.line.right.end", button("", t("Cancel"), nothing))]);
  }
  const refused = (q, c) => c.refused === (q.kind === "code" ? "code" : "login") && h("div.dim.small", c.refused === "code" ? t("The website refused the code last time.") : t("The website refused this password last time."));

  /** Always asks anew, also when the vault is open. */
  function confirm(q, c) {
    if (V.state.touch === "on") byTouch(q, c); else byPassword(q, c);
  }
  const give = (q, c, password = null) => V.signedIn(() => (q.kind === "new" ? call("formSuggest", { form: q.id, password }) : call("formFill", { form: q.id, entryId: c.id, username: c.username, password })), { cancel: true });
  /** What is agreed to. */
  const about = (q, c) => (c ? [h("p", called(c)), refused(q, c)] : [q.name && h("p", q.name), h("p", t("cbase makes one, keeps it in the vault and fills it in. You send the form yourself.")), q.candidates.length > 0 && h("p.dim", t("The login you have stays as it is until the website has taken the new password and you save it."))]);
  const back = (q) => (q.kind !== "new" && q.candidates.length > 1 ? () => choose(q) : nothing);
  /** What does not lead back to the question. */
  function ended(q, r) {
    if (r.ok) { V.finish(t("Filled in")); return true; }
    if (r.quiet) { nothing(); return true; }
    if (r.code === "TROUBLE") { V.trouble(r.trouble, V.fill); return true; }
    if (["MOVED", "REFUSED_THERE", "FORM_GONE", "NO_FORM", "OTHER_SITE", "ENTRY", "NOT_FOUND", "ASIDE_FULL"].includes(r.code)) {
      const why = r.typed && r.code === "MOVED" ? t("The page changed while it was being filled in. Look at the form before you send it.") : V.errorText(r);
      over(r.typed ? t("Not everything was filled in") : t("Nothing was filled in"), [why, r.kept && t("The new password is in the vault: Logins, More, “Suggested, not confirmed”.")].filter(Boolean).join(" "));
      return true;
    }
    return false;
  }
  async function byTouch(q, c) {
    let asking = true;
    show([heading(q), about(q, c), h("p.end", t("Confirm with Touch ID.")), h("div.line.right", button("", t("Cancel"), () => { asking = false; call("cancelTouch"); back(q)(); }),
      button("plain", t("Use password"), async () => { asking = false; await call("cancelTouch"); byPassword(q, c); }))]);
    const r = await give(q, c);
    if (!asking || ended(q, r)) return;
    byPassword(q, c, r.code === "CANCELLED" ? null : V.errorText(r));
  }
  function byPassword(q, c, why = null) {
    const password = passwordField({ "data-first": "" });
    let running = false, left = false; // cancelled while the answer is on its way: it must open nothing for the next choice
    show([heading(q), about(q, c), why && hint("bad", why), V.state.password === "former" && hint("note", t("An administrator set a new password for you. The vault still opens with the one you had before.")),
      form(field(t("Your cbase password, to open the vault"), password), c ? t("Fill in") : t("Suggest"), async () => {
        if (!password.value) return { ok: false, code: "EMPTY" };
        running = true;
        const r = await give(q, c, password.value);
        running = false;
        return left || ended(q, r) ? null : r;
      }, { cancel: () => { left = true; if (running) call("cancelTouch"); back(q)(); }, busy: t("Confirming…") })]);
  }
})();
