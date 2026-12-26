// Which attached images go to a model over the API, and in which form (providers/vision-blocks.js), through the loop engine up to the request.
//   (1) a PNG goes as it is, with the type of its bytes; an SVG and a BMP go as no image at all — one refused image fails the whole message —,
//       and the model is told why, with the path
//   (2) a photo over the limit is made smaller and keeps the way it was held; what cannot be made smaller is told
// ffmpeg is played: it notes what it was called with and answers with a small JPEG.
//
// Sabotages, each seen red: the type of the name taken, no word about what is left out ⇒ (1); no limit, the rotation not asked, ffmpeg's failure ignored ⇒ (2).
//
// Run:  node --test --test-reporter=tap server/backend/test/vision-blocks.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runChatViaEngine } from "../electron/server/providers/engine.js";
import { makeOpenAiChatConnector } from "../electron/server/providers/connectors/openai-chat.js";
import { MAX_IMAGE_BYTES } from "../electron/server/providers/vision-blocks.js";
import { attachmentMime } from "../electron/server/runtime/http.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
/** The head of a photo a phone took upright: EXIF says "turn by 90 degrees". */
const HELD = Buffer.concat([
  Buffer.from("ffd8ffe10022", "hex"), Buffer.from("Exif\0\0", "latin1"), Buffer.from("4d4d002a00000008000101120003000000010006000000000000", "hex"),
  Buffer.from("ffc0000b080bd00fc001011100ffd9", "hex"),
]);
const photo = (bytes) => Buffer.concat([HELD, Buffer.alloc(bytes - HELD.length, 7)]);

/** One message with these files; → the parts of the user message as they stand in the request. */
async function sent(t, files, ffmpeg = "process.stdout.write(Buffer.from('ffd8ffe000104a464946', 'hex'))") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-vision-")), before = process.env.CBASE_FFMPEG;
  const bin = path.join(root, "ffmpeg"), log = path.join(root, "called.json");
  fs.writeFileSync(bin, `#!/usr/bin/env node\nconst fs = require("node:fs"), got = fs.readFileSync(0);\nfs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), bytes: got.length }));\n${ffmpeg};\n`, { mode: 0o755 });
  process.env.CBASE_FFMPEG = bin;
  t.after(() => { if (before === undefined) delete process.env.CBASE_FFMPEG; else process.env.CBASE_FFMPEG = before; fs.rmSync(root, { recursive: true, force: true }); });
  const attachments = files.map(([name, bytes]) => { const file = path.join(root, name); fs.writeFileSync(file, bytes); return { path: file, mime: attachmentMime(name) }; });
  let request = null;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    request ||= JSON.parse(init.body);
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "seen" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const conn = makeOpenAiChatConnector({ id: "fake", label: "fake", baseUrl: "http://192.0.2.1/v1", apiKey: "placeholder", models: [{ id: "m1", label: "M1", context: 100_000 }], caps: { vision: true } });
    let handle;
    await runChatViaEngine(conn, {
      spec: { cwd: root, input: "LOOK", systemPrompt: "", addDirs: [], permissionMode: "bypassPermissions", mcpServers: {}, model: "m1", effort: "", engine: {}, transcript: [], attachments },
      onSpawn: (h) => { handle = h; }, onEvent: (e) => { if (e.type === "result") handle.cbaseEndInput(); },
    });
  } finally { globalThis.fetch = real; }
  const { content } = request.messages.at(-1), parts = typeof content === "string" ? [{ type: "text", text: content }] : content;
  return {
    text: parts.filter((p) => p.type === "text").map((p) => p.text).join("\n"), images: parts.filter((p) => p.type === "image_url").map((p) => p.image_url.url),
    called: fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : null, at: (name) => path.join(root, name),
  };
}

test("(1) only formats a model takes go as an image; of the others it is told", async (t) => {
  const r = await sent(t, [["a.png", PNG], ["named-wrongly.jpg", PNG], ["logo.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>"], ["scan.bmp", Buffer.from(`BM${"\0".repeat(60)}`)], ["notes.txt", "text"]]);
  assert.deepEqual(r.images, Array(2).fill(`data:image/png;base64,${PNG.toString("base64")}`));
  assert.ok(r.text.includes("LOOK"));
  assert.match(r.text, new RegExp(`not shown to you as an image: ${r.at("logo.svg")} \\(an SVG is text`));
  assert.match(r.text, new RegExp(`not shown to you as an image: ${r.at("scan.bmp")} \\(models do not take this format`));
  assert.ok(!r.text.includes("notes.txt") && !r.text.includes("a.png") && r.called === null);
  assert.equal((await sent(t, [["a.png", PNG]])).text.includes("not shown"), false);
});

test("(2) a large photo is made smaller, held as it was taken; what cannot be is told", async (t) => {
  const large = photo(MAX_IMAGE_BYTES + 1);
  assert.deepEqual((await sent(t, [["b.jpg", photo(MAX_IMAGE_BYTES)]])).called, null, "the limit itself is no reason");
  const r = await sent(t, [["a.jpg", large]]);
  assert.deepEqual(r.images, ["data:image/jpeg;base64,/9j/4AAQSkZJRg=="]);
  assert.equal(r.called.bytes, large.length);
  assert.match(r.called.args[r.called.args.indexOf("-vf") + 1], /^transpose=1,scale=/);
  for (const broken of ["process.exit(1)", "process.stdout.write('no image at all')"]) {
    const b = await sent(t, [["a.jpg", large]], broken);
    assert.deepEqual(b.images, [], broken);
    assert.ok(b.text.includes(`${b.at("a.jpg")} (${large.length} bytes, at most ${MAX_IMAGE_BYTES}`), b.text);
  }
});
