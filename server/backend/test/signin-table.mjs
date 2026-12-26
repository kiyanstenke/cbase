// The table of sign-in pages as they stand in the world (signin-pages.mjs, signin-pages-world.mjs), with the right password and with a wrong one, in a real Chromium. The one
// rule: no `signed_in` where nobody is signed in, no `rejected` where the password was not refused. The files vault-signin-table-<n>.test.js go through a part of it each.
//
//   Every page answers as its line says, was sent the password as often as its line says (once), and the browser is open again. How often an honest `unknown` is
//   all there is, is printed with every run.
//
// Sabotages, each red in (1) at the lines named: outcome.js without SECOND (approve, widget, tucked-step), `asks` ignored (secq, memo, tan, letter, texted), what is a way to sign out
// before not asked (lock-screen), new links as evidence again (flow, reach, secq2), a tucked way out without the question for a way in (front, front-join, front-icon, front-banner), for OUTSIDE (front-words), for the
// website (afar), for what was there before (both), or none at all (plain); `never` matching nothing (howto, not-you), `place` in the middle of a word (howto) or nothing (icon, form-out), a fields' words not asked (tucked-secq), every open field a further step (radio); `readable` always true (hu), HARD matching nothing (off, unseen); the other rules of that file: vault-outcome.test.js.
// A way out for another device taken for one (sessions, seats), any text with "sign in" for an offer (security-nav), an address for new accounts for none (join), what links say read as text (wp-update, django-de),
// the headings not read (bank-en, notified), a page of one sentence without the proof (sparse), no longer quiet for a page that waits (verifying), nothing looked at after the proof (late-in), LOADING without
// the end of an authentication (callback), the late field not held, or not known (code-bare), the question whether to stay signed in without the proof, or the page after it by its own address (stay-now), "more" counted beside a way out in sight (todo, travel, contacts, forum), sent twice (arrivals: every page of a script).
// field-detector.js without keydown/keyup (keyup), without blur (blur), names compared as they are (phone), the bare word "code" (shop), neither beside a password nor by its place left out (authentication). page.js: no
// workers (worker), what repeats itself counted as news (hashed), compared with its query (poll), no end without the load event (hang), a frame without a time of its own (endless). fill.js: `complete`
// always true (hydrated), `sentItself` always false (auto), requests of every frame (hashed), `sure` not asked (baas), the frame of the form not read (framed), `page.settled` always true in judge
// (late), warnings of the page before counted as new (notice), `left` never set (optional), without the scan at the end of cleanUp (memory), the same fields not asked (other-form), another host of
// the website not read (hosts), every dialog taken (liar), no waiting for an approval (approved), a form beside the way out taken for the next step (invite), a verdict that has stood not taken at the end of the time (restless), the field beside the password not seen (turns-up).
//
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { startBench } from "./signin-bench.mjs";
import { install, LOGIN, PAGES } from "./signin-pages-world.mjs";
import { CODE } from "./signin-site.mjs";

// How many files there are, so that none takes long.
const PARTS = 12;

export async function table(part) {
  const bench = await startBench();
  const { site, B, signIn } = bench;
  install(site);
  test.after(() => bench.close());

  // SIGNIN_ONLY=<pattern>: only the pages with such an address, whatever part they are in, for whoever adds one or tries a sabotage.
  const only = process.env.SIGNIN_ONLY ? new RegExp(process.env.SIGNIN_ONLY) : null;
  const lines = PAGES.filter((p, i) => (only ? only.test(p.path) : i % PARTS === part - 1))
    .flatMap((p) => [["right", {}], ["wrong", { password: `not-the-password-${p.path}` }]].map(([what, options]) => ({ ...p, what, options, expected: p[what] })));
  const heard = [];
  test("(1) every page answers as its line says", { skip: site.there ? false : "Chromium missing", concurrency: true }, async (t) => {
    const waiting = [...lines];
    // Two browsers side by side, each with one tab at a time.
    await Promise.all([1, 2].map(async () => {
      const s = await bench.browser();
      for (let line; (line = waiting.shift());) {
        const { path, expected, what, name } = line;
        await t.test(`${name}: ${what}`, async () => {
          const from = site.seen.length;
          // Whatever the proof shows is the end here (`lookOn`), but where a line is about what comes after it.
          const r = await signIn(s, `${LOGIN}${path}`, { ...line.options, times: { lookOn: 0, ...line.times }, ...(line.endless ? { tab: await bench.tabAt(s, `${LOGIN}${path}`, { wait: false }) } : {}), ...(line.username ? { username: line.username } : {}) });
          const arrived = arrivals(site.seen.slice(from), line, line.options.password || site.right);
          if (line.code && what === "right") assert.deepEqual([r.status, (await bench.enterCode(s, bench.measureHeld(s.id) || await bench.measured(s, r.tab.targetId), CODE, { tab: r.tab })).status], [expected, line.code]);
          const locked = B.browserLocked(s.id);
          if (locked) await bench.releaseHeld(s.id);
          const left = new URL(await bench.addressOf(s, r.tab.targetId) || "about:gone").pathname;
          await s.cdp.send("Target.closeTarget", { targetId: r.tab.targetId }).catch(() => {});
          heard.push(r.status);
          assert.equal(r.status, expected);
          assert.deepEqual(r.domains, expected === "signed_in" ? line.domains || ["example.com"] : []);
          assert.equal(locked, Boolean(line.held) && what === "right");
          assert.equal(arrived, line.arrives ?? 1, "so often the website was sent the password");
          if (line.left && what === "right") assert.equal(left, line.left);
        });
      }
    }));
    const count = Object.entries(Object.groupBy(heard, (x) => x)).map(([k, v]) => `${k} ${v.length}`).sort().join(", ");
    t.diagnostic(`${lines.length / 2} of ${PAGES.length} pages, ${heard.length} sign-ins: ${count}`);
  });
  if (part === 1) test("(2) there is a file for every part", () => {
    const there = fs.readdirSync(import.meta.dirname).filter((f) => /^vault-signin-table-\d+\.test\.js$/.test(f)).sort();
    assert.deepEqual(there, Array.from({ length: PARTS }, (_, i) => `vault-signin-table-${i + 1}.test.js`).sort());
  });
}

// How many requests to the addresses of this page carried the password. Another browser fills another page in at the same time, or this one with another password.
function arrivals(seen, line, password) {
  const mine = seen.filter(({ host, path }) => line.on[`${host}${path}`] || line.on[path]);
  return mine.filter(({ url, body }) => [url, body].some((x) => x.includes(password) || decodeURIComponent(x.replace(/%(?![0-9a-f]{2})/gi, "%25")).includes(password)) || line.disguised?.(body, password)).length;
}
