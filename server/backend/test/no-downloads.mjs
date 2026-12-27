// A page of a test that turns into a download would leave a file in the Downloads folder of whoever runs the test: Chromium asks nobody, and that folder is not the profile's. Every test that starts a real
// browser says no to all of them before it goes anywhere (no-downloads.test.js looks for one that forgets it).

/** `s`: a session of electron/server/browsers.js, or the line to the browser. → `s` */
export async function noDownloads(s) {
  if (!s) throw new Error("no browser: the answer to its start says why (`error`)");
  // How it ended, in the log: a red "CDP connection closed" alone does not say whether somebody ended the browser (a signal) or it itself.
  s.proc?.once("exit", (code, signal) => console.error(`[browser] ${s.scopeKey} ended: code ${code}, signal ${signal}`));
  await (s.cdp ?? s).send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true });
  return s;
}
