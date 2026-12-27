// The whole way of a sign-in in two processes (login-world.mjs), with a scripted browser half. The same with a real one:
// login-gateway-browser.test.js.
//   (1) a standing permission: asked, answered and signed in within ONE tool call, nobody is bothered; the gateway's log and the entry
//       know the outcome. With a one-time code: two requests, two fills, still one call
//   (2) a person: the agent's turn is over; the device opens, seals and approves; the agent is woken, the device learns the outcome
//   (2b) a field too short and a certificate warning: the device hears the number and the host with the outcome, a made-up detail not; the log has none
//   (3) `rejected`: the entry is not used again without a person, for this request and for the next; the person may confirm it
//   (4) declined on the device: the agent hears it
//   (5) the backend restarts while a request waits, while a person looks at it, and while a form is being filled in: the first is answered
//       afterwards, the second has to be opened once more (GRANT_GONE, not REQUEST_GONE), the third is `unknown` on both sides and is not repeated
//   (6) the gateway restarts while a request waits, and one is asked for while it is away
//   (7) no value in a file or a log of either side
//
// Sabotages, each seen red (most of them hang until the emergency brake: the answer never comes): another order of the bound lines in
// sealed.js, `login-outcome` not broadcast, codeNext not passed in open ⇒ (1); `waiting` empty ⇒ (5); resumeLogins without the open deliveries ⇒ (5); NONCE passed on as REQUEST_GONE (vault-grants.js) ⇒ (5); `detail` not handed to setLoginOutcome, not in loginOutcomes ⇒ (2b).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { newDevice } from "../../gateway/vault-device.mjs";
import * as store from "../electron/server/store.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { fireHooks } from "../electron/server/runs/hooks.js";
import { form, standIn } from "./login-harness.mjs";
import { TOTP, VALUE, leftBehind, world } from "./login-world.mjs";

test("a sign-in through the real gateway and the real backend", async (t) => {
  const half = standIn();
  await world(half, async (w) => {
    const { gw, ctx, url, siteNow, grace, add, STANDING, signIn, answer, open, quiet, woken, fills, booked, entry, sealedFor, approve, outcomeOf, listens } = w;
    const { chat, waitForTruthy } = ctx;
    half.seen = () => form({ browser: "main", origin: url(siteNow()), topOrigin: url(siteNow()), url: `${url(siteNow())}/sign-in` });
    await t.test("(1) a standing permission answers within the call, with the code too", async () => {
      grace(3_600_000);
      const id = await add("standing", STANDING);
      await signIn("standing");
      assert.equal((await answer("standing")).status, "signed_in");
      await booked("standing", "signed_in");
      const used = () => getMonitorEvents().filter((e) => e.kind === "info" && e.chatId === chat.id).map((e) => e.body);
      assert.deepEqual(used(), ["standing.example.com"], "used without asking, and nobody is told in cbase itself");
      assert.deepEqual([(await fills("standing"))[0].standing, (await entry(id)).domains], [true, ["example.com"]]);
      assert.deepEqual(half.filled.at(-1).value, { username: "ada", password: VALUE });
      await quiet();

      await add("code", { totp: TOTP, standing: { password: VALUE, totp: TOTP } });
      half.outcome = (r) => ({ status: r.purpose === "code" ? "signed_in" : "code_needed", domains: [] });
      // All three fields on one page: the code is a request of its own, and stays one.
      half.seen = () => form({ browser: "main", origin: url("code"), topOrigin: url("code"), fields: ["username", "password", "code"] });
      const from = half.filled.length;
      await signIn("code");
      assert.equal((await answer("code")).status, "signed_in");
      await booked("code", "signed_in", "signed_in"); // the password too, once the code has shown that it works
      assert.deepEqual(half.filled.slice(from).map((f) => [f.request.purpose, Object.keys(f.value)]), [["login", ["username", "password"]], ["code", ["code"]]]);
      assert.match(half.filled.at(-1).value.code, /^\d{6}$/);
      await quiet();
    });
    half.seen = () => form({ browser: "main", origin: url(siteNow()), topOrigin: url(siteNow()), url: `${url(siteNow())}/sign-in` });
    half.outcome = () => ({ status: "signed_in", domains: [] });
    grace(0);

    await t.test("(2) a person approves on the device", async () => {
      const id = await add("person");
      await signIn("person");
      assert.equal((await answer("person")).status, "waiting");
      await quiet();
      const grant = await approve("person", id);
      await outcomeOf(grant, "signed_in");
      await woken("person", "signed_in");
      await quiet();
      assert.deepEqual((await fills("person")).map((r) => [r.standing, r.chatId, r.entryId]), [[false, chat.id, id]]);
    });

    await t.test("(2b) what belongs to an outcome reaches the device that approved", async () => {
      const id = await add("detail");
      await signIn("detail");
      assert.equal((await answer("detail")).status, "waiting");
      await quiet();
      const told = [], cases = [["too_long", "20", "20"], ["certificate_warning", "cdn.example.org:8443", "cdn.example.org:8443"], ["certificate_warning", "Not <a> host", undefined], ["too_long", "cdn.example.org", undefined], ["second_step", "20", undefined]];
      for (const [status, detail] of cases) {
        half.outcome = () => ({ status, domains: [], detail });
        const grant = await approve("detail", id);
        await outcomeOf(grant, status);
        const { json: now } = await w.d.ask("GET", `/gw/vault/grants/${grant}`);
        told.push([now.outcome, now.detail]);
        await waitForTruthy(() => store.openLogins(chat.id).find((l) => l.origin === url("detail"))?.state === "waiting", "waits again");
      }
      const log = JSON.stringify(await fills("detail"));
      half.outcome = () => ({ status: "signed_in", domains: [] });
      await approve("detail", id);
      await woken("detail", "signed_in");
      await quiet();
      // Asked at the end, when nobody waits any more: a wrong answer is red here and holds up nothing behind it.
      assert.deepEqual(told, cases.map(([status, , heard]) => [status, heard]));
      assert.ok(!log.includes("cdn.example.org"), "in the log");
    });

    await t.test("(3) a refused password is not used again without a person", async () => {
      const id = await add("refused", STANDING);
      half.outcome = () => ({ status: "rejected", domains: [] });
      await signIn("refused");
      await booked("refused", "rejected");
      const { id: request } = await open("refused");
      assert.equal((await answer("refused")).status, "waiting");
      await waitForTruthy(() => store.loginRequest(request).status === "rejected", "on the card");
      assert.ok((await entry(id)).rejectedAt);
      assert.equal((await entry(id)).rejectedPurpose, "login");
      half.outcome = () => ({ status: "signed_in", domains: [] });
      await approve("refused", id);
      await woken("refused", "signed_in");
      await booked("refused", "rejected", "signed_in");
      await quiet();
    });

    await t.test("(4) declined on the device", async () => {
      await add("declined");
      await signIn("declined");
      const { id } = await open("declined");
      assert.equal((await w.d.ask("POST", `/gw/vault/requests/${id}/decline`, {})).status, 200);
      const no = (await w.d.ask("GET", "/gw/vault/log")).json.rows.find((r) => r.kind === "declined");
      assert.deepEqual([no.site, no.chatId], [url("declined"), chat.id], "said on the card, without an opening");
      await woken("declined", "declined");
      await quiet();
      assert.equal((await w.d.ask("POST", `/gw/vault/requests/${id}/open`, {})).code, "REQUEST_GONE");
    });

    await t.test("(5) the backend restarts", async () => {
      const again = async () => { await ctx.restart({ withBackground: true, stopNothing: true }); await fireHooks("restartGrace", {}); };
      await signIn("late");
      const waits = await open("late");
      await quiet();
      await add("late", STANDING);
      await again();
      await listens();
      await woken("late", "signed_in");
      assert.equal(store.loginRequest(waits.id).ended, "signed_in", "the same request, answered when the gateway was connected again");
      await quiet();

      const looked = await add("looked");
      await signIn("looked");
      const before = await sealedFor("looked", looked);
      await quiet();
      await again();
      assert.equal((await before.send()).code, "GRANT_GONE", "the agent still waits: the device opens the request once more");
      await approve("looked", looked);
      await woken("looked", "signed_in");
      await quiet();

      const id = await add("middle");
      await signIn("middle");
      const { id: request } = await open("middle");
      await quiet();
      half.outcome = () => new Promise(() => {});
      const grant = await approve("middle", id);
      await waitForTruthy(() => half.filled.at(-1).request.origin === url("middle"), "being filled in");
      const n = half.filled.length;
      await again();
      half.outcome = () => ({ status: "signed_in", domains: [] });
      await listens();
      await outcomeOf(grant, "unknown");
      assert.deepEqual([store.loginRequest(request).state, store.loginRequest(request).status, half.filled.length], ["waiting", "unknown", n]);
      await approve("middle", id);
      await woken("middle", "signed_in");
      await quiet();
    });

    await t.test("(6) the gateway restarts", async () => {
      const comeBack = async () => {
        await gw.start();
        const { cookie, vaultKey, keyGen, userId } = w.d;
        w.d = Object.assign(newDevice(gw.base), { cookie, vaultKey, keyGen, userId });
        await listens();
      };
      await signIn("gone");
      const waits = await open("gone");
      await quiet();
      await add("gone", STANDING);
      await add("away", STANDING);
      await gw.drain();
      await comeBack();
      await woken("gone", "signed_in");
      assert.equal(store.loginRequest(waits.id).ended, "signed_in");
      await quiet();
      await gw.drain();
      await signIn("away");
      assert.equal((await answer("away")).status, "waiting");
      await quiet();
      await comeBack();
      await woken("away", "signed_in");
      await quiet();
    });

    await t.test("(7) no value anywhere", async () => {
      await gw.drain();
      const texts = leftBehind(w, [ctx.dataRoot]);
      for (const f of fs.readdirSync(gw.data).filter((x) => x.startsWith("gateway.db"))) texts.push([f, fs.readFileSync(path.join(gw.data, f), "latin1")]);
      assert.ok(texts.some(([p]) => p.startsWith("gateway.db")) && texts.some(([p]) => /automater\.db/.test(p)));
      for (const [where, text] of texts) assert.equal(text.includes(VALUE), false, where);
    });
  });
});
