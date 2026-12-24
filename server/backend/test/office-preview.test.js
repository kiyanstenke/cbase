// Office documents in the output folder as PDF: GET /api/chats/:id/outputs/preview?path=<rel> (chats/outputs-routes.js →
// chats/office-preview.js officePdf). LibreOffice itself is not part of the test: a stand-in `soffice` (a shell script) writes a
// small PDF named like LibreOffice does and counts its runs, so the test holds what cbase does around the converter.
//
// What this guard holds:
//   (1) A deck comes back as `application/pdf`, inline, named `<name>.pdf`, `private, no-cache`; the converter got the copy with
//       its extension and its own profile.
//   (2) Cache: the same content again does not convert again; a rewritten file converts anew; two requests at once convert once.
//   (3) Refusals: not an office document => 415, no converter => 501, a converter that writes nothing => 422; a path leading out
//       of the output folder => 400/403 and the converter never runs.
//   (4) A converter that never finishes and whose child keeps the pipe open: the deadline answers 422, ends the whole process group
//       and the next document converts; two requests for the hanging document share its one run. A launcher that ends while a child
//       keeps the pipe open is done at its end, not at the deadline.
//       No work folder is left behind.
//   (5) The end of the backend process ends a running converter's group — by a signal as by process.exit.
//   (6) One conversion at a time.
//
// COUNTER-TESTS (each shown red, then restored):
//   office-preview.js `open.get(target)` -> `null` => (2) red (two requests at once convert twice) and (4) red (two runs);
//   office-preview.js `run` with `child.kill("SIGKILL")` at the deadline and waiting for `close` (the old state) => (4) red: the
//     first document never answers;
//   office-preview.js `spawn` without `trackGroup` => (4) and (5) red (the child outlives the deadline and the process);
//   runtime/process-group.js without process.on("exit", …) => (5) red for process.exit; without the signal listeners => (5) red for the signal;
//   office-preview.js `queue.then(` -> `Promise.resolve().then(` => (6) red; without `fs.promises.rm(work, …)` => (4) red;
//   office-preview.js without the look at a `.key`'s first bytes => (3) red (a private key goes to the converter);
//   office-preview.js `if (!officeKind(name)) throw failure(415, …)` removed => (3) red (a text file goes to the converter);
//   office-preview.js `e?.code === "ENOENT"` -> `false` => (3) red (no converter reads as a failed conversion, 422).
//
// Run: ./check (a single file only with the gate environment)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { spawn } from "node:child_process";
import { officePdf } from "../electron/server/chats/office-preview.js";
import { outputLocation } from "../electron/server/runs/outputs.js";
import { makeChat, makeWorkspace, withServer } from "./server-harness.mjs";

const write = (file, content) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const preview = (base, id, rel) => fetch(`${base}/api/chats/${id}/outputs/preview?path=${encodeURIComponent(rel)}`);

// The stand-in converter: arguments like soffice; it records each run (with the input's content) and writes <outdir>/<name>.pdf.
// `mode` "nothing" writes no PDF (a failed conversion); "slow" waits a moment first, so two requests overlap.
function fakeSoffice(dir, mode = "ok") {
  const log = path.join(dir, "runs.log");
  const bin = path.join(dir, "soffice");
  fs.writeFileSync(bin, `#!/bin/sh
out=""; input=""; profile=""
while [ $# -gt 0 ]; do
  case "$1" in
    --outdir) out="$2"; shift ;;
    -env:UserInstallation=*) profile="$1" ;;
    --*) ;;
    *) input="$1" ;;
  esac
  shift
done
echo "$(basename "$input") $profile $(cat "$input")" >> "${log}"
${mode === "slow" ? "sleep 0.4" : ""}
${mode === "nothing" ? "exit 0" : `name=$(basename "$input"); printf '%%PDF-1.4 converted %s\\n' "$(cat "$input")" > "$out/\${name%.*}.pdf"`}
`, { mode: 0o755 });
  return { bin, runs: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []) };
}

async function withConverter(mode, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-office-test-"));
  const fake = fakeSoffice(dir, mode);
  const before = { bin: process.env.CBASE_SOFFICE, cache: process.env.CBASE_OFFICE_CACHE };
  process.env.CBASE_SOFFICE = fake.bin;
  process.env.CBASE_OFFICE_CACHE = path.join(dir, "cache");
  try { await fn(fake); } finally {
    if (before.bin === undefined) delete process.env.CBASE_SOFFICE; else process.env.CBASE_SOFFICE = before.bin;
    if (before.cache === undefined) delete process.env.CBASE_OFFICE_CACHE; else process.env.CBASE_OFFICE_CACHE = before.cache;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("(1) a deck comes back as an inline PDF", async () => {
  await withConverter("ok", async (fake) => {
    await withServer(async ({ base, wsPath }) => {
      const ws = await makeWorkspace(base, "OP", wsPath);
      const chat = await makeChat(base, ws.id);
      write(path.join(outputLocation(chat.id), "decks", "Q4 Review.pptx"), "DECK-1");
      const r = await preview(base, chat.id, "decks/Q4 Review.pptx");
      assert.equal(r.status, 200, await r.clone().text());
      assert.equal(r.headers.get("content-type"), "application/pdf");
      assert.match(r.headers.get("content-disposition") || "", /^inline;.*Q4%20Review\.pdf|^inline;.*Q4 Review\.pdf/);
      assert.equal(r.headers.get("cache-control"), "private, no-cache");
      assert.equal(await r.text(), "%PDF-1.4 converted DECK-1\n");
      const [run] = fake.runs();
      assert.match(run, /^document\.pptx -env:UserInstallation=file:\/\/\S+\/profile DECK-1$/, "a copy with its extension and a profile of its own");
    });
  });
});

test("(2) cache: same content once, rewritten content anew, two requests at once convert once", async () => {
  await withConverter("slow", async (fake) => {
    await withServer(async ({ base, wsPath }) => {
      const ws = await makeWorkspace(base, "OQ", wsPath);
      const chat = await makeChat(base, ws.id);
      const file = path.join(outputLocation(chat.id), "deck.pptx");
      write(file, "V1");
      const [a, b] = await Promise.all([preview(base, chat.id, "deck.pptx"), preview(base, chat.id, "deck.pptx")]);
      assert.deepEqual([a.status, b.status], [200, 200]);
      assert.deepEqual([await a.text(), await b.text()], ["%PDF-1.4 converted V1\n", "%PDF-1.4 converted V1\n"]);
      assert.equal(fake.runs().length, 1, "two requests at once share one conversion");
      const again = await preview(base, chat.id, "deck.pptx");
      assert.equal(await again.text(), "%PDF-1.4 converted V1\n");
      assert.equal(fake.runs().length, 1, "the same content is not converted again");
      write(file, "V2");
      const fresh = await preview(base, chat.id, "deck.pptx");
      assert.equal(await fresh.text(), "%PDF-1.4 converted V2\n", "a rewritten deck shows its new content");
      assert.equal(fake.runs().length, 2);
    });
  });
});

test("(3) refusals: not office 415, no converter 501, nothing written 422, a path out 400/403 without a run", async () => {
  await withConverter("ok", async (fake) => {
    await withServer(async ({ base, wsPath }) => {
      const ws = await makeWorkspace(base, "OR", wsPath);
      const chat = await makeChat(base, ws.id);
      write(path.join(outputLocation(chat.id), "notes.txt"), "text");
      write(path.join(outputLocation(chat.id), "deck.pptx"), "D");
      assert.equal((await preview(base, chat.id, "notes.txt")).status, 415);
      write(path.join(outputLocation(chat.id), "server.key"), "-----BEGIN placeholder-----\n");
      assert.equal((await preview(base, chat.id, "server.key")).status, 415, "a key file is no Keynote document");
      const out = await preview(base, chat.id, "../deck.pptx");
      assert.ok([400, 403].includes(out.status), `a path out: ${out.status}`);
      assert.equal(fake.runs().length, 0, "the converter never ran");

      process.env.CBASE_SOFFICE = path.join(path.dirname(fake.bin), "missing-soffice");
      const none = await preview(base, chat.id, "deck.pptx");
      assert.equal(none.status, 501);
      assert.match((await none.json()).error, /No document converter/);
    });
  });
  await withConverter("nothing", async () => {
    await withServer(async ({ base, wsPath }) => {
      const ws = await makeWorkspace(base, "OS", wsPath);
      const chat = await makeChat(base, ws.id);
      write(path.join(outputLocation(chat.id), "deck.pptx"), "D");
      assert.equal((await preview(base, chat.id, "deck.pptx")).status, 422);
    });
  });
});

// A converter that hangs for a document with the content HANG: the launcher starts a child that inherits its pipe, notes both
// process ids and waits for it. LEAVE: the launcher writes the PDF and ends, the child stays. Anything else converts at once.
function hangingSoffice(dir) {
  const pids = path.join(dir, "pids");
  const runs = path.join(dir, "runs");
  const bin = path.join(dir, "soffice");
  fs.writeFileSync(bin, `#!/bin/sh
out=""; input=""
while [ $# -gt 0 ]; do
  case "$1" in --outdir) out="$2"; shift ;; -*) ;; *) input="$1" ;; esac
  shift
done
content=$(cat "$input")
echo "$content" >> "${runs}"
case "$content" in HANG*|LEAVE*) sleep 600 & echo "$$ $!" >> "${pids}.part"; mv "${pids}.part" "${pids}" ;; esac
case "$content" in HANG*) wait ;; esac
printf '%%PDF-1.4 %s' "$content" > "$out/document.pdf"
`, { mode: 0o755 });
  return {
    bin,
    runs: () => fs.readFileSync(runs, "utf8").trim().split("\n"),
    pids: () => (fs.existsSync(pids) ? fs.readFileSync(pids, "utf8").trim().split(/\s+/).map(Number) : []),
  };
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// Waits for `check` without a bound of its own — the ripcord is the `timeout` of the test.
const until = async (check) => { while (!check()) await new Promise((r) => setTimeout(r, 20)); };
const deck = (dir, content) => { const f = path.join(dir, `${content}.pptx`); fs.writeFileSync(f, content); return fs.openSync(f, "r"); };
const hardKill = (pids) => { for (const p of pids) { try { process.kill(p, "SIGKILL"); } catch { /* gone */ } } };

// The work folders of the conversions land in `dir/tmp` for the duration of `fn` (os.tmpdir() asks TMPDIR at every call).
async function withTmp(dir, fn) {
  const saved = process.env.TMPDIR;
  const tmp = path.join(dir, "tmp");
  fs.mkdirSync(tmp);
  process.env.TMPDIR = tmp;
  try { return await fn(() => fs.readdirSync(tmp)); } finally { if (saved === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved; }
}

test("(4) a converter that never finishes is ended with its group at the deadline, the next document converts", { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-office-hang-"));
  const fake = hangingSoffice(dir);
  const o = { cache: path.join(dir, "cache"), binary: fake.bin };
  const fds = ["HANG", "LEAVE"].map((c) => deck(dir, c));
  try {
    await withTmp(dir, async (left) => {
      const refusal = (e) => { assert.equal(e.status, 422); assert.match(e.message, /took too long/); return true; };
      // The deadline doubles until the launcher got far enough to have its child — on a loaded machine it may be ended earlier.
      let rounds = 0;
      for (let timeoutMs = 500; !fake.pids().length; timeoutMs *= 2) {
        rounds++;
        const next = deck(dir, `NEXT${rounds}`);
        fds.push(next);
        const hanging = [1, 2].map(() => assert.rejects(officePdf(fds[0], "a.pptx", { ...o, timeoutMs }), refusal));
        const queued = officePdf(next, "b.pptx", o);
        await Promise.all(hanging);
        assert.equal(fs.readFileSync((await queued).path, "utf8"), `%PDF-1.4 NEXT${rounds}`);
      }
      assert.ok(fake.runs().filter((c) => c === "HANG").length <= rounds, "both requests for the hanging document share one run");
      await until(() => !fake.pids().some(alive));

      fs.rmSync(path.join(dir, "pids"));
      // Without a deadline of its own: with the default (120 s) this file's cap would be over long before.
      assert.equal(fs.readFileSync((await officePdf(fds[1], "c.pptx", o)).path, "utf8"), "%PDF-1.4 LEAVE");
      await until(() => !fake.pids().some(alive));
      assert.deepEqual(left(), [], "no work folder is left, neither of a conversion nor of a refusal");
    });
  } finally {
    hardKill(fake.pids());
    for (const fd of fds) fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Two ways a backend ends: a signal nobody listens to (the default action), and headless.js, whose own handler calls process.exit.
for (const [way, handler, verdict] of [
  ["a signal without a handler", "", [null, "SIGTERM"]],
  ["process.exit", `process.on("SIGTERM", () => process.exit(0));`, [0, null]],
]) test(`(5) the end of the backend process ends a running converter with its group — ${way}`, { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-office-end-"));
  const fake = hangingSoffice(dir);
  const module = new URL("../electron/server/chats/office-preview.js", import.meta.url).href;
  const file = path.join(dir, "deck.pptx");
  fs.writeFileSync(file, "HANG");
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import fs from "node:fs";
    import { officePdf } from ${JSON.stringify(module)};
    ${handler}
    officePdf(fs.openSync(${JSON.stringify(file)}, "r"), "deck.pptx", ${JSON.stringify({ cache: path.join(dir, "cache"), binary: fake.bin })});
  `], { stdio: "inherit" });
  const ended = new Promise((r) => child.once("exit", (code, signal) => r([code, signal])));
  try {
    await until(() => fake.pids().length === 2);
    assert.ok(fake.pids().every(alive));
    child.kill("SIGTERM");
    assert.deepEqual(await ended, verdict);
    await until(() => !fake.pids().some(alive));
  } finally {
    child.kill("SIGKILL");
    hardKill(fake.pids());
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The converter takes a lock (mkdir) while it runs and notes when it finds it taken.
test("(6) one conversion at a time", { timeout: 60_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-office-one-"));
  const bin = path.join(dir, "soffice");
  const lock = path.join(dir, "lock");
  fs.writeFileSync(bin, `#!/bin/sh
out=""
while [ $# -gt 0 ]; do case "$1" in --outdir) out="$2"; shift ;; esac; shift; done
mkdir "${lock}" 2>/dev/null || echo taken >> "${dir}/overlap"
sleep 0.2
rmdir "${lock}" 2>/dev/null
echo pdf > "$out/document.pdf"
`, { mode: 0o755 });
  const fds = [1, 2, 3, 4].map((n) => deck(dir, `DECK${n}`));
  try {
    await Promise.all(fds.map((fd) => officePdf(fd, "a.pptx", { cache: path.join(dir, "cache"), binary: bin })));
    assert.equal(fs.existsSync(path.join(dir, "overlap")), false, "two converters ran at once");
  } finally {
    for (const fd of fds) fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
