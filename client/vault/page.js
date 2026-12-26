// Starts the window: which page, which language, and what happens when another one is asked for.
"use strict";
(async () => {
  const { t } = V;
  const boot = await V.call("boot");
  V.window = boot;
  V.speak(boot.lang, boot.texts);
  const open = ({ page, requestId }) => {
    V.closeSheet();
    V.noRequest();
    if (page === "confirm") { V.forgetNotice("request"); V.confirm(requestId); } else if (page === "sign-in") V.signIn(() => V.finish(t("Signed in")));
    else if (page === "password") V.load(() => V.changePassword(() => V.finish(t("Your password is changed")), { cancel: () => V.call("close") }));
    else if (page === "delete-account") V.load(V.deleteAccount);
    else V.load(() => { if (page === "setup" && !V.state.exists) V.setUp(() => V.finish(t("Your vault is ready"))); else V.logins(); });
  };
  /** The page of the server decides when this comes, so it never takes a screen away on which a person is doing something. */
  const wanted = (asked) => {
    if (!V.occupied()) { V.unasked(); open(asked); return; }
    // The other pages wait for nobody: whoever wants them finds this window with the form in front.
    if (asked.page === "confirm" && !V.showsRequest(asked.requestId)) V.notify("request", t("An agent waits for you"), () => open(asked));
  };
  V.onEvent((event, data) => {
    if (event === "locked") {
      if (V.state) V.state.open = false;
      V.onlock?.(); // what the vault showed is hidden; what a person is typing stays
    } else if (event === "outcome") V.outcome(data);
    else if (event === "dropped") V.dropped(data);
    else if (event === "open") wanted(data);
  });
  // Whatever closes the window, a button of its own included: window.js asks before what was typed is gone.
  window.addEventListener("beforeunload", (e) => { if (V.dirty?.() || V.holds()) e.preventDefault(); });
  V.unasked();
  open(boot);
})();
