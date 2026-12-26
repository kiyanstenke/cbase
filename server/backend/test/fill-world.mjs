// What the tests of the filling share (vault-fill*.test.js, by topic; the numbers go through all of them): a real Chromium and websites that want the password
// (signin-site.mjs), over https under their own names, and one browser that most of a file goes through.
//
// They wait for states, never for a duration. With a visible window: CBASE_TEST_WINDOW=1. Many more pages, with a right and a wrong password: signin-table.mjs.
import test from "node:test";

import { startBench, waitFor } from "./signin-bench.mjs";

export const bench = await startBench();
const { site, B, evaluate } = bench;
export const skip = site.there ? false : "Chromium missing";
test.after(() => bench.close());
let shared = null;
export const browser = async () => (shared && B.getBrowser(shared.id) ? shared : (shared = await bench.browser()));
/** Has the password reached anybody but the website it is for? */
export const strayed = () => site.seen.filter((x) => (x.body + x.url).includes(site.right) && (x.host !== "login.example.com" || x.path === "/caught" || x.method !== "POST")).map((x) => `${x.host}${x.path}`);
/** What a script in a page has sent to the place that remembers it. */
export const caught = () => site.posts("/caught").map((x) => x.body);
export const QUICK = { form: 3_000 };

// The page has said what it has to say: a dialog that opens just when the browser is taken costs the tab, which is (4).
export const welcomed = ({ s, tab }) => waitFor(() => evaluate(s.cdp, tab.sessionId, "window.welcomed").catch(() => 0), "the greeting is over");
