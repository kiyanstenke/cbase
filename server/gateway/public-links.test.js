// Public file links (public-links.js; ops spec 2026-12-20 O1/O2). What a link reaches and what it never reaches, against a fake backend
// over real HTTP:
//   (1) the source rules are the web viewer's (web/src/lib/viewer/source.ts `checkSource`, imported as TypeScript);
//   (2) a link serves the file itself and the images its text refers to — no other file, nothing outside the root;
//   (3) the text is the CURRENT one (read per request), an expired, revoked or locked-owner link is dead, the brake holds;
//   (4) answers are no-store, files carry a sandbox CSP and nosniff;
//   (5) the signed-in side: create only for an existing file, a known expiry, revoke only one's own;
//   (6) an owner's container that cannot be reached is 502 "unavailable" without the reason; a file the backend breaks off ends broken.
// Counter-tests: each sabotage (one rule removed) turns a check red.
//
// Run:  node --test server/gateway/public-links.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { checkSource, fileAllowed, publicLinks, referencedImages, resolveRef, expiryFrom, brake } from "./public-links.js";
import { fetchFromBackend, fetchJsonFromBackend } from "./proxy.js";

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
  "[next](other.md) <img src=\"/assets/logo.svg\">",
  "[ref]: pics/ref.webp",
  "![remote](https://example.org/x.png)",
].join("\n");

test("(2) a link reaches the file and the images its text refers to — nothing else", () => {
  const s = { type: "artifact", chatId: "c1", path: "docs/report.md" };
  assert.equal(resolveRef("docs/report.md", "../top.png"), "top.png");
  assert.equal(resolveRef("report.md", "../top.png"), null, "nothing above the root");
  assert.deepEqual([...referencedImages(DOC, s.path)].sort(), ["assets/logo.svg", "docs/img/chart.png", "docs/pics/ref.webp", "top.png"]);
  assert.equal(fileAllowed(s, null, "docs/report.md"), true, "the file itself");
  assert.equal(fileAllowed(s, DOC, "docs/img/chart.png"), true, "a referenced image");
  assert.equal(fileAllowed(s, DOC, "docs/img/other.png"), false, "an image next to it, not referenced");
  assert.equal(fileAllowed(s, DOC, "docs/other.md"), false, "a linked document is not an image");
  assert.equal(fileAllowed(s, DOC, "../x.png"), false);
  assert.equal(fileAllowed(s, null, "docs/img/chart.png"), false, "without the text, nothing next to it");
});

// ── A gateway slice over real HTTP: the routes of public-links.js, a fake store and a fake backend ──
function fakeBackend(files) {
  const server = http.createServer((req, res) => {
    server.seen.push(req.url);
    const u = new URL(req.url, "http://x");
    const p = u.searchParams.get("path");
    const m = /^\/api\/chats\/(\w+)\/artifacts\/(file|download)$/.exec(u.pathname);
    if (!m || !(p in files)) { res.writeHead(404); return res.end(); }
    if (m[2] === "file") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ content: files[p], encoding: "utf8", truncated: false }));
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
    res.writeHead(200, { "content-type": type });
    res.end(files[p]);
  });
  Object.assign(server, { seen: [], left: 0 });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

async function slice({ files, rows = [], active = () => true, perMinute = 1000, clock = () => 1_000, reach = null } = {}) {
  const backend = await fakeBackend(files);
  const store = {
    rows: [...rows],
    create(row) { this.rows.push(row); },
    list(u) { return this.rows.filter((r) => r.user_id === u); },
    byToken(t) { return this.rows.find((r) => r.token === t) ?? null; },
    remove(u, id) { const n = this.rows.length; this.rows = this.rows.filter((r) => !(r.user_id === u && r.id === id)); return this.rows.length < n; },
  };
  const links = publicLinks({
    store, isActive: active, backend: reach ?? (async () => ({ port: backend.address().port })),
    fetchJson: fetchJsonFromBackend, fetchRaw: fetchFromBackend, sharePage: () => Buffer.from("<!DOCTYPE html><!--cbase-share-->"),
    brake: brake({ perMinute, clock }), clock,
  });
  const read = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b ? JSON.parse(b) : {})); });
  const gw = http.createServer(async (req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    if (await links.handlePublic(req, res, p, req.method, "a1")) return;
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
    assert.match(r.headers.get("content-security-policy") ?? "", /connect-src 'none'/, "and asks for nothing");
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

test("counter-tests: each sabotage is caught", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("./public-links.js", import.meta.url), "utf8");
  const sabotages = {
    "any file next to it": ["return referencedImages(text, source.path).has(requested);", "return true;"],
    "no expiry check": ["if (row.expires_at != null && row.expires_at <= clock()) return null;", ""],
    "a locked owner's link lives": ["if (!deps.isActive(row.user_id)) return null;", ""],
    "no sandbox on files": ['"content-security-policy": FILE_CSP,', ""],
    "no brake": ["if (!allow(addressKey(address))) { json(res, 429, { error: \"too many requests\" }); return true; }", ""],
    "links without a file": ["if (status !== 200) { json(res, 404, { error: \"file not found\" }); return true; }", ""],
    "raw file names in the header": ["\"content-disposition\": disposition(filename),", "\"content-disposition\": `inline; filename=\"${filename}\"`,"],
    "the share page on the app's origin": ["export const PAGE_CSP = \"sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads; ", "export const PAGE_CSP = \""],
    "no ranges": ["headers: range ? { range } : {}", "headers: {}"],
    "the document breaks out of the data block": ['JSON.stringify(body).replace(/</g, "\\\\u003c")', "JSON.stringify(body)"],
  };
  const dir = fs.mkdtempSync(new URL("./.sabotage-", import.meta.url).pathname);
  try {
    assert.equal(await stillGreen(await import("./public-links.js")), true, "the checks pass on the real module (else every sabotage looks caught)");
    const green = [];
    for (const [name, [a, b]] of Object.entries(sabotages)) {
      assert.equal(src.split(a).length, 2, `sabotage anchor once: ${name}`);
      const file = `${dir}/public-links-${Object.keys(sabotages).indexOf(name)}.js`;
      fs.writeFileSync(file, src.replace(a, b).replace("from \"./", `from "${new URL("./", import.meta.url).pathname}`));
      const mod = await import(file);
      if (await stillGreen(mod)) green.push(name);
    }
    assert.deepEqual(green, [], "these sabotages stayed green");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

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
