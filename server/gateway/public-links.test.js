// Public file links (public-links.js; ops spec 2026-12-20 O1/O2). What a link reaches and what it never reaches, against a fake backend
// over real HTTP:
//   (1) the source rules are the web viewer's (web/src/lib/viewer/source.ts `checkSource`, imported as TypeScript);
//   (2) a link serves the file itself and the images its Markdown draws — no other file, nothing outside the root, at a bounded cost;
//   (3) the text is the CURRENT one (read per request), an expired, revoked or locked-owner link is dead, the brake holds; the pictures of a link that is open have their own;
//   (4) answers are no-store, files carry a sandbox CSP and nosniff;
//   (5) the signed-in side: create only for an existing file, a known expiry, revoke only one's own;
//   (8)–(13) a password on a link and the open page's question for news — described at their checks below, with their own sabotages;
//   (6) an owner's container that cannot be reached is 502 "unavailable" without the reason; a file the backend breaks off ends broken.
// Counter-tests: each sabotage (one rule removed) turns a check red.
//
// Run:  node --test server/gateway/public-links.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import * as real from "./public-links.js";
import { sameOriginRequest } from "./outerShell.js";
import { newPassword } from "./users.js";
import { fetchFromBackend, fetchJsonFromBackend } from "./proxy.js";
import { supplyFile } from "../backend/electron/server/runtime/http.js";
import { MAX_IMAGES, MAX_TARGET, drawnImages } from "./markdown-images.js";
const { checkSource, fileAllowed, shownImages, resolveRef, expiryFrom } = real;

// The web side of (1) is in web/test/viewer.test.mjs ("the gateway's public links check a source as the viewer does"), which
// compiles source.ts; here the expected answers.
test("(1) the source rules", () => {
  const samples = [
    { type: "artifact", chatId: "c1", path: "docs/a.md" },
    { type: "artifact", chatId: "c1", path: "docs/a.md", from: "c2" },
    { type: "artifact", chatId: "c1", path: "docs/a.md", from: "bad id" },
    { type: "output", chatId: "c1", path: "out.csv" },
    { type: "context", folderId: "f_1", path: "x/y.json" },
    { type: "context", folderId: "f_1", path: "../etc/passwd" },
    { type: "artifact", chatId: "c1", path: "/abs.md" },
    { type: "artifact", chatId: "c/1", path: "a.md" },
    { type: "artifact", chatId: "c1", path: "a\u0001.md" },
    { type: "secret", chatId: "c1", path: "a.md" },
    { type: "artifact", chatId: "c1", path: "" },
    null, "x", 3,
  ];
  const ok = samples.map((s) => checkSource(s) !== null);
  assert.deepEqual(ok, [true, true, false, true, true, false, false, false, false, false, false, false, false, false]);
});

const DOC = [
  "# Report",
  "![chart](img/chart.png) and ![up](../top.png)",
  "[next](other.md) <img src=\"/assets/logo.svg\"> ![r][ref]",
  "",
  "[ref]: pics/ref.webp",
  "",
  "![remote](https://example.org/x.png)",
].join("\n");

test("(2) a link reaches the file and the images its text shows — nothing else", () => {
  const s = { type: "artifact", chatId: "c1", path: "docs/report.md" };
  const images = shownImages(s, DOC);
  assert.equal(resolveRef("docs/report.md", "../top.png"), "top.png");
  assert.equal(resolveRef("report.md", "../top.png"), null, "nothing above the root");
  assert.deepEqual([...images].sort(), ["assets/logo.svg", "docs/img/chart.png", "docs/pics/ref.webp", "top.png"]);
  assert.equal(fileAllowed(s, new Set(), "docs/report.md"), true, "the file itself");
  assert.equal(fileAllowed(s, images, "docs/img/chart.png"), true, "a referenced image");
  assert.equal(fileAllowed(s, images, "docs/img/other.png"), false, "an image next to it, not referenced");
  assert.equal(fileAllowed(s, images, "docs/other.md"), false, "a linked document is not an image");
  assert.equal(fileAllowed(s, images, "../x.png"), false);
  assert.equal(fileAllowed(s, shownImages(s, null), "docs/img/chart.png"), false, "without the text, nothing next to it");
});

// What the page draws is compared with its own renderer in web/test/file-kinds.test.mjs; here what is given out by a name, and what is not.
// Counter-tests: markdown-images.js `inline` without the look for the closing bracket, `tag` without the end of the tag, the definitions
// counted without a use, no MARKDOWN_EXT => red.
test("(2b) only images the Markdown draws: whole targets and tags, used definitions, no code, no comment — and no other kind of text", () => {
  const images = (doc, path = "docs/r.md") => [...shownImages({ path }, doc)].sort();
  const doc = '![a](image%20(1).png) ![b](<my image.png> "t") ![c](a\\_b.png) ![d](x&amp;y.png) ![e](100%.png) <img src=bare.png alt=x>\n\n[r]: <ref (2).png>\n\n![f][r]';
  assert.deepEqual(images(doc), ["100%.png", "a_b.png", "bare.png", "image (1).png", "my image.png", "ref (2).png", "x&y.png"].map((n) => `docs/${n}`).sort());
  assert.deepEqual(images("- [a\\]b]: one.png\n- [two\n  lines]: two.png\n\n![a\\]b] ![x][two lines] ![&uuml;](&uuml;&#x2d;&eacute;.png)"), ["docs/one.png", "docs/two.png", "docs/\u00fc-\u00e9.png"].sort());
  for (const none of ["![a](x.png", "[a](x.png", "](x.png", "src=x.png", "<img src=x.png", '<img src="x.png" ', "[link](x.png)", '<a href="x.png">x</a>', "[r]: x.png", "`![a](x.png)`", "```\n![a](x.png)\n```", "~~~\n![a](x.png)",
    "<!-- ![a](x.png) -->", "<!--\n\n<img src=x.png>\n\n-->", "\\![a\\](x.png)", "![a](x.png b.png)", "![a](x&unheard;.png)", "![a](x.tiff)", "![a\n\nb](x.png)"]) assert.deepEqual(images(none), [], none);
  assert.deepEqual(images("![x](<../../up (1).png>) ![y](&#46;&#46;/&#46;&#46;/up.png) <img src=../../up.png>"), [], "nothing above the root, however it is written");
  for (const path of ["r.diff", "LICENSE", "r.ipynb", "r.txt", "r.html"]) assert.deepEqual(images("![a](x.png) <img src=y.png>", path), [], `${path}: the page draws no picture next to it`);
});

/** A text that counts what is read of it — and has nothing a regular expression or a search could use. */
function counted(text) {
  const t = { length: text.length, reads: 0, charCodeAt(i) { t.reads += 1; return text.charCodeAt(i); }, slice(a, b) { t.reads += b - a; return text.slice(a, b); } };
  return t;
}
// Counter-tests: `goOn` always at the next character (`spare` ignored) => red ("](\\" and more); the comment looked for each time
// (`noComment` left out) => red; the backticks without `allTicks` => red; without `full()` in the loop => red at the last part.
test("(2c) reading a hostile document costs reads in proportion to its length", (t2) => {
  const size = 200_000, most = {};
  const runs = Array.from({ length: 600 }, (_, i) => "`".repeat(i + 1)); // every length once: none has a partner
  for (const piece of [runs.join(" "), runs.reverse().join(" "), "](\\", "![a](", "![a](x ", '![a](x "', "![a](x '", "![a](x (", "![a](<", "![a](<x", "![", "[", "[a]:", "[a]: x\n", "[a\n", "[a]: x '\n", "<img ", "<img src=", '<img src="', "<img a='", "<img src=x ", "<!--", "<!-- -", "\n<!--", "\n<!-- -->",
    "`", "` ", "`a``b```c", "`".repeat(300) + " ", "\n```", "\n~~~ ", "\n> ", ">", "- ", "\n- ", "1. ", "\n#", "\n---", "- - ", "\\", "&", "![a](&", "![a](%", "![a][", "![a][b", "![a]", "![[", "]", "]](", " ", "\n", "\n\n", "![a](x)", "![a][r] ", "(", ")", "![a]((", "a"]) {
    for (const [before, after] of [["", ""], ["![a](", ")"], ["`<!--", "-->"], ["[r]: ", "\n\n![r]"]]) {
      const t = counted(before + piece.repeat(size / piece.length | 0) + after);
      drawnImages(t);
      const each = t.reads / t.length;
      assert.ok(each <= 16, `${JSON.stringify(before + piece)}: ${each.toFixed(1)} reads for each character`);
      if (each > (most.each ?? 0)) Object.assign(most, { each, piece });
    }
  }
  assert.ok(most.each > 2, "the reads are counted");
  t2.diagnostic(`at most ${most.each.toFixed(1)} reads for each character (${JSON.stringify(most.piece)})`);

  assert.deepEqual(drawnImages(`![a](${"x".repeat(MAX_TARGET + 1)}) ![b](<${"y".repeat(MAX_TARGET + 1)}>) ![c](z.png)`), ["z.png"], "a target has an end");
  const many = counted("![a](x.png)\n\n".repeat(MAX_IMAGES * 10));
  assert.equal(drawnImages(many).length, MAX_IMAGES, "a document has at most so many images");
  assert.ok(many.reads < many.length, "and is not read further");
  assert.equal(drawnImages("![a](x.png) ".repeat(MAX_IMAGES * 2)).length, MAX_IMAGES, "not even in one line");
});

// Counter-test: `remember` that works the images out each time => red.
test("(2d) the images are worked out once for a state of the text, and anew for the next", async () => {
  let now = 1_000, worked = 0;
  const files = { "docs/report.md": DOC, "docs/img/chart.png": "PNG", "docs/new.png": "NEW" };
  const s = await slice({ files, rows: [row()], clock: () => now, images: (...a) => { worked += 1; return shownImages(...a); } });
  const status = async (path) => (await s.call(`/gw/public/${TOKEN}/file?path=${encodeURIComponent(path)}`)).status;
  try {
    for (let i = 0; i < 5; i++) { now += 6_000; assert.equal(await status("docs/img/chart.png"), 200); assert.equal(await status("docs/new.png"), 404); }
    assert.equal(worked, 1);
    files["docs/report.md"] = "![n](new.png)"; now += 6_000;
    assert.deepEqual([await status("docs/new.png"), await status("docs/img/chart.png"), worked], [200, 404, 2]);
  } finally { s.close(); }
});

// ── A gateway slice over real HTTP: the routes of public-links.js, a fake store and a fake backend ──
function fakeBackend(files) {
  const server = http.createServer((req, res) => {
    server.seen.push(req.url);
    const u = new URL(req.url, "http://x");
    const p = u.searchParams.get("path");
    const m = /^\/api\/chats\/(\w+)\/(?:artifacts|outputs)\/(file|download)$/.exec(u.pathname);
    if (!m || !(p in files)) { res.writeHead(404); return res.end(); }
    if (m[2] === "file" && u.pathname.includes("/artifacts/")) {
      const binary = files[p].includes("\0"); // like the backend: the content decides
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ content: binary ? Buffer.from(files[p]).toString("base64") : files[p], encoding: binary ? "base64" : "utf8", truncated: false }));
    }
    if (p === "img/broken.png") { res.writeHead(200, { "content-type": "image/png" }); return res.write("PN", () => res.socket.destroy()); }
    if (p === "img/endless.png") { res.writeHead(200, { "content-type": "image/png" }); res.write("PN"); return res.on("close", () => { server.left += 1; }); }
    const type = p.endsWith(".svg") ? "image/svg+xml" : "image/png";
    const m2 = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
    if (m2) {
      const body = files[p].slice(Number(m2[1]), Number(m2[2]) + 1);
      res.writeHead(206, { "content-type": type, "content-range": `bytes ${m2[1]}-${m2[2]}/${files[p].length}`, "accept-ranges": "bytes" });
      return res.end(body);
    }
    res.writeHead(200, { "content-type": type, ...(server.etags[p] ? { etag: server.etags[p] } : {}) });
    res.end(files[p]);
  });
  Object.assign(server, { seen: [], left: 0, etags: {} });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

async function slice({ files, rows = [], active = () => true, perMinute = 1000, filesPerMinute, clock = () => 1_000, reach = null, awake = async () => true, secure = false, mod = real, images } = {}) {
  const backend = await fakeBackend(files);
  const store = {
    rows: [...rows],
    create(row) { this.rows.push(row); },
    list(u) { return this.rows.filter((r) => r.user_id === u); },
    byToken(t) { const r = this.rows.find((x) => x.token === t); return r ? { ...r } : null; }, // a fresh row each time, like the database
    setPassword(u, id, pw) {
      const r = this.rows.find((x) => x.user_id === u && x.id === id);
      if (r) Object.assign(r, { pass_hash: pw?.hash ?? null, pass_salt: pw?.salt ?? null });
      return !!r;
    },
    remove(u, id) { const n = this.rows.length; this.rows = this.rows.filter((r) => !(r.user_id === u && r.id === id)); return this.rows.length < n; },
  };
  const read = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b ? JSON.parse(b) : {})); });
  const links = mod.publicLinks({
    isAwake: awake, fromElsewhere: (req) => !sameOriginRequest(req), readBody: read, secure,
    store, isActive: active, backend: reach ?? (async () => ({ port: backend.address().port })),
    fetchJson: fetchJsonFromBackend, fetchRaw: fetchFromBackend, sharePage: () => Buffer.from("<!DOCTYPE html><!--cbase-share-->"),
    brake: mod.brake({ perMinute, clock }), fileBrake: filesPerMinute ? mod.brake({ perMinute: filesPerMinute, clock }) : undefined, clock, images,
  });
  const gw = http.createServer(async (req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    if (await links.handlePublic(req, res, p, req.method, String(req.headers["x-a"] ?? "a1"))) return;
    const user = req.headers["x-user"];
    if (user && (await links.handleOwn(req, res, p, req.method, user, read))) return;
    res.writeHead(418); res.end();
  });
  await new Promise((r) => gw.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${gw.address().port}`;
  const call = async (path, init) => { const r = await fetch(base + path, init); return { status: r.status, headers: r.headers, body: await r.text() }; };
  return { store, files, call, base, backend, close: () => { gw.close(); backend.close(); } };
}

const TOKEN = "T".repeat(32);
const row = (over = {}) => ({ id: "l1", token: TOKEN, user_id: "u1", source: JSON.stringify({ type: "artifact", chatId: "c1", path: "docs/report.md" }), name: "report.md", created_at: 0, expires_at: null, ...over });

test("(3)(4) the current text, the referenced image, the headers — and the dead links", async () => {
  const files = { "docs/report.md": DOC, "docs/img/chart.png": "PNG", "docs/img/other.png": "SECRET", "assets/logo.svg": "<svg/>" };
  const s = await slice({ files, rows: [row()] });
  try {
    let r = await s.call(`/gw/public/${TOKEN}`);
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.body).text, DOC);
    assert.equal(r.headers.get("cache-control"), "no-store");
    files["docs/report.md"] = DOC + "\nmore";
    r = await s.call(`/gw/public/${TOKEN}`);
    assert.equal(JSON.parse(r.body).text, DOC + "\nmore", "always the current state (O1)");

    r = await s.call(`/gw/public/${TOKEN}/file?path=docs%2Fimg%2Fchart.png`);
    assert.equal(r.status, 200); assert.equal(r.body, "PNG");
    assert.match(r.headers.get("content-security-policy") ?? "", /^sandbox;/);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("cache-control"), "no-store");
    r = await s.call(`/gw/public/${TOKEN}/file?path=docs%2Fimg%2Fother.png`);
    assert.equal(r.status, 404, "an image not in the text");
    assert.ok(!r.body.includes("SECRET"));

    r = await s.call(`/s/${TOKEN}`);
    assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
    assert.match(r.headers.get("content-security-policy") ?? "", /^sandbox allow-scripts /, "the page runs in an opaque origin");
    assert.match(r.headers.get("content-security-policy") ?? "", /connect-src 'self'; frame-src about: data:;/, "and asks only this origin (its link, for news)");
    const embedded = /<script type="application\/json" id="cbase-share">([^<]*)<\/script>/.exec(r.body);
    assert.ok(embedded, "the file's data is in the page");
    assert.ok(!embedded[1].includes("<"), "no `<` of the document breaks out of the data block");
    assert.equal(JSON.parse(embedded[1]).text, DOC + "\nmore");
    assert.equal((await s.call(`/s/${"U".repeat(32)}`)).status, 404, "the page of an unknown token says so");

    assert.equal((await s.call(`/gw/public/${"U".repeat(32)}`)).status, 404, "unknown token");
  } finally { s.close(); }

  const expired = await slice({ files, rows: [row({ expires_at: 999 })] });
  try { assert.equal((await expired.call(`/gw/public/${TOKEN}`)).status, 404, "expired"); } finally { expired.close(); }
  const locked = await slice({ files, rows: [row()], active: () => false });
  try { assert.equal((await locked.call(`/gw/public/${TOKEN}`)).status, 404, "owner locked"); } finally { locked.close(); }
  const braked = await slice({ files, rows: [row()], perMinute: 2 });
  try {
    await braked.call(`/gw/public/${TOKEN}`); await braked.call(`/gw/public/${TOKEN}`);
    assert.equal((await braked.call(`/gw/public/${TOKEN}`)).status, 429, "the brake");
  } finally { braked.close(); }
});

test("(3) the pictures of an open link have a brake of their own: many of them, or an office behind one address, come through", async () => {
  const names = Array.from({ length: 150 }, (_, i) => `docs/i${i}.png`);
  const files = { "docs/report.md": names.map((n) => `![x](${n.slice(5)})`).join("\n"), "docs/other.png": "SECRET", ...Object.fromEntries(names.map((n) => [n, "PNG"])) };
  const { hash, salt } = await newPassword(PW);
  const locked = "L".repeat(32);
  const s = await slice({ files, rows: [row(), row({ id: "l2", token: locked, pass_hash: hash, pass_salt: salt })], perMinute: 120 });
  const fetchFile = (token, path, more = "") => s.call(`/gw/public/${token}/file?path=${encodeURIComponent(path)}${more}`).then((r) => r.status);
  const statuses = async (n, ask) => { const all = []; for (let i = 0; i < n; i++) all.push(await ask(i)); return [...new Set(all)]; };
  try {
    assert.deepEqual(await statuses(150, (i) => fetchFile(TOKEN, names[i])), [200]);
    assert.equal((await s.call(`/s/${TOKEN}`)).status, 200, "the pictures took the page's turns");
    // Whoever tries addresses, or has not got the password, stays with the narrow one: 119 more, then no further.
    assert.deepEqual(await statuses(60, () => fetchFile("U".repeat(32), names[0])), [404]);
    assert.deepEqual(await statuses(59, () => fetchFile(locked, names[0], "&k=9999999.x")), [401]);
    assert.deepEqual([await fetchFile("U".repeat(32), names[0]), await fetchFile(locked, names[0]), (await s.call(`/gw/public/${TOKEN}`)).status], [429, 429, 429]);
    assert.equal(await fetchFile(TOKEN, names[1]), 200);
  } finally { s.close(); }
  // And it is one.
  const few = await slice({ files, rows: [row()], filesPerMinute: 3 });
  try {
    for (const status of [200, 200, 200, 429]) assert.equal((await few.call(`/gw/public/${TOKEN}/file?path=docs%2Fi1.png`)).status, status);
    assert.equal((await few.call(`/gw/public/${TOKEN}`)).status, 200);
  } finally { few.close(); }
  let now = 0;
  const own = real.fileBrake({ clock: () => now });
  let served = 0;
  while (served < 100_000 && own("a")) served++;
  assert.ok(served >= 15 * 12 && served <= 5_000, `${served} a minute`);
  now = 60_000;
  assert.equal(own("a"), true);
});

test("(5) create, list, revoke — only one's own, only existing files, only known expiries", async () => {
  const s = await slice({ files: { "docs/report.md": DOC } });
  const post = (body, user = "u1") => s.call("/gw/links", { method: "POST", headers: { "x-user": user, "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const source = { type: "artifact", chatId: "c1", path: "docs/report.md" };
    assert.equal((await post({ source, expires: "5y" })).status, 400);
    assert.equal((await post({ source: { ...source, path: "../x" }, expires: "7d" })).status, 400);
    assert.equal((await post({ source: { ...source, path: "nope.md" }, expires: "7d" })).status, 404, "a file that does not exist");
    const made = JSON.parse((await post({ source, expires: "7d" })).body).link;
    assert.equal(made.expiresAt, 1_000 + 7 * 86_400_000);
    assert.match(made.url, /^\/s\/[A-Za-z0-9_-]{32}$/);
    const listed = JSON.parse((await s.call(`/gw/links?source=${encodeURIComponent(JSON.stringify(source))}`, { headers: { "x-user": "u1" } })).body).links;
    assert.deepEqual(listed.map((l) => l.id), [made.id]);
    assert.equal((await s.call(`/gw/links/${made.id}`, { method: "DELETE", headers: { "x-user": "u2" } })).status, 404, "another user's link");
    assert.equal((await s.call(`/gw/public/${made.url.slice(3)}`)).status, 200);
    assert.equal((await s.call(`/gw/links/${made.id}`, { method: "DELETE", headers: { "x-user": "u1" } })).status, 200);
    assert.equal((await s.call(`/gw/public/${made.url.slice(3)}`)).status, 404, "revoked");
  } finally { s.close(); }
  assert.equal(expiryFrom("never", 5), null);
  assert.equal(expiryFrom("1d", 5), 5 + 86_400_000);
});

// Sabotage: `deps.backend` without the catch => the error reaches the caller (index.js answered 500 with its text).
test("(6) the owner's container cannot be reached — 502 without the reason on all three addresses; a file broken off by the backend ends broken", async () => {
  const s = await slice({ files: { "docs/report.md": DOC }, rows: [row()], reach: async () => { throw new Error("docker run -v SECRET failed"); } });
  try {
    for (const path of [`/gw/public/${TOKEN}`, `/gw/public/${TOKEN}/file?path=docs%2Freport.md`, `/s/${TOKEN}`]) {
      const r = await s.call(path);
      assert.equal(r.status, 502, path);
      assert.match(r.body, /"error":"unavailable"/, path);
      assert.ok(!/docker|SECRET/.test(r.body), r.body);
    }
  } finally { s.close(); }
  const b = await slice({ files: { "img/broken.png": "PNG" }, rows: [row({ source: JSON.stringify({ type: "artifact", chatId: "c1", path: "img/broken.png" }) })] });
  try { await assert.rejects(b.call(`/gw/public/${TOKEN}/file?path=img%2Fbroken.png`)); } finally { b.close(); }
});

// Sabotage: pipeFromBackend without the look at `res.destroyed` => red (2 requests); without `res.on("close")` => red (0 left).
test("(7) a visitor who leaves takes the way to the backend down; one who left during the wait opens none", async () => {
  const source = (path) => row({ source: JSON.stringify({ type: "artifact", chatId: "c1", path }) });
  const visit = (s, path) => {
    const req = http.get(`${s.base}/gw/public/${TOKEN}/file?path=${encodeURIComponent(path)}`, { agent: false });
    req.on("error", () => {});
    return req;
  };
  const roundTrips = async (s, until = () => false) => { for (let i = 0; i < 50 && !until(); i++) await s.call("/"); };

  let arrived, open;
  const waiting = new Promise((r) => { arrived = r; });
  const gate = new Promise((r) => { open = r; });
  let port = 0;
  const w = await slice({ files: { "img/a.png": "PNG" }, rows: [source("img/a.png")], reach: async () => { arrived(); await gate; return { port }; } });
  port = w.backend.address().port;
  try {
    const gone = visit(w, "img/a.png");
    await waiting;
    gone.destroy();
    await roundTrips(w);
    open();
    assert.equal((await w.call(`/gw/public/${TOKEN}/file?path=img%2Fa.png`)).body, "PNG");
    assert.equal(w.backend.seen.length, 1, "asked the backend for a visitor who had left");
  } finally { w.close(); }

  const s = await slice({ files: { "img/endless.png": "" }, rows: [source("img/endless.png")] });
  try {
    const req = visit(s, "img/endless.png");
    await new Promise((r) => req.on("response", (res) => { res.on("error", () => {}); res.once("data", r); }));
    req.destroy();
    await roundTrips(s, () => s.backend.left > 0);
    assert.equal(s.backend.left, 1);
  } finally { s.backend.closeAllConnections(); s.close(); }
});

// Counter-tests: a list of text extensions instead of the content (currentText `if (!["md"].includes(ext(source.path)))`) => red at the first
// name; without the NUL check on an output => red at x.epub2; "key" back in DRAWN_FROM_ADDRESS => red; `outputText` without the byte order
// marks => red; without `maybeText` => red (the video is read as text).
test("(14) what is text is decided by the content — of an artifact and of an output; media are not read for it", async () => {
  const names = { "a.py": "print(1)\n", "b.ipynb": "{}", "c.patch": "+x\n", "d.tf": "x = 1\n", LICENSE: "MIT\n", "e.jsonl": "{}\n", "f.unheard": "words\n", "x.epub2": "PK\0\u0001", "g.csv": "a,b\n", "id.key": "-----BEGIN placeholder-----\n", "deck.key": "PK\u0003\u0004\0" };
  for (const type of ["artifact", "output"]) {
    for (const [path, content] of Object.entries(names)) {
      const s = await slice({ files: { [path]: content }, rows: [row({ source: JSON.stringify({ type, chatId: "c1", path }) })] });
      try { assert.equal(JSON.parse((await s.call(`/gw/public/${TOKEN}`)).body).text, content.includes("\0") ? null : content, `${type} ${path}`); } finally { s.close(); }
    }
    if (type === "output") {
      const le = Buffer.from("\ufeffwords \u00e4", "utf16le"), be = Buffer.from(le).swap16();
      for (const bytes of [le, be, Buffer.from([0xff, 0xfe, 0, 0, 0x41, 0, 0, 0])]) {
        const s = await slice({ files: { "a.log": bytes }, rows: [row({ source: JSON.stringify({ type, chatId: "c1", path: "a.log" }) })] });
        try { assert.equal(JSON.parse((await s.call(`/gw/public/${TOKEN}`)).body).text, bytes.length > 8 ? "words \u00e4" : null, "UTF-16 by its byte order mark"); } finally { s.close(); }
      }
    }
    const s = await slice({ files: { "clip.mp4": "moving" }, rows: [row({ source: JSON.stringify({ type, chatId: "c1", path: "clip.mp4" }) })] });
    try {
      assert.equal(JSON.parse((await s.call(`/gw/public/${TOKEN}`)).body).text, null);
      assert.equal(s.backend.seen.length, 1, "only its head");
    } finally { s.close(); }
  }
});

// Against the backend's own way of serving a file (runtime/http.js supplyFile).
// Counter-tests: pipeFromBackend without `if-range` or without the headers in `parts` => red; `partAsked` that asks for the part without a
// condition it does not understand => red; the limit only for a whole file, or for media too => red.
test("(15) parts of a file: of one state only, with their place — and the limit of size holds for them, but not for audio and video", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-public-parts-"));
  const types = { mp4: "video/mp4", mp3: "audio/mpeg", zip: "application/zip" };
  const backend = http.createServer((req, res) => {
    const name = new URL(req.url, "http://x").searchParams.get("path");
    supplyFile(res, { path: path.join(dir, name) }, { "Content-Type": types[name.split(".").pop()] });
  });
  await new Promise((r) => backend.listen(0, "127.0.0.1", r));
  const visit = async (name, headers = {}, more = "") => {
    const s = await slice({ files: {}, rows: [row({ source: JSON.stringify({ type: "output", chatId: "c1", path: name }) })], reach: async () => ({ port: backend.address().port }) });
    try {
      const r = await fetch(`${s.base}/gw/public/${TOKEN}/file?path=${name}${more}`, { headers });
      const body = Buffer.from(await r.arrayBuffer());
      return { status: r.status, body: body.length < 100 ? body.toString() : body.length, ...Object.fromEntries(["etag", "content-range", "accept-ranges", "content-length"].map((h) => [h, r.headers.get(h)])) };
    } finally { s.close(); }
  };
  const write = (name, text) => { fs.writeFileSync(path.join(dir, "next"), text); fs.renameSync(path.join(dir, "next"), path.join(dir, name)); };
  try {
    write("a.mp3", "AAAAAAAAAA");
    const first = await visit("a.mp3", { range: "bytes=0-4" });
    assert.deepEqual([first.status, first.body, first["content-range"], first["accept-ranges"]], [206, "AAAAA", "bytes 0-4/10", "bytes"]);
    assert.match(first.etag ?? "", /^"[^"]+"$/, "the state the part is of");
    assert.equal((await visit("a.mp3", { range: "bytes=5-9", "if-range": first.etag })).status, 206, "the same state");
    write("a.mp3", "BBBBBBBBBB");
    for (const only of [first.etag, "Thu, 24 Dec 2026 05:00:00 GMT", `W/${first.etag}`]) {
      const next = await visit("a.mp3", { range: "bytes=5-9", "if-range": only });
      assert.deepEqual([next.status, next.body], [200, "BBBBBBBBBB"], `another state is never half of a file (${only})`);
      assert.notEqual(next.etag, first.etag);
    }
    const outside = await visit("a.mp3", { range: "bytes=10-" });
    assert.deepEqual([outside.status, outside["content-range"]], [416, "bytes */10"], "a part it does not have names the size");

    const large = real.FILE_LIMIT + 1;
    for (const name of ["large.mp4", "large.mp3", "large.zip"]) { write(name, ""); fs.truncateSync(path.join(dir, name), large); }
    for (const headers of [{}, { range: "bytes=0-" }, { range: "bytes=0-1" }, { range: "bytes=-2" }]) {
      const r = await visit("large.zip", headers);
      assert.deepEqual([r.status, r["content-range"]], [413, null], `another kind of file: ${JSON.stringify(headers)}`);
    }
    for (const name of ["large.mp4", "large.mp3"]) {
      assert.deepEqual([(await visit(name, { range: "bytes=0-1" })).status, (await visit(name, { range: "bytes=0-" })).body], [206, large], name);
      const down = await visit(name, {}, "&download=1");
      assert.deepEqual([down.status, down.body, down["content-length"]], [200, large, String(large)], `${name}: the page's download`);
    }
  } finally { backend.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── A password on a link (8)–(11), an open page asking for news (12) ──
// Written as checks over a module, so the same lines judge the sabotaged copies at the end.
const PW = "open sesame";
const SVG = "assets/logo.svg";
const at = (address, more = {}) => ({ headers: { "x-a": address, ...more } });
const guess = (s, password, address = "v1", headers = {}) =>
  s.call(`/gw/public/${TOKEN}/unlock`, { method: "POST", headers: { "x-a": address, "content-type": "application/json", ...headers }, body: JSON.stringify({ password }) });
const cookieOf = (r) => /^cbase_link=[^;]+/.exec(r.headers.get("set-cookie") ?? "")?.[0] ?? "";
const dataOf = (r) => JSON.parse(/<script type="application\/json" id="cbase-share">([^<]*)<\/script>/.exec(r.body)[1]);
const page = (s, cookie = "") => s.call(`/s/${TOKEN}`, at("v1", cookie ? { cookie } : {}));
const own = (s, path, method, body) => s.call(`/gw/links${path}`, { method, headers: { "x-user": "u1", "content-type": "application/json" }, body: JSON.stringify(body) });

/** (8) Without the password no address says anything about the file; with it the page, its data, images and ranges work. */
async function lockCheck(mod) {
  const s = await slice({ mod, secure: true, files: { "docs/report.md": DOC, [SVG]: "0123456789" }, rows: [row({ expires_at: 5_000_000 })] });
  try {
    assert.equal((await own(s, "/l1/password", "PUT", { password: PW })).status, 200);
    const file = `/gw/public/${TOKEN}/file?path=${encodeURIComponent(SVG)}`;
    s.backend.seen.length = 0;
    for (const path of [`/s/${TOKEN}`, `/s/${TOKEN}/`, `/gw/public/${TOKEN}`, `/gw/public/${TOKEN}?have=x`, file, `/gw/public/${TOKEN}/file?path=docs%2Freport.md`, `${file}&k=9999999.x`]) {
      const r = await s.call(path);
      assert.equal(r.status, 401, path);
      assert.doesNotMatch(r.body + JSON.stringify([...r.headers]), /report|docs|logo|5000000|u1|Report/, path);
      assert.equal(r.headers.get("cache-control"), "no-store");
      // A player's question for a part is no way around it: the same refusal, no byte and no size.
      for (const range of ["bytes=0-", "bytes=2-4", "bytes=-3"]) {
        const part = await s.call(path, { headers: { range } });
        assert.deepEqual([part.status, part.body, ...["content-range", "accept-ranges", "etag"].map((h) => part.headers.get(h))], [401, r.body, null, null, null], `${path} ${range}`);
      }
    }
    assert.deepEqual(s.backend.seen, [], "asked the owner's container for a visitor without the password");
    const form = await page(s);
    assert.deepEqual(dataOf(form), { error: "password" });
    assert.doesNotMatch(form.headers.get("content-security-policy"), /sandbox|img-src/, "the form runs on this origin, without anything of the file");

    const wrong = await guess(s, "open sesame!");
    assert.deepEqual([wrong.status, wrong.headers.get("set-cookie")], [401, null]);
    const right = await guess(s, PW);
    assert.equal(right.status, 200);
    assert.match(right.headers.get("set-cookie"), new RegExp(`^cbase_link=[\\w.-]+; Path=/s/${TOKEN}; HttpOnly; SameSite=Lax; Max-Age=4999; Secure$`), "until the link ends, this link only");
    const cookie = cookieOf(right);

    const open = await page(s, cookie);
    assert.equal(open.status, 200);
    assert.match(open.headers.get("content-security-policy"), /^sandbox /, "with the file in it the page is sandboxed as ever");
    const { text, key } = dataOf(open);
    assert.equal(text, DOC);
    const k = `&k=${encodeURIComponent(key)}`;
    assert.equal((await s.call(file + k)).body, "0123456789");
    assert.match((await s.call(file + k)).headers.get("content-disposition"), /^inline;/);
    assert.match((await s.call(`${file}${k}&download=1`)).headers.get("content-disposition"), /^attachment; filename="logo.svg"/);
    const part = await s.call(file + k, { headers: { range: "bytes=2-4" } });
    assert.deepEqual([part.status, part.body], [206, "234"]);
    assert.equal(JSON.parse((await s.call(`/gw/public/${TOKEN}?${k}`)).body).text, DOC);
    // One does not pass for the other: an address that got around does not open the page.
    assert.equal((await page(s, `cbase_link=${key}`)).status, 401, "the key as a cookie");
    assert.equal((await s.call(`${file}&k=${encodeURIComponent(cookie.slice("cbase_link=".length))}`)).status, 401, "the cookie as a key");
    const [until, mac] = key.split(".");
    assert.equal((await s.call(`${file}&k=${Number(until) + 1}.${mac}`)).status, 401, "a later end than granted");
  } finally { s.close(); }
}

/** (9) Set, changed and removed at the same address; what was open is closed at once; the password never comes back. */
async function changeCheck(mod) {
  let now = 1_000;
  const s = await slice({ mod, clock: () => now, files: { "docs/report.md": DOC } });
  const source = { type: "artifact", chatId: "c1", path: "docs/report.md" };
  try {
    assert.equal((await own(s, "", "POST", { source, expires: "7d", password: "short" })).status, 400);
    const made = JSON.parse((await own(s, "", "POST", { source, expires: "7d", password: PW })).body).link;
    assert.equal(made.protected, true);
    Object.assign(s.store.rows[0], { token: TOKEN });
    assert.doesNotMatch(JSON.stringify(s.store.rows), new RegExp(PW), "kept only as a hash");
    const enter = async (password) => { const c = cookieOf(await guess(s, password)); const r = await page(s, c); return { c, status: r.status, key: r.status === 200 ? dataOf(r).key : "" }; };
    const status = async (v) => [(await page(s, v.c)).status, (await s.call(`/gw/public/${TOKEN}?k=${encodeURIComponent(v.key)}`)).status];

    const first = await enter(PW);
    assert.deepEqual(await status(first), [200, 200]);
    for (const bad of [{}, { password: "" }, { password: "short" }, { password: 12345678 }]) assert.equal((await own(s, `/${made.id}/password`, "PUT", bad)).status, 400, JSON.stringify(bad));
    assert.equal((await s.call(`/gw/links/${made.id}/password`, { method: "PUT", headers: { "x-user": "u2" }, body: JSON.stringify({ password: null }) })).status, 404, "another user's link");
    const changed = await own(s, `/${made.id}/password`, "PUT", { password: "another one" });
    assert.equal(JSON.parse(changed.body).link.protected, true);
    assert.deepEqual(await status(first), [401, 401], "changed");
    assert.equal((await enter(PW)).status, 401, "the old password");
    const second = await enter("another one");
    assert.deepEqual(await status(second), [200, 200]);
    await own(s, `/${made.id}/password`, "PUT", { password: "another one" });
    assert.deepEqual(await status(second), [401, 401], "set again, even the same");

    const third = await enter("another one");
    now += 13 * 3600_000;
    assert.deepEqual(await status(third), [401, 401], "after its time");

    const listed = await s.call("/gw/links", { headers: { "x-user": "u1" } });
    assert.doesNotMatch(listed.body + changed.body, /pass|hash|salt|another/);
    assert.equal(JSON.parse(listed.body).links[0].protected, true);
    assert.equal(JSON.parse((await own(s, `/${made.id}/password`, "PUT", { password: null })).body).link.protected, false);
    assert.equal((await page(s)).status, 200, "open again");
    assert.equal(dataOf(await page(s)).key, undefined);

    await own(s, `/${made.id}/password`, "PUT", { password: PW });
    const last = await enter(PW);
    assert.equal(last.status, 200);
    await s.call(`/gw/links/${made.id}`, { method: "DELETE", headers: { "x-user": "u1" } });
    assert.deepEqual(await status(last), [404, 404], "revoked");
    assert.equal((await guess(s, PW)).status, 404);
  } finally { s.close(); }
}

/** (10) Guesses: exactly ten per address however many arrive at once, a lock that names its end, none from a foreign page. */
async function guessCheck(mod) {
  let now = 1_000;
  const s = await slice({ mod, clock: () => now, files: { "docs/report.md": DOC }, rows: [row()] });
  try {
    await own(s, "/l1/password", "PUT", { password: PW });
    for (const headers of [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://elsewhere.example" }, { origin: "null" }]) {
      const r = await guess(s, PW, "v1", headers);
      assert.deepEqual([r.status, r.headers.get("set-cookie")], [403, null], JSON.stringify(headers));
    }
    let wrong = 0;
    for (let round = 0; round < 40 && wrong < 11; round++) {
      const all = await Promise.all(Array.from({ length: 8 }, () => guess(s, "not this one")));
      wrong += all.filter((r) => r.status === 401).length;
      assert.ok(all.every((r) => r.status === 401 || r.status === 429));
    }
    assert.equal(wrong, 10, "guesses checked for one address");
    now += 60_000;
    const locked = await guess(s, PW);
    assert.equal(locked.status, 429, "locked, even with the right one");
    assert.deepEqual([JSON.parse(locked.body).retryAfter, locked.headers.get("retry-after")], [240, "240"]);
    assert.equal((await own(s, "/l1/password", "PUT", { password: PW })).status, 200, "the owner is not locked");
    assert.equal((await guess(s, PW, "v2")).status, 200, "nor is another address");
    // Spread over addresses: thirty for the link, then new addresses wait — one that opened it before does not.
    for (const a of ["v3", "v4", "v6"]) for (let i = 0; i < 10; i++) assert.equal((await guess(s, "not this one", a)).status, 401);
    assert.equal((await guess(s, PW, "v5")).status, 429);
    assert.equal((await guess(s, PW, "v2")).status, 200);
    now += 300_000;
    assert.equal((await guess(s, PW)).status, 200, "free again");
  } finally { s.close(); }
}

/** (11) A password set while a request waited for the owner's container counts for that request too. */
async function waitCheck(mod) {
  let arrived, open, count = 0;
  const waiting = new Promise((r) => { arrived = r; }), gate = new Promise((r) => { open = r; });
  let port = 0;
  const s = await slice({ mod, files: { "docs/report.md": DOC }, rows: [row()], reach: async () => { if (++count === 3) arrived(); await gate; return { port }; } });
  port = s.backend.address().port;
  try {
    const early = [page(s), s.call(`/gw/public/${TOKEN}`), s.call(`/gw/public/${TOKEN}/file?path=docs%2Freport.md`)];
    await waiting;
    await own(s, "/l1/password", "PUT", { password: PW });
    open();
    for (const r of await Promise.all(early)) { assert.equal(r.status, 401); assert.doesNotMatch(r.body, /Report/); }
  } finally { s.close(); }
}

/** (12) `?have=`: unchanged costs one look at the file's head, no text; a sleeping container is not woken; a new state comes whole. */
async function newsCheck(mod) {
  let asleep = false, woken = 0;
  const files = { "docs/report.md": DOC, "docs/img/chart.png": "PNG", "docs/new.png": "NEW" };
  const s = await slice({ mod, files, rows: [row()], awake: async () => !asleep, reach: async () => { woken += 1; return { port: s.backend.address().port }; } });
  s.backend.etags["docs/report.md"] = '"1"';
  const ask = async (have) => { const r = await s.call(`/gw/public/${TOKEN}?have=${have}`); return JSON.parse(r.body); };
  try {
    const { version } = dataOf(await page(s));
    s.backend.seen.length = 0;
    assert.deepEqual(await ask(version), { unchanged: true });
    assert.deepEqual(s.backend.seen.map((u) => u.split("?")[0]), ["/api/chats/c1/artifacts/download"], "the head of the file, not its text");
    woken = 0; asleep = true;
    assert.deepEqual(await ask(version), { unchanged: true });
    assert.equal(woken, 0, "a question woke the container");
    asleep = false;
    assert.equal((await s.call(`/gw/public/${TOKEN}/file?path=docs%2Fimg%2Fchart.png`)).body, "PNG");
    files["docs/report.md"] = "![n](new.png)"; s.backend.etags["docs/report.md"] = '"2"';
    const next = await ask(version);
    assert.equal(next.text, "![n](new.png)");
    assert.notEqual(next.version, version);
    assert.equal((await s.call(`/gw/public/${TOKEN}/file?path=docs%2Fnew.png`)).body, "NEW", "a picture of the new text, at once");
    assert.deepEqual(await ask(next.version), { unchanged: true });
    // A backend without ETag: the text decides.
    s.backend.etags = {};
    const plain = await ask("none");
    assert.deepEqual(await ask(plain.version), { unchanged: true });
    files["docs/report.md"] = "x";
    assert.equal((await ask(plain.version)).text, "x");
  } finally { s.close(); }
}

/** (13) The link's count of failures belongs to the password: a new one starts anew, also when a check of the old one is still running. */
async function countCheck(mod) {
  const s = await slice({ mod, files: { "docs/report.md": DOC }, rows: [row()] });
  const miss = async (addresses, each = 10) => { for (const a of addresses) for (let i = 0; i < each; i++) assert.equal((await guess(s, "not this one", a)).status, 401, a); };
  const set = (password) => own(s, "/l1/password", "PUT", { password });
  try {
    await set(PW);
    await miss(["a1", "a2", "a3"]);
    assert.equal((await guess(s, PW, "new1")).status, 429, "thirty failures lock the link for a new address");
    await set(PW);
    assert.equal((await guess(s, PW, "new1")).status, 200, "set again");
    await miss(["b1", "b2", "b3"]);
    await set(null);
    await set("another one");
    assert.equal((await guess(s, "another one", "new2")).status, 200, "removed and set");
    // A failure is being checked while the password changes: the row is another one before scrypt is done.
    await miss(["c3"], 9);
    const next = await newPassword(PW), byToken = s.store.byToken;
    s.store.byToken = function (t) { const r = byToken.call(this, t); queueMicrotask(() => s.store.setPassword("u1", "l1", next)); s.store.byToken = byToken; return r; };
    assert.equal((await guess(s, "not this one", "c3")).status, 401);
    await miss(["d1", "d2"]);
    await miss(["d3"], 9); // twenty-nine of its own
    assert.equal((await guess(s, PW, "new3")).status, 200, "the late failure counted for the new password");
    assert.equal((await guess(s, PW, "c3")).status, 429, "an address keeps its own failures");
  } finally { s.close(); }
}

test("(8) a protected link says nothing about its file without the password, and works whole with it", () => lockCheck(real));
test("(9) the password is set, changed and removed at the same address and never comes back", () => changeCheck(real));
test("(10) guesses are braked exactly, per address and per link; the owner is not", () => guessCheck(real));
test("(11) a password set during the wait for the container counts", () => waitCheck(real));
test("(13) a new password starts the link's count of failures anew", () => countCheck(real));
test("(12) an open page asks for news without the file being sent or the container woken", () => newsCheck(real));

test("counter-tests of the password and the news: each sabotage is caught", async () => {
  const passes = (check) => async (mod) => { try { await check(mod); return true; } catch { return false; } };
  await sabotaged(passes(lockCheck), {
    "the data address forgets the password": ["(!locked || grantedUntil(found.row, ", "(!locked || !data[2] || grantedUntil(found.row, "],
    "the file address forgets the password": ["(!locked || grantedUntil(found.row, ", "(!locked || data[2] || grantedUntil(found.row, "],
    "the page forgets the password": ["const open = found && (!locked || until);", "const open = !!found;"],
    "an unsigned end": ["return got.length === want.length && crypto.timingSafeEqual(got, want) ? until : 0;", "return until;"],
    "one grant for page and addresses": ["update(`${use}\\n${row.token}\\n${until}`)", "update(`${row.token}\\n${until}`)"],
    "the end is not signed": ["update(`${use}\\n${row.token}\\n${until}`)", "update(`${use}\\n${row.token}`)"],
    "the cookie outlives the link": ["Math.min(now + UNLOCK_MS, row.expires_at ?? Infinity)", "now + UNLOCK_MS"],
    "a cookie scripts can read": ['"HttpOnly", ', ""],
    "a cookie over http": ['...(deps.secure ? ["Secure"] : [])', ""],
    "the form with the file's rules": ["code === 401 ? LOCK_CSP : PAGE_CSP", "PAGE_CSP"],
  });
  await sabotaged(passes(changeCheck), {
    "a change leaves visitors in": ['createHmac("sha256", row.pass_hash)', 'createHmac("sha256", row.id)'],
    "the time is not looked at": ["if (until <= now) return 0;", ""],
    "any password will do": ['typeof p === "string" && p.length >= PASSWORD_MIN', "true"],
    "the hash is in the lists": ["protected: !!row.pass_hash,", "protected: !!row.pass_hash, pass: row.pass_hash,"],
  });
  await sabotaged(passes(guessCheck), {
    "a foreign page may guess": ["if (deps.fromElsewhere(req))", "if (false)"],
    "failures are not counted": ["guesses.failure(address, countOf(row), clock());", ""],
    "many checks at once": ["const checks = checkSlots(1);", "const checks = checkSlots(100);"],
    "a success is not remembered": ["guesses.success(address, countOf(row), clock());", ""],
  });
  await sabotaged(passes(countCheck), {
    "the count hangs on the link": ["const countOf = (row) => `${row.id} ${row.pass_salt}`;", "const countOf = (row) => row.id;"],
    "a late failure counts for the new password": ["guesses.failure(address, countOf(row), clock());", "guesses.failure(address, countOf(live(token)?.row ?? row), clock());"],
  });
  await sabotaged(passes(waitCheck), { "the state before the wait counts": ["return !!now && (now.row.pass_hash ?? null) === (row.pass_hash ?? null);", "return true;"] });
  await sabotaged(passes(newsCheck), {
    "the text is read each time": ["if (head.etag && digest(head.etag) === have) return same;", ""],
    "a question wakes the container": ["if (have !== null && !(await deps.isAwake(row.user_id).catch(() => true))) return same;", ""],
    "a new picture waits for the old text": ["    if (!still(row)) return refusal(row.token);\n    remember(row, source, t.text);", "    if (!still(row)) return refusal(row.token);"],
  });
});

test("counter-tests: each sabotage is caught", () => sabotaged(stillGreen, {
    "any file next to it": ["(relPath(requested) && images.has(requested))", "relPath(requested)"],
    "no expiry check": ["if (row.expires_at != null && row.expires_at <= clock()) return null;", ""],
    "a locked owner's link lives": ["if (!deps.isActive(row.user_id)) return null;", ""],
    "no sandbox on files": ['"content-security-policy": FILE_CSP,', ""],
    "no brake": ["if (!(file ? allowFile : allow)(addressKey(address))) {", "if (false) {"],
    "links without a file": ["if (status !== 200) { json(res, 404, { error: \"file not found\" }); return true; }", ""],
    "raw file names in the header": ["\"content-disposition\": disposition(filename, how),", "\"content-disposition\": `inline; filename=\"${filename}\"`,"],
    "the share page on the app's origin": ["export const PAGE_CSP = \"sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads; ", "export const PAGE_CSP = \""],
    "no ranges": ["headers: partAsked(req.headers)", "headers: {}"],
    "the document breaks out of the data block": ['JSON.stringify(body).replace(/</g, "\\\\u003c")', "JSON.stringify(body)"],
}));

/** Runs `check(module)` on the real module (true = its checks pass) and on a copy per sabotage, which must fail it. */
async function sabotaged(check, sabotages) {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("./public-links.js", import.meta.url), "utf8");
  const dir = fs.mkdtempSync(new URL("./.sabotage-", import.meta.url).pathname);
  try {
    assert.equal(await check(real), true, "the checks pass on the real module (else every sabotage looks caught)");
    const green = [];
    for (const [name, [a, b]] of Object.entries(sabotages)) {
      assert.equal(src.split(a).length, 2, `sabotage anchor once: ${name}`);
      const file = `${dir}/public-links-${Object.keys(sabotages).indexOf(name)}.js`;
      fs.writeFileSync(file, src.replace(a, () => b).replaceAll("from \"./", `from "${new URL("./", import.meta.url).pathname}`));
      const mod = await import(file);
      if (await check(mod)) green.push(name);
    }
    assert.deepEqual(green, [], "these sabotages stayed green");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** The checks above, against a (sabotaged) module: true if all of them still pass. */
async function stillGreen(mod) {
  const files = { "docs/report.md": DOC + "\n![u](img/Bericht%20%E2%80%93%20Q4.png)", "docs/img/other.png": "SECRET", "docs/img/Bericht \u2013 Q4.png": "0123456789" };
  const backend = await fakeBackend(files);
  const rows = [row(), row({ id: "l2", token: "E".repeat(32), expires_at: 999 }), row({ id: "l3", token: "L".repeat(32), user_id: "locked" })];
  const store = { rows, create(r) { rows.push(r); }, list: () => rows, byToken: (t) => rows.find((r) => r.token === t) ?? null, remove: () => false };
  const links = mod.publicLinks({
    store, isActive: (u) => u !== "locked", backend: async () => ({ port: backend.address().port }),
    fetchJson: fetchJsonFromBackend, fetchRaw: fetchFromBackend, sharePage: () => Buffer.from("<!--cbase-share-->"), brake: mod.brake({ perMinute: 3, clock: () => 1_000 }), clock: () => 1_000,
  });
  const gw = http.createServer(async (req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    if (await links.handlePublic(req, res, p, req.method, String(req.headers["x-a"]))) return;
    await links.handleOwn(req, res, p, req.method, "u1", async () => ({ source: { type: "artifact", chatId: "c1", path: "gone.md" }, expires: "7d" }));
  });
  await new Promise((r) => gw.listen(0, "127.0.0.1", r));
  const at = (p, a = "1", init = {}) => fetch(`http://127.0.0.1:${gw.address().port}${p}`, { ...init, headers: { "x-a": a } });
  try {
    if ((await at(`/gw/public/${TOKEN}/file?path=docs%2Fimg%2Fother.png`, "2")).status !== 404) return false;
    if ((await at(`/gw/public/${"E".repeat(32)}`, "3")).status !== 404) return false;
    if ((await at(`/gw/public/${"L".repeat(32)}`, "4")).status !== 404) return false;
    if (!/^sandbox;/.test((await at(`/gw/public/${TOKEN}/file?path=docs%2Freport.md`, "5")).headers.get("content-security-policy") ?? "")) return false;
    for (let i = 0; i < 3; i++) await at(`/gw/public/${TOKEN}`, "6");
    if ((await at(`/gw/public/${TOKEN}`, "6")).status !== 429) return false;
    if ((await at("/gw/links", "7", { method: "POST" })).status !== 404) return false;
    const named = await at(`/gw/public/${TOKEN}/file?path=${encodeURIComponent("docs/img/Bericht \u2013 Q4.png")}`, "8");
    if (named.status !== 200 || !/filename\*=UTF-8''/.test(named.headers.get("content-disposition") ?? "")) return false;
    const ranged = await fetch(`http://127.0.0.1:${gw.address().port}/gw/public/${TOKEN}/file?path=${encodeURIComponent("docs/img/Bericht \u2013 Q4.png")}`, { headers: { "x-a": "9", range: "bytes=2-4" } });
    if (ranged.status !== 206 || (await ranged.text()) !== "234") return false;
    const pageAnswer = await at(`/s/${TOKEN}`, "10");
    if (!/^sandbox /.test(pageAnswer.headers.get("content-security-policy") ?? "")) return false;
    if ((await pageAnswer.text()).includes("<img")) return false;
    return true;
  } catch { return false; /* a request that breaks is a check that fails */ } finally { gw.close(); backend.close(); }
}
