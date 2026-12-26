// The one definition of an open chat's history (lib/history-reconcile.ts): the rows up to the state the last "connected" named, plus that
// event, plus every event after it. Checked with random turns against the only reference there is, a full reload: a small server writes
// rows and sends events like runs/do-run.js (text, thinking, tools with late results, monitors, messages from another client, approvals),
// the client loses its stream at random places, its requests are answered late, it loads older pages and gets errors of its own in
// between; now and then a row is deleted in a gap. Whenever nothing is on the way, the history must hold what a reload would show: nothing twice, nothing missing, same order.
//
// Thinking has no buffer on the server: what ran while the stream was down is missing until the next load. It must not stand twice.
//
// Counter-tests (built in): the events run past the rows being fetched; a row behind the state of the "connected" is taken along; an
// older page rebuilds the history from rows instead of standing before it.
//
// Run:  node --test web/test/history-order.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { historyHook } from "./fixtures/history-hook.mjs";

const SEQUENCES = 10_000, CHAT = "c1";
/** mulberry32: the same sequences on every run. */
const random = (a) => () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const js = (o) => JSON.stringify(o);
const isError = (b) => b.role === "assistant" && b.blocks.length > 0 && b.blocks.every((x) => x.kind === "error");

/** What one reads: the texts as one (a block border is no difference), tools with their result, cards with their state. `started`: a
 *  tool whose arguments are still being streamed, it stands in no row yet. */
function picture(bubbles, started) {
  const out = [];
  let reply = false;
  for (const b of bubbles) {
    if (isError(b)) continue;
    if (b.role !== "assistant") { reply = false; out.push(`${b.role}:${b.label ?? b.blocks[0]?.text ?? b.approval?.requestId ?? ""}${b.approval ? `:${b.approval.ruling?.behavior ?? "open"}` : ""}`); continue; }
    for (const x of b.blocks) {
      if (x.kind === "thinking" || (started && x.id === started)) continue;
      if (!reply) { out.push(""); reply = true; }
      out[out.length - 1] += x.kind === "tool" ? `[${x.id}=${x.result ?? ""}]` : x.text;
    }
  }
  return out.join("|");
}
const thoughts = (bubbles) => bubbles.flatMap((b) => b.blocks.filter((x) => x.kind === "thinking").map((x) => x.text)).join("").match(/<h\d+>/g) ?? [];

/** A turn as steps: each writes its rows, moves the buffer and names its event, in one go like on the server. */
function script(rnd, server) {
  const pick = (n) => Math.floor(rnd() * n), steps = [];
  let n = 0;
  const step = (evt, effect) => steps.push(() => { effect?.(); return evt; });
  const delta = (type, key, text, effect) => step({ type: "stream_event", event: { type: "content_block_delta", delta: { type, [key]: text } } }, effect);
  const blocks = (...content) => ({ type: "assistant", message: { content } });
  const late = [];
  step({ type: "harness", subtype: "user_message", text: "<q>", attachments: [] }, () => server.add("user", "<q>"));
  step({ type: "harness", subtype: "run_started" }, () => { server.running = true; });
  for (let i = 0, m = 3 + pick(8); i < m; i++) {
    const kind = pick(8), id = ++n;
    if (kind <= 2) {
      const parts = Array.from({ length: 1 + pick(4) }, () => `<t${++n}>`), text = parts.join("");
      for (const p of parts) delta("text_delta", "text", p, () => { server.streamText += p; });
      step(blocks({ type: "text", text }), () => { server.add("assistant", text); server.streamText = ""; });
    } else if (kind === 3) {
      const parts = Array.from({ length: 1 + pick(3) }, () => `<h${++n}>`), thinking = parts.join("");
      for (const p of parts) delta("thinking_delta", "thinking", p);
      step(blocks({ type: "thinking", thinking }), () => server.add("thinking", js({ text: thinking, parent: null })));
    } else if (kind === 4 || kind === 5) {
      const tool = `tool${id}`, input = { command: `<c${id}>` };
      step({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use", id: tool, name: "Bash" } } }, () => { server.started = tool; });
      step(blocks({ type: "tool_use", id: tool, name: "Bash", input }), () => { server.started = ""; server.add("tool", js({ name: "Bash", detail: "", id: tool, input, parent: null })); });
      const result = [{ type: "user", message: { content: [{ type: "tool_result", tool_use_id: tool, content: `<r${id}>` }] } },
        () => server.add("tool_result", js({ id: tool, result: `<r${id}>`, isError: false }))];
      if (kind === 5) late.push(result); else step(...result);
    } else if (kind === 6) {
      const text = `<m${id}>`;
      if (pick(2)) step({ type: "harness", subtype: "monitor", event: "fired", description: text }, () => server.add("monitor", js({ event: "fired", description: text })));
      else step({ type: "harness", subtype: "message_injected", text, attachments: [] }, () => server.add("user", text));
    } else {
      const requestId = `<a${id}>`, card = { requestId, toolName: "Bash", input: {} };
      step({ type: "harness", subtype: "permission_request", ...card }, () => server.add("approval", js({ ...card, tool: "Bash", coding: true })));
      late.push([{ type: "harness", subtype: "approval_ruling", requestId, behavior: "allow", origin: "user" }, () => server.add("approval_ruling", js({ requestId, behavior: "allow", origin: "user" }))]);
    }
    if (late.length && rnd() < 0.5) step(...late.shift());
  }
  late.forEach((l) => step(...l));
  return steps;
}

/** One random turn → `{ deviations, checks, gaps }`. */
async function play(H, seed) {
  const rnd = random(seed), open = [];
  const server = {
    rows: [], next: 0, running: false, streamText: "", started: "",
    add(role, text) { this.rows.push({ id: ++this.next, chatId: CHAT, role, text, ts: this.next }); },
    state() { return { total: this.rows.length, lastId: this.rows.at(-1)?.id ?? 0 }; },
    answer(p) {
      const q = new URL(p, "http://x"), before = Number(q.searchParams.get("before")) || Infinity, from = Number(q.searchParams.get("from"));
      if (q.pathname.endsWith("/delta")) return { ...this.state(), rows: this.rows.filter((r) => r.id > Number(q.searchParams.get("since"))) };
      if (!q.pathname.endsWith("/log")) return null;
      const rows = this.rows.filter((r) => r.id < before && r.id >= (from || (before === Infinity ? 5 : before - 2)));
      return { ...this.state(), older: rows.length > 0 && rows[0].id > 1, rows };
    },
  };
  for (const [role, text] of [["user", "<o1>"], ["assistant", "<o2>"], ["user", "<o3>"], ["assistant", "<o4>"], ["user", "<o5>"], ["assistant", "<o6>"]]) server.add(role, text);
  // An answer is read at the server when it is asked and arrives when the test lets it.
  H.serve((p) => new Promise((give, fail) => { const a = structuredClone(server.answer(p)); open.push(() => (a ? give(a) : fail(new Error("404")))); }));
  const rest = async () => { await new Promise((f) => setImmediate(f)); c.render(); };
  const quiet = async () => { do { while (open.length) open.shift()(); await rest(); } while (open.length || c.queue.length); };
  const c = H.chat(CHAT);
  const connected = () => c.event({ type: "harness", subtype: "connected", ...server.state(), running: server.running, streamText: server.streamText });
  const deviations = [];
  let live = true, checks = 0, gaps = 0;
  const check = (at) => {
    checks++;
    const rows = server.rows.filter((r) => r.id >= c.hook.windowOf(CHAT).firstRow);
    const want = picture([...H.buildBubbles(rows), ...(server.streamText ? [{ role: "assistant", blocks: [{ kind: "text", text: server.streamText }] }] : [])]);
    const have = picture(c.render(), server.started);
    if (have !== want) deviations.push({ at, have, want });
    const h = thoughts(c.state);
    if (new Set(h).size !== h.length) deviations.push({ at, twice: h.join("") });
  };
  void c.hook.loadChat(CHAT);
  connected();
  for (const [i, step] of script(rnd, server).entries()) {
    const evt = step();
    if (live) c.event(evt);
    if (live && rnd() < 0.1) { live = false; gaps++; }
    else if (!live && rnd() < 0.05 && server.rows.length > 7) server.rows.pop(); // a deleted row (tidied output): only seen by its count
    else if (!live && rnd() < 0.4) { live = true; connected(); }
    if (rnd() < 0.05) c.error("<e>");
    if (rnd() < 0.1) void c.hook.loadOlder();
    while (open.length && rnd() < 0.4) open.shift()();
    if (rnd() < 0.5) await rest();
    if (live && rnd() < 0.3) { await quiet(); check(i); }
  }
  if (!live) connected();
  await quiet();
  check("end");
  return { deviations, checks, gaps };
}

async function all(H, sequences) {
  const sum = { deviating: 0, checks: 0, gaps: 0, first: null };
  for (let seed = 1; seed <= sequences; seed++) {
    const { deviations, checks, gaps } = await play(H, seed);
    sum.checks += checks;
    sum.gaps += gaps;
    if (deviations.length) { sum.deviating++; sum.first ??= { seed, ...deviations[0] }; }
  }
  return sum;
}

test(`${SEQUENCES} random turns with gaps, late answers, older pages and errors: the history is what a reload shows`, async () => {
  const sum = await all(await historyHook(), SEQUENCES);
  assert.equal(sum.deviating, 0, `first: ${js(sum.first)}`);
  assert.ok(sum.gaps > SEQUENCES / 2 && sum.checks > SEQUENCES * 2, `the sequences do not reach what they claim: ${js(sum)}`);
});

const CACHE = "components/chat/chatCache";
for (const [name, replace] of Object.entries({
  "the events run past the rows that are being fetched": { [CACHE]: [["waitingRef.current.todo.push(apply);", "apply();"]] },
  "a row behind the state of the \"connected\" is taken along": { [CACHE]: [["delta.rows.filter((r) => r.id <= lastId)", "delta.rows"]] },
  "an older page replaces what came live": { [CACHE]: [["setBubbles((prev) => { const l = loginsToOlder(all.slice(0, page.length), prev); return olderBefore(l.shown, [...l.page, ...all.slice(page.length)], page); });", "setBubbles(() => buildBubbles(rows));"]] },
  "the rows do not replace what stood before the gap": { "lib/history-reconcile": [["const next = own.length ? [...fresh, ...own] : fresh;", "const next = prev.length ? prev : fresh;"]] },
})) {
  test(`counter-test: ${name}`, async () => {
    assert.ok((await all(await historyHook(replace), 200)).deviating > 0, "the random turns do not notice it");
  });
}
