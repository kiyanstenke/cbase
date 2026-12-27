// Starts the window: which page, which language, and what happens when another one is asked for.
"use strict";
(async () => {
  const { t } = V;
  const boot = await V.call("boot");
  V.window = boot;
  V.speak(boot.lang, boot.texts);
  /** Of the app itself, after a click on the chip. The offer of a streamed browser (`offerId`) is a wish of the server's page like any other. */
  const own = ({ page, offerId }) => page === "fill" || (page === "keep" && !offerId);
  let filling = false; // the form of such a click is on the screen
  const open = ({ page, requestId, entryId, place, site, browserId, offerId }) => {
    filling = page === "fill";
    if (page === "fill" || page === "keep") V.forgetNotice("form");
    V.closeSheet();
    const waited = V.noRequest();
    if (waited && (page === "fill" || page === "keep")) V.notify("request", t("An agent waits for you"), () => open({ page: "confirm", requestId: waited })); // the click was about something else
    if (page === "fill") V.load(V.fill); else if (page === "keep") V.load(() => V.keep(offerId ? { browserId, offerId } : null)); else if (page === "confirm") { V.forgetNotice("request"); V.confirm(requestId); } else if (page === "sign-in") V.signIn(() => V.finish(t("Signed in")));
    else if (page === "password") V.load(() => V.changePassword(() => V.finish(t("Your password is changed")), { cancel: () => V.call("close") }));
    else if (page === "delete-account") V.load(V.deleteAccount);
    else if (page === "import") V.load(() => V.importPage({ place, site }));
    else V.load(() => { if (page === "setup" && !V.state.exists) V.setUp(() => V.finish(t("Your vault is ready"))); else if (entryId && V.state.exists) V.askedLogin(entryId); else if (place) V.place(place); else V.logins(); });
  };
  /** The page of the server decides when this comes, so it never takes a screen away on which a person is doing something. What is its `own` comes from the app, after the person's own click, and the next click takes the place of the one before, unless the
   *  question whether to save a typed login has come onto its screen since. */
  const wanted = (asked) => {
    if (!V.occupied() || (filling && !V.holding && own(asked))) { if (!own(asked)) V.unasked(); open(asked); return; }
    if (asked.page === "fill" || asked.page === "keep") { V.notify("form", asked.page === "fill" ? t("A form in the browser waits for a login") : t("A login from the browser waits to be saved"), () => open(asked)); return; }
    // The other pages wait for nobody: whoever wants them finds this window with the form in front.
    if (asked.page === "confirm" && !V.showsRequest(asked.requestId)) V.notify("request", t("An agent waits for you"), () => open(asked));
  };
  V.onEvent((event, data) => {
    if (event === "locked") {
      if (V.state) V.state.open = false;
      V.onlock?.(); // what the vault showed is hidden; what a person is typing stays
    } else if (event === "outcome") V.outcome(data);
    else if (event === "dropped") V.dropped(data);
    else if (event === "import") V.onimport?.(data);
    else if (event === "open") wanted(data);
  });
  // Whatever closes the window, a button of its own included: window.js asks before what was typed is gone.
  window.addEventListener("beforeunload", (e) => { if (V.dirty?.() || V.holds()) e.preventDefault(); });
  if (!own(boot)) V.unasked();
  open(boot);
})();
