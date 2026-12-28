// At its start the web app tells the server the language AND the browser's IANA time zone (TopNav → lib/language-report.ts; when else, and with a second client: server/backend/test/ui-language-in-use.test.js): the
// server's own clock is UTC, and everything it writes for the human or reads from "today" needs the human's zone. The real header in
// the component bench; the browser's zone is set by the test, to one no machine stands in.
// Counter-tests (in memory, each red): the header does not report; the zone is left out.
//
// Run:  node --test web/test/time-zone-report.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const NAV = "components/TopNav.tsx", I18N = "lib/i18n.ts";
const reports = async (replace) => {
  const b = await bench({ entry: 'export { PromptProvider } from "@/components/Prompts"; export { TopNav } from "@/components/TopNav"; export { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";', replace });
  const resolved = Intl.DateTimeFormat.prototype.resolvedOptions;
  Intl.DateTimeFormat.prototype.resolvedOptions = function () { return { ...resolved.call(this), timeZone: "Pacific/Kiritimati" }; };
  try {
    b.doc.hasFocus = () => true; // the window its person has just opened; jsdom has none
    b.on("PUT", /^\/api\/ui-lang$/, () => ({ ok: true }));
    b.render(b.h(b.M.PathnameContext.Provider, { value: "/workspaces/" }, b.h(b.M.PromptProvider, null, b.h(b.M.TopNav))));
    const sent = () => b.calls.filter((c) => c.method === "PUT" && c.path === "/api/ui-lang").map((c) => c.body);
    await b.until(() => sent().length, "the report");
    assert.deepEqual(sent(), [{ lang: "en", zone: "Pacific/Kiritimati" }]);
  } finally { Intl.DateTimeFormat.prototype.resolvedOptions = resolved; await b.close(); }
};
cases(test, assert, {
  "the start reports the browser's time zone": [reports, { [I18N]: [["JSON.stringify(zone ? { lang: l ?? getLang(), zone } : { lang: l ?? getLang() })", "JSON.stringify({ lang: l ?? getLang() })"]] }],
  "… from the header, on every page": [reports, { [NAV]: [["() => reportLanguageInUse()", "() => {}"]] }],
});
