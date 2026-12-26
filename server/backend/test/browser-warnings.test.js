// The certificate warnings somebody has clicked away (server/browser-warnings.js): which ones stand in the way of a login, and that a browser started anew has
// forgotten them. That Chromium names them, that a lock is refused and what a person hears of it: vault-fill-connection.test.js (5), with a real one.
//
//   (1) From the answer to the hosts: one that has run out and this machine itself do not count; what cannot be read counts without a name.
//   (2) A profile loses them when it is prepared for a browser, keeps those of this machine and everything else, and nothing is written when there are none.
//   (3) Before a lock asks for them, the page of a warning is left; whoever does not say how it stands counts as one that did not go. Only a tab that is
//       just changing from one page to the next is asked again.
//
// Sabotages, each red in the test of its number: `overAt` not asked, LOOPBACK matching nothing or everything (1); `withoutWarnings` returning `prefs`, or without `kept`; not called in
// browser-profiles.js (2); no state taken for a good one, `errorText`, `unreachableUrl` or a closed tab not asked, `hear` not taken away again, a page that is just changing not
// asked again, or taken for one that went (3).
//
// Run:  node --test --test-reporter=tap server/backend/test/browser-warnings.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { prepareStreamedProfile } from "../electron/server/browser-profiles.js";
import { leaveWarnings, warnedHosts, withoutWarnings } from "../electron/server/browser-warnings.js";

const NOW = Date.UTC(2030, 0, 1), chromes = (ms) => String((ms + 11_644_473_600_000) * 1000);
test("(1) which hosts stand in the way", () => {
  const later = chromes(NOW + 1000), over = chromes(NOW - 1000);
  for (const [pattern, time, hosts] of [
    ["https://bad.example.org:443,*", later, ["bad.example.org"]], ["https://bad.example.org:8443,*", later, ["bad.example.org:8443"]], ["https://[2001:db8::1]:443,*", later, ["[2001:db8::1]"]],
    ["https://bad.example.org:443,*", over, []], ["https://bad.example.org:443,*", "", ["bad.example.org"]], ["something else", later, ["?"]],
    ["https://localhost:3000,*", later, []], ["https://shop.localhost:443,*", later, []], ["https://127.0.0.1:8443,*", later, []], ["https://[::1]:443,*", later, []],
    ["https://127.0.0.1.example.org:443,*", later, ["127.0.0.1.example.org"]], ["https://localhost.example.org:443,*", later, ["localhost.example.org"]], ["https://10.0.0.7:443,*", later, ["10.0.0.7"]],
  ]) assert.deepEqual(warnedHosts([[pattern, time]], NOW), hosts, `${pattern} ${time}`);
  assert.deepEqual(warnedHosts([["https://a.example:443,*", later], ["https://a.example:443,https://b.example", later], ["https://c.example:443,*", later]], NOW), ["a.example", "c.example"]);
  assert.deepEqual(warnedHosts([], NOW), []);
});

test("(2) a browser that is started anew has forgotten them", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-warnings-")), file = path.join(dir, "Default", "Preferences");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
  prepareStreamedProfile(dir);
  const clean = read(), local = { "https://localhost:3000,*": { setting: 1 } }, cookies = { "https://a.example,*": { setting: 2 } };
  const all = { ...clean, profile: { ...clean.profile, content_settings: { x: 1, exceptions: { cookies, ssl_cert_decisions: { "https://bad.example.org:443,*": { setting: { cert_exceptions_map: { h: 1 } } }, ...local } } } } };
  fs.writeFileSync(file, JSON.stringify(all));
  assert.equal(prepareStreamedProfile(dir), true);
  assert.deepEqual(read().profile, { ...clean.profile, content_settings: { x: 1, exceptions: { cookies, ssl_cert_decisions: local } } });
  const kept = read();
  assert.equal(withoutWarnings(kept), kept, "nothing to forget, nothing to write");
  for (const odd of [{}, { profile: null }, { profile: { content_settings: { exceptions: { ssl_cert_decisions: 7 } } } }]) assert.equal(withoutWarnings(odd), odd);
});

test("(3) the page of a warning is left, any other stays, and whoever does not say how it stands counts as one that did not go", async () => {
  const bad = { securityState: "insecure-broken", certificateSecurityState: { certificateNetworkError: "net::ERR_CERT_AUTHORITY_INVALID" } }, fine = { securityState: "secure", certificateSecurityState: { certificateNetworkError: "" } };
  const warning = { unreachableUrl: "https://bad.example.org/" };
  const ask = async ({ state = null, frame = null, errorText, closed = false, changing = 0 }) => {
    const handlers = new Set(), went = [];
    let asked = 0;
    const send = async (method, params, sessionId) => {
      if (method === "Target.getTargets") return { targetInfos: closed && asked++ ? [] : [{ type: "page", targetId: "a" }, { type: "service_worker", targetId: "w" }] };
      if (method === "Target.attachToTarget") { assert.equal(params.targetId, "a"); return { sessionId: "s" }; }
      if (method === "Security.enable" && state) for (const h of handlers) h({ method: "Security.visibleSecurityStateChanged", sessionId, params: { visibleSecurityState: state } });
      if (method === "Page.getFrameTree") { if (changing-- > 0) throw new Error("Not attached to an active page"); if (!frame) throw new Error("no answer"); return { frameTree: { frame } }; }
      if (method === "Page.navigate") { went.push(params.url); return { errorText }; }
      return {};
    };
    const all = await leaveWarnings({ inside: () => ({ send }), onEvent: (h) => handlers.add(h), own: { handlers }, ended: false });
    assert.equal(handlers.size, 0, "it has stopped listening");
    return [all, ...went];
  };
  assert.deepEqual(await ask({ state: fine }), [true]);
  assert.deepEqual(await ask({ state: bad, frame: warning }), [true, "about:blank"]);
  assert.deepEqual(await ask({ state: bad, frame: warning, errorText: "net::ERR_ABORTED" }), [false, "about:blank"], "something else led it on");
  assert.deepEqual(await ask({ state: bad, frame: {} }), [true], "let through before");
  assert.deepEqual(await ask({}), [false], "it says nothing");
  assert.deepEqual(await ask({ frame: warning }), [true, "about:blank"], "its state is not known, its page is");
  assert.deepEqual(await ask({ closed: true }), [true], "closed meanwhile");
  assert.deepEqual(await ask({ frame: {}, changing: 2 }), [true], "asked while it changed to its next page, and asked again");
  assert.deepEqual(await ask({ state: bad, frame: warning, changing: 1 }), [true, "about:blank"], "it changed to a warning");
  assert.deepEqual(await ask({ frame: warning, errorText: "net::ERR_ABORTED", changing: 1 }), [false, "about:blank"], "asked again is not let through");
});
