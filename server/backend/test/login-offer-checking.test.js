// "Save this login?" where a website takes the password first and checks it afterwards (electron/server/vault/save-offer.js `watch`, field-detector.js `LISTEN` "holds"). World as in human-login.test.js.
//
//   (1) None while its form is switched off, be it built anew, or out of sight.
//   (2) One behind a spinner is taken back when the form comes again, in the page it was sent from and in the one that follows. It stays when somebody goes elsewhere by a link.
//
// Sabotages, each seen red in the test of its number: in page.js `shownNow` the fields as they are, `holds` ignored (1); `watch` empty, `led` ignored in it (2).
//
// Run:  node --test --test-reporter=tap server/backend/test/login-offer-checking.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { person, site, skip, waitFor } from "./human-world.mjs";
import { LOGIN } from "./signin-site.mjs";

const page = (body) => `<!doctype html><meta charset=utf-8><title>Shop</title><body>${body}</body>`;
const offers = (p, from = 0) => p.said("offer").slice(from).filter((o) => o.id).map((o) => o.kind);
const settled = (p, what) => waitFor(() => !p.side().offers.pending, `${what}: it is looked after no more`);
let answer = null;
site.swap.set("login.example.com/job", (q, r) => { if (q.method === "POST") { r.writeHead(202); r.end("{}"); } else answer = () => { r.writeHead(200); r.end("{}"); }; });
// `waits`: what stands there meanwhile, `then`: afterwards.
const checks = (waits, then) => page(`<div id=root><form id=f><label>E-mail <input id=u type=email></label><label>Password <input id=p type=password></label><button id=b>Sign in</button></form></div><p id=note role=alert></p>
  <script>f.addEventListener("submit", async (e) => { e.preventDefault(); const form = f; await fetch("/job", { method: "POST", body: "{}" }); ${waits}; await fetch("/job"); ${then}; });</script>`);
const wrong = "for (const x of form.elements) x.disabled = false; form.hidden = false; root.replaceChildren(form); note.textContent = 'Something went wrong'";
site.pages["/checks-off"] = checks("root.innerHTML = root.innerHTML; for (const x of f.elements) x.disabled = true", wrong);
site.pages["/checks-hidden"] = checks("form.hidden = true", wrong);
site.pages["/checks-spinner"] = checks("root.textContent = 'One moment'", wrong);
site.pages["/checks-elsewhere"] = checks("root.innerHTML = 'One moment <a id=out href=/form>Another account</a>'", "location.replace('/form')");
/** Signs in at `where`, and the website is at it. */
async function begin(p, t, where) {
  answer = null;
  await p.go(t, `${LOGIN}${where}`);
  await p.fillIn(t, { "#u": "ada@example.com", "#p": "placeholder-wrong" });
  await p.press(t, "#b");
  await waitFor(() => answer, "it is being checked");
}

test("(1) the form is still there", { skip }, async () => {
  process.env.CBASE_LOGIN_GONE_MS = "4000";
  const p = await person(), t = await p.tab(`${LOGIN}/empty`);
  for (const where of ["/checks-off", "/checks-hidden"]) {
    await begin(p, t, where);
    await settled(p, where);
    assert.deepEqual(offers(p), [], where);
    answer();
  }
});

test("(2) the form comes back", { skip }, async () => {
  process.env.CBASE_LOGIN_GONE_MS = "120000";
  const p = await person(), t = await p.tab(`${LOGIN}/empty`);
  for (const where of ["/checks-spinner", "/checks-elsewhere"]) {
    const from = p.said("offer").length;
    await begin(p, t, where);
    await settled(p, where);
    assert.deepEqual(offers(p, from), ["login"], `${where}: behind the spinner the form is gone`);
    answer();
    await p.side().offers.watched; // not its own end, two minutes later
    assert.equal(p.last("offer").id, null, `${where}: it is taken back`);
  }
  const from = p.said("offer").length;
  await begin(p, t, "/checks-elsewhere");
  await settled(p, "a link");
  const { watched } = p.side().offers;
  await p.press(t, "#out");
  await watched;
  assert.equal(p.said("offer").length, from + 1, "it stays");
  assert.equal(await p.run(t, "location.pathname"), "/form");
});
