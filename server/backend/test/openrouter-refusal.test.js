// OpenRouter out of money is a limit, with ONE key and with several (providers/connectors/openrouter-refusal.js):
//   (1) 402 and the 403 of a key limit or a budget are recognised by status and field, also when the field stands beyond the characters
//       kept of the body; the text says to every reader of limits (limits.js) what it is — used-up credit, or a wait with its end. A 403
//       of another kind, a 401 and a 5xx keep the text they always had
//   (2) on the wire: refused before the stream, an error chunk inside a stream that began with 200, a 200 that is only an error — in a
//       turn of the loop engine, which does not try such a request again, and in a one-off call. Never an empty answer
//
// Counter-tests, each seen red:
//   openrouter-refusal.js: the status not asked (402 / 403); the body cut before the field is read; any 403 a limit; no reset => (1)
//   openai-chat.js: the error chunk not looked at; `j.error` of a 200 not looked at; engine.js: `err.limit` struck           => (2)
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { chooseWait, detectLimitHit } from "../electron/server/limits.js";
import { refusalError } from "../electron/server/providers/connectors/openrouter-refusal.js";
import { runChatViaEngine } from "../electron/server/providers/engine.js";
import { openRouterSpy } from "./openrouter-spy.mjs";

const RESET = Date.parse("2099-12-28T00:00:00.000Z");
const refusals = {
  credit: { code: 402, message: "Insufficient credits. Add more using https://openrouter.ai/credits" },
  tooDear: { code: 402, message: "This request requires more credits, or fewer max_tokens. You requested up to 65536 tokens, but can only afford 500." },
  key: { code: 403, message: "Key limit exceeded (total limit). Manage it using https://openrouter.ai/settings/keys" },
  budget: { code: 403, message: "Budget limit exceeded (weekly limit). Contact your org admin. $500.00 of $500.00 used; resets 2099-12-28T00:00:00.000Z." },
  field: { code: 403, message: `Refused. ${"x".repeat(900)}`, metadata: { limit_source: "guardrail" } },
  moderation: { code: 403, message: "Your input was flagged", metadata: { reasons: ["violence"] } },
  login: { code: 401, message: "User not found." },
  down: { code: 502, message: "Provider returned error" },
};
const body = (error) => JSON.stringify({ error });
/** What the readers of limits make of a text: null = no limit, "credits", or when it ends. */
function read(e) {
  const hit = detectLimitHit({ stderr: e.message });
  if (!hit.hit) return null;
  return chooseWait({ hintResetAt: hit.resetAt, creditsHint: hit.credits }).reason === "credits" ? "credits" : hit.resetAt;
}

test("(1) status and field decide, and the text says it to whoever reads limits", () => {
  const got = Object.fromEntries(Object.entries(refusals).map(([k, error]) => {
    const e = refusalError({ status: error.code, head: `HTTP ${error.code} — `, body: body(error) });
    return [k, [e.limit ?? null, read(e)]];
  }));
  assert.deepEqual(got, {
    credit: [{ source: "credits", resetAt: null }, "credits"], tooDear: [{ source: "credits", resetAt: null }, "credits"],
    key: [{ source: "key", resetAt: null }, "credits"], budget: [{ source: "key", resetAt: RESET }, RESET], field: [{ source: "guardrail", resetAt: null }, "credits"],
    moderation: [null, null], login: [null, null], down: [null, null],
  });
  assert.equal(refusalError({ status: 401, head: "HTTP 401 Unauthorized — ", body: body(refusals.login) }).message, `HTTP 401 Unauthorized — ${body(refusals.login)}`);
  assert.equal(refusalError({ status: 500, head: "HTTP 500: ", body: "<html>" }).message, "HTTP 500: <html>");
});

test("(2) refused, broken off or nothing but an error: a turn and a one-off call say it, and ask once", async () => {
  let kind = "refused", asked = 0;
  const server = http.createServer((req, res) => {
    asked++;
    let text = "";
    req.on("data", (d) => { text += d; }).on("end", () => {
      const error = refusals.tooDear; // "500" in it: what a passing failure would look like
      if (kind === "refused") { res.writeHead(error.code, { "content-type": "application/json" }); return res.end(body(error)); }
      if (!JSON.parse(text).stream) return res.end(body(error));
      res.end(`data: ${JSON.stringify({ id: "gen-1", choices: [{ delta: { content: "Beg" } }] })}\n\ndata: ${JSON.stringify({ id: "gen-1", error, choices: [{ delta: { content: "" }, finish_reason: "error" }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-or-refusal-"));
  try {
    const conn = openRouterSpy({ baseUrl: `http://127.0.0.1:${server.address().port}`, models: [{ id: "a/b", label: "B" }] });
    for (kind of ["refused", "inside 200"]) {
      asked = 0;
      let handle;
      const res = await runChatViaEngine(conn, {
        spec: { cwd: root, input: "x", systemPrompt: "", addDirs: [], permissionMode: "bypassPermissions", mcpServers: {}, model: "a/b", effort: "", engine: {}, transcript: [] },
        onSpawn: (h) => { handle = h; }, onEvent: (e) => { if (e.type === "result") handle.cbaseEndInput(); },
      });
      const said = [res.stderr, res.errorText, res.resultText].filter(Boolean).join("\n");
      assert.deepEqual([read(new Error(said)), asked], ["credits", 1], `${kind}: ${said}`);
      await assert.rejects(conn.runOnce("x", { model: "a/b" }), (e) => { assert.deepEqual([read(e), e.limit], ["credits", { source: "credits", resetAt: null }]); return true; }, kind);
    }
  } finally {
    server.closeAllConnections(); server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
