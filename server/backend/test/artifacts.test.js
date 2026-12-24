import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  ArtifactError,
  artifactExists,
  copyChatArtifacts,
  deleteArtifact,
  initArtifacts,
  listArtifacts,
  readArtifact,
  removeChatArtifacts,
  sanitizeArtifactPath,
  writeArtifact,
} from "../electron/server/artifacts.js";

function withArtifacts(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-artifacts-"));
  initArtifacts(root);
  try { return run(root); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test("artifacts are free-form nested files of a chat", () => withArtifacts(() => {
  const created = writeArtifact("chat-a", "issues/01-login.md", "# Login\n");
  assert.equal(created.path, "issues/01-login.md");
  assert.equal(created.unchanged, false);

  const list = listArtifacts("chat-a");
  assert.equal(list.length, 1);
  assert.equal(list[0].path, "issues/01-login.md");
  assert.equal(list[0].mime, "text/markdown; charset=utf-8");

  const read = readArtifact("chat-a", "issues/01-login.md");
  assert.equal(read.content, "# Login\n");
  assert.equal(read.encoding, "utf8");
  assert.equal(read.truncated, false);
}));

test("overwriting and deleting need the current hash", () => withArtifacts(() => {
  const first = writeArtifact("chat-a", "spec.md", "v1");
  assert.throws(() => writeArtifact("chat-a", "spec.md", "v2"), (e) => e instanceof ArtifactError && e.status === 409);
  assert.throws(() => writeArtifact("chat-a", "spec.md", "v2", { expectedSha256: "stale" }), /zwischenzeitlich/);

  const second = writeArtifact("chat-a", "spec.md", "v2", { expectedSha256: first.sha256 });
  assert.equal(readArtifact("chat-a", "spec.md").content, "v2");
  assert.throws(() => deleteArtifact("chat-a", "spec.md", first.sha256), /aktuellen expectedSha256/);
  assert.deepEqual(deleteArtifact("chat-a", "spec.md", second.sha256), { path: "spec.md", deleted: true });
  assert.deepEqual(listArtifacts("chat-a"), []);
}));

test("binary content is read losslessly as base64", () => withArtifacts(() => {
  const data = Buffer.from([0, 1, 2, 250, 255]);
  writeArtifact("chat-a", "result.bin", data.toString("base64"), { encoding: "base64" });
  const read = readArtifact("chat-a", "result.bin");
  assert.equal(read.encoding, "base64");
  assert.deepEqual(Buffer.from(read.content, "base64"), data);
}));

test("manual upload: raw buffer, trimmed name, overwrite only on request", () => withArtifacts(() => {
  const bytes = Buffer.from([0, 1, 2, 250, 255]);
  const created = writeArtifact("chat-a", "image.png", bytes);
  assert.equal(created.size, 5);
  assert.deepEqual(Buffer.from(readArtifact("chat-a", "image.png").content, "base64"), bytes);

  // Without overwrite the agents' hash rule still applies …
  assert.throws(() => writeArtifact("chat-a", "image.png", Buffer.from("fresh")), (e) => e.status === 409);
  // … with overwrite the human replaces the file without a read hash.
  assert.equal(writeArtifact("chat-a", "image.png", Buffer.from("fresh"), { overwrite: true }).unchanged, false);
  const replaced = readArtifact("chat-a", "image.png");
  assert.equal(Buffer.from(replaced.content, replaced.encoding).toString(), "fresh");

  assert.equal(artifactExists("chat-a", "image.png"), true);
  assert.equal(artifactExists("chat-a", "missing.png"), false);
}));

test("uploaded file names are trimmed instead of rejected", () => {
  assert.equal(sanitizeArtifactPath("Spec v2 (final).md"), "Spec v2 (final).md");
  assert.equal(sanitizeArtifactPath("folder\\under/file.md"), "folder/under/file.md");
  assert.equal(sanitizeArtifactPath("/../../etc/passwd"), "etc/passwd");
  assert.equal(sanitizeArtifactPath("  ...  "), "upload");
  assert.equal(sanitizeArtifactPath(""), "upload");
  const long = sanitizeArtifactPath(`${"a".repeat(400)}.md`);
  assert.equal(long.length, 180);
  assert.ok(long.endsWith(".md"));
});

test("traversal and symbolic links do not escape the chat", () => withArtifacts((root) => {
  assert.throws(() => writeArtifact("chat-a", "../escape.md", "no"), /ungültige Segmente/);
  assert.throws(() => writeArtifact("chat-a", "/tmp/escape.md", "no"), /relativ/);
  fs.mkdirSync(path.join(root, "chat-a"), { recursive: true });
  fs.symlinkSync(os.tmpdir(), path.join(root, "chat-a", "outside"));
  assert.throws(() => writeArtifact("chat-a", "outside/escape.md", "no"), /Symbolische Links/);
  assert.throws(() => listArtifacts("chat-a"), /Symbolische Links/);
}));

test("fork copies a snapshot and deleting the chat cleans it up", () => withArtifacts((root) => {
  writeArtifact("parent", "spec.md", "parent");
  writeArtifact("parent", "issues/01.md", "issue");
  assert.equal(copyChatArtifacts("parent", "child"), 2);
  const child = readArtifact("child", "spec.md");
  writeArtifact("parent", "spec.md", "changed", { expectedSha256: readArtifact("parent", "spec.md").sha256 });
  assert.equal(readArtifact("child", "spec.md").content, "parent");
  assert.equal(child.content, "parent");
  removeChatArtifacts("parent");
  assert.equal(fs.existsSync(path.join(root, "parent")), false);
  assert.equal(readArtifact("child", "issues/01.md").content, "issue");
}));

test("a text does not go over a file that is not UTF-8, bytes do", () => withArtifacts((root) => {
  const latin1 = Buffer.from("M\xfcller\n", "latin1");
  const made = writeArtifact("chat-a", "old.txt", latin1.toString("base64"), { encoding: "base64" });
  assert.throws(() => writeArtifact("chat-a", "old.txt", "M\ufffdller!\n", { expectedSha256: made.sha256 }), (e) => e instanceof ArtifactError && e.status === 400 && /UTF-8/.test(e.message));
  assert.equal(readArtifact("chat-a", "old.txt").sha256, made.sha256, "nothing was written");
  writeArtifact("chat-a", "old.txt", Buffer.from("M\u00fcller\n").toString("base64"), { encoding: "base64", expectedSha256: made.sha256 });
  assert.equal(readArtifact("chat-a", "old.txt").content, "M\u00fcller\n");
}));

test("mixed line endings: an editor keeps the untouched lines, everyone else writes exactly what they send", () => withArtifacts(() => {
  const bytes = (p) => readArtifact("chat-a", p).content;
  const first = writeArtifact("chat-a", "m.md", "a\r\nb\nc\r\n");
  const sent = "a\r\nb\r\nC\r\n";
  const kept = writeArtifact("chat-a", "m.md", sent, { expectedSha256: first.sha256, keepLineEndings: true });
  assert.equal(bytes("m.md"), "a\r\nb\nC\r\n");
  assert.equal(readArtifact("chat-a", "m.md").sha256, kept.sha256);
  assert.equal(writeArtifact("chat-a", "m.md", sent, { expectedSha256: kept.sha256, keepLineEndings: true }).unchanged, true);
  writeArtifact("chat-a", "m.md", sent, { expectedSha256: kept.sha256 });
  assert.equal(bytes("m.md"), sent);
}));

// Counter-tests: textBytes by the name alone (runtime/file-kinds.js) => red at .py/LICENSE and at the binary .txt; the piece cut at the
// byte limit instead of a character's border (artifacts.js characterEnd) => red at the pieces, without its
// bound of four bytes => red at the old encoding; MAX_READ_BYTES back to 1 MiB => red.
test("the content decides between text and bytes, the name only the type", () => withArtifacts(() => {
  const read = (name, bytes) => { writeArtifact("chat-a", name, Buffer.from(bytes)); const r = readArtifact("chat-a", name); return [r.encoding, r.mime]; };
  for (const name of ["a.py", "b.toml", "c.tsv", "d.sh", "e.sql", "f.log", "g.jsonc", "h.diff", "i.ipynb", "LICENSE", "notes.unheard"]) {
    assert.equal(read(name, "text \u00e4\n")[0], "utf8", name);
  }
  assert.equal(read("README", "hello")[1], "text/plain; charset=utf-8", "a name that says nothing over a text");
  assert.deepEqual(read("photo.unheard", [0x89, 0x50, 0x4e, 0x47]), ["base64", "application/octet-stream"], "and over bytes");
  assert.deepEqual(read("dump.txt", [0x61, 0, 0x62]), ["base64", "text/plain; charset=utf-8"], "a NUL is binary, whatever the name says");
  assert.equal(read("old.csv", [0x4d, 0xfc, 0x6c, 0x0a])[0], "utf8", "a text in an old encoding stays readable (writing it back is refused)");
  assert.equal(readArtifact("chat-a", "old.csv").content, "M\ufffdl\n");
}));

// Counter-tests: file-kinds.js textBytes without the byte order marks => red; contentType by the name alone => red at .key; artifacts.js
// without `readOnly` => red.
test("UTF-16 is read decoded and not offered for editing; a .key is a Keynote document only as a ZIP", () => withArtifacts(() => {
  const text = "line one \u00e4\nline two \u20ac\n";
  const le = Buffer.from(`\ufeff${text}`, "utf16le"), be = Buffer.from(le).swap16();
  for (const [name, bytes] of [["le.log", le], ["be.log", be], ["le.unheard", le]]) {
    writeArtifact("chat-a", name, bytes);
    const r = readArtifact("chat-a", name);
    assert.deepEqual([r.encoding, r.content, r.truncated, r.readOnly], ["utf8", text, false, true], name);
    assert.match(r.mime, /^text\/plain/, name);
    let all = "", offset = 0;
    while (offset !== null) { const p = readArtifact("chat-a", name, { offset, maxBytes: 5 }); all += p.content; offset = p.nextOffset; }
    assert.equal(all, text, `${name} in pieces`);
    assert.throws(() => writeArtifact("chat-a", name, "new", { expectedSha256: r.sha256 }), /UTF-8/, "a text over it is refused, as before");
  }
  writeArtifact("chat-a", "own.log", text);
  assert.equal("readOnly" in readArtifact("chat-a", "own.log"), false);
  writeArtifact("chat-a", "latin.log", Buffer.from([0x4d, 0xfc]));
  assert.equal(readArtifact("chat-a", "latin.log").readOnly, true);
  for (const bytes of [Buffer.from([0xff, 0xfe, 0, 0, 0x41, 0, 0, 0]), Buffer.from("a\0b")]) {
    writeArtifact("chat-a", "bytes.log", bytes, { overwrite: true });
    assert.deepEqual([readArtifact("chat-a", "bytes.log").encoding, "readOnly" in readArtifact("chat-a", "bytes.log")], ["base64", false]);
  }

  const kind = (name, content) => { writeArtifact("chat-a", name, Buffer.from(content)); const r = readArtifact("chat-a", name); return [r.encoding, r.mime]; };
  assert.deepEqual(kind("id.key", "-----BEGIN placeholder-----\n"), ["utf8", "text/plain; charset=utf-8"], "a private key is text");
  assert.deepEqual(kind("deck.key", "PK\x03\x04\0\0"), ["base64", "application/vnd.apple.keynote"]);
  assert.deepEqual(kind("bytes.key", "0\x82\0\x01"), ["base64", "application/octet-stream"], "neither");
}));

test("a piece of a text ends at a character's border, and the pieces give the whole", () => withArtifacts(() => {
  const text = "a\u00e4\u20ac\u{1f600}".repeat(5);
  writeArtifact("chat-a", "t.md", text);
  for (const maxBytes of [1, 2, 3, 4, 5, 7]) {
    let all = "", offset = 0;
    while (offset !== null) {
      const r = readArtifact("chat-a", "t.md", { offset, maxBytes });
      assert.ok(!r.content.includes("\ufffd"), `a cut character at ${offset} with ${maxBytes}`);
      assert.ok(r.nextOffset === null || r.nextOffset > offset, "a reading gets on");
      all += r.content;
      offset = r.nextOffset;
    }
    assert.equal(all, text, `maxBytes ${maxBytes}`);
  }
  // A text in an old encoding has no borders to go by: a run of bytes that look like the middle of a character is no character.
  for (const head of [[], [0x61], [0xc3]]) {
    const name = `old-${head}.txt`;
    writeArtifact("chat-a", name, Buffer.from([...head, ...new Array(5000).fill(0xa4)]));
    for (const maxBytes of [1, 2, 3, 4]) {
      const { nextOffset } = readArtifact("chat-a", name, { maxBytes });
      assert.ok(nextOffset >= 1 && nextOffset <= 4, `${nextOffset} bytes for ${maxBytes}`);
    }
  }
}));

test("a viewer gets the whole of a large text", () => withArtifacts(() => {
  const text = "x".repeat(3 * 1024 * 1024);
  writeArtifact("chat-a", "large.log", text);
  const whole = readArtifact("chat-a", "large.log", { maxBytes: 20 * 1024 * 1024 });
  assert.deepEqual([whole.content.length, whole.truncated], [text.length, false]);
}));

// Counter-test: mcp/tools/artifacts.js readSize handing `n` on unchanged => red.
test("a model's reading tools ask for at most 1 MiB, however much the call names", async () => {
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(new URL(req.url, "http://x").searchParams.get("maxBytes"));
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const program = `
      const { artifactTools } = await import(${JSON.stringify(new URL("../electron/mcp/tools/artifacts.js", import.meta.url).href)});
      for (const name of ["cbase_artifacts_read", "cbase_folder_context_read"]) {
        const tool = artifactTools.find((t) => t.name === name);
        for (const maxBytes of [20971520, 1000, undefined]) await tool.handler({ path: "large.log", maxBytes });
      }`;
    await promisify(execFile)(process.execPath, ["--input-type=module", "-e", program], {
      env: { ...process.env, CBASE_BASE_URL: `http://127.0.0.1:${server.address().port}`, CBASE_CHAT_ID: "chat-a" },
    });
  } finally { server.close(); }
  assert.deepEqual(asked, ["1048576", "1000", null, "1048576", "1000", null]);
});
