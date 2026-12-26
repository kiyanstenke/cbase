import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { acquireFrameSink, resolveTab, tabList } from "../electron/server/browsers.js";
import { ffmpegDeadline, initCaptures, listCaptures, markSent, resolveFfmpeg, startRecording, stopRecording, takeScreenshot, captureFilePath, toShow } from "../electron/server/captures.js";

// Sabotages, each seen red: resolveTab without `agentTab`, the answer of the start without its address ⇒ "without `tab`"; the old frame kept, or dropped while another
// recording runs ⇒ "a second recording".
//
// Unit tests of the capture machinery WITHOUT Chromium: browser access is injectable, ffmpeg is replaced by a stub script
// (CBASE_FFMPEG) that only writes the output file.

// Minimal "JPEG": only SOI + SOF0 markers so that jpegSize() finds the dimensions (ffmpeg is stubbed).
function fakeJpeg(w, h) {
  const b = Buffer.alloc(16, 0);
  b[0] = 0xff; b[1] = 0xd8;           // SOI
  b[2] = 0xff; b[3] = 0xc0;           // SOF0
  b.writeUInt16BE(11, 4);             // segment length
  b[6] = 8;                           // precision
  b.writeUInt16BE(h, 7);
  b.writeUInt16BE(w, 9);
  return b;
}

// `turns` counts the handles of the recording tick after a frame: each handle writes a frame to disk in the same tick
// (captures.js tick). A test waits for this count instead of a duration — the tick's clock belongs to the product, the
// test's does not.
function fakeBrowser({ frame } = {}) {
  const tab = { targetId: "t1", title: "Test page", url: "http://localhost:3100/", lastFrame: frame };
  const session = { scopeKey: "agent:chat-c1:9222", kind: "agent", tabs: new Map([["t1", tab]]), activeTargetId: "t1" };
  const b = {
    tab,
    turns: 0,
    findAgentBrowser: (dir) => (dir === "chat-c1" ? session : null),
    resolveTab: (s, ref) => (!String(ref || "").trim() || ref === "1" ? tab : null),
    tabList: () => [{ id: "t1", title: tab.title, url: tab.url, active: true }],
    captureTabScreenshot: async () => ({ data: fakeJpeg(640, 480).toString("base64"), w: 640, h: 480, url: tab.url, title: tab.title }),
    acquireFrameSink: async (s, t) => ({
      getFrame: () => { b.turns += 1; return t.lastFrame || null; },
      release: () => {},
    }),
  };
  return b;
}

// No deadline: if it hangs, the suite ends the run.
async function until(fn) {
  while (!fn()) await new Promise((r) => setTimeout(r, 5));
}

function stubFfmpeg(root) {
  const bin = path.join(root, "fake-ffmpeg");
  fs.writeFileSync(bin, `#!/usr/bin/env node\nconst out = process.argv[process.argv.length - 1];\nrequire("node:fs").writeFileSync(out, "MP4-STUB-CONTENT");\n`);
  fs.chmodSync(bin, 0o755);
  return bin;
}

test("screenshot: manifest + poster.jpg on disk, image data returned", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  initCaptures({ attachmentsDir: root, browser: fakeBrowser() });
  const { capture, data } = await takeScreenshot({ chatId: "c1", profileKey: "c1", tab: "" });
  assert.equal(capture.kind, "screenshot");
  assert.equal(capture.w, 640);
  assert.ok(data.length > 0);
  const poster = captureFilePath("c1", capture.id, "poster.jpg");
  assert.ok(poster && fs.existsSync(poster));
  assert.equal(listCaptures("c1")[0].id, capture.id);
  // Only poster.jpg/video.mp4 are deliverable — everything else (traversal!) leads nowhere.
  assert.equal(captureFilePath("c1", capture.id, "manifest.json"), null);
  assert.equal(captureFilePath("c1", "../../../etc", "poster.jpg"), null);
  fs.rmSync(root, { recursive: true, force: true });
});

test("No browser → 409 with an English hint", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  initCaptures({ attachmentsDir: root, browser: fakeBrowser() });
  await assert.rejects(takeScreenshot({ chatId: "c9", profileKey: "c9", tab: "" }), (e) => e.status === 409 && /No browser/.test(e.message));
  fs.rmSync(root, { recursive: true, force: true });
});

test("the chat's browser: without an agent browser the main agent takes the chat browser, a subagent never", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  const b = fakeBrowser();
  const chatSession = { scopeKey: "chat:c2", kind: "user", tabs: b.tab ? new Map([["t1", b.tab]]) : new Map(), activeTargetId: "t1" };
  b.findChatBrowser = (id) => (id === "c2" ? chatSession : null);
  initCaptures({ attachmentsDir: root, browser: b });
  const { capture } = await takeScreenshot({ chatId: "c2", profileKey: "c2", tab: "" });
  assert.equal(capture.kind, "screenshot");
  await assert.rejects(takeScreenshot({ chatId: "c2", profileKey: "c2-agent-1", tab: "" }), (e) => e.status === 409);
  fs.rmSync(root, { recursive: true, force: true });
});

// The chat's browser belongs to a person too: the active tab is theirs, the agent works in one of its own.
test("without `tab` a capture shows the tab the agent works in, not the person's", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  const prevFf = process.env.CBASE_FFMPEG;
  process.env.CBASE_FFMPEG = stubFfmpeg(root);
  try {
    const tab = (targetId, url, title) => [targetId, { targetId, url, title, recorders: new Set() }];
    const s = { kind: "user", tabs: new Map([tab("person", "https://mail.example.com/inbox", "Inbox"), tab("agent", "http://localhost:3000/", "My app")]), tabOrder: ["person", "agent"], activeTargetId: "person", agentTab: "agent" };
    const b = { ...fakeBrowser(), findAgentBrowser: () => null, findChatBrowser: () => s, resolveTab, tabList, captureTabScreenshot: async (_s, t) => ({ data: fakeJpeg(640, 480).toString("base64"), w: 640, h: 480, url: t.url, title: t.title }) };
    initCaptures({ attachmentsDir: root, browser: b });
    const shot = async (tab = "") => (await takeScreenshot({ chatId: "c1", profileKey: "c1", tab })).capture.url;
    assert.equal(await shot(), "http://localhost:3000/");
    const rec = await startRecording({ chatId: "c1", profileKey: "c1", tab: "" });
    assert.deepEqual([rec.url, rec.title], ["http://localhost:3000/", "My app"], "the agent hears which tab it is");
    await stopRecording({ profileKey: "c1" }).catch(() => {}); // the fake has no frame
    assert.equal(await shot("inbox"), "https://mail.example.com/inbox", "asked for by name");
    s.agentTab = null;
    assert.equal(await shot(), "https://mail.example.com/inbox", "it works in none: the active one");
  } finally {
    if (prevFf === undefined) delete process.env.CBASE_FFMPEG; else process.env.CBASE_FFMPEG = prevFf;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a second recording of a tab does not begin with the last picture of the first one", async () => {
  let page = "first";
  const t = { targetId: "t1", sessionId: "s1", setUp: true, url: "", title: "", recorders: new Set(), casting: false };
  const s = { kind: "agent", tabs: new Map([["t1", t]]), activeTargetId: "t1", viewers: new Set(), agentChats: new Set(), cdp: { send: async (method) => (method === "Page.captureScreenshot" ? { data: page } : {}) } };
  const one = await acquireFrameSink(s, t), other = await acquireFrameSink(s, t);
  assert.equal(one.getFrame().data, "first");
  t.lastFrame = { data: "the end of the first", w: 1, h: 1 }; // the screencast brought it
  const third = await acquireFrameSink(s, t);
  assert.equal(third.getFrame().data, "the end of the first", "while one records the frame is current");
  for (const sink of [one, other, third]) sink.release();
  page = "second"; // the page changed, and nothing repaints afterwards
  assert.equal((await acquireFrameSink(s, t)).getFrame().data, "second");
});

test("recording: the ticker writes frames, stop produces video + check frames", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  const prevFf = process.env.CBASE_FFMPEG;
  process.env.CBASE_FFMPEG = stubFfmpeg(root);
  try {
    const b = fakeBrowser({ frame: { data: fakeJpeg(800, 600).toString("base64"), w: 800, h: 600 } });
    initCaptures({ attachmentsDir: root, browser: b });
    const rec = await startRecording({ chatId: "c1", profileKey: "c1", tab: "", fps: 8, maxSeconds: 60 });
    assert.ok(rec.captureId.startsWith("c-"));
    // A double start is taboo while the recording runs.
    await assert.rejects(startRecording({ chatId: "c1", profileKey: "c1" }), (e) => e.status === 409);
    await until(() => b.turns >= 2); // two frames written
    const { capture, samples } = await stopRecording({ profileKey: "c1" });
    assert.equal(capture.kind, "recording");
    assert.ok(capture.frames >= 2, `too few frames: ${capture.frames}`);
    assert.equal(capture.video, "video.mp4");
    assert.equal(capture.autoStopped, false);
    assert.ok(samples.length >= 1 && samples.length <= 4);
    const video = captureFilePath("c1", capture.id, "video.mp4");
    assert.equal(fs.readFileSync(video, "utf8"), "MP4-STUB-CONTENT");
    // Raw frames are cleaned up, a second stop finds nothing.
    assert.ok(!fs.existsSync(path.join(path.dirname(video), "frames")));
    await assert.rejects(stopRecording({ profileKey: "c1" }), (e) => e.status === 404);
  } finally {
    if (prevFf === undefined) delete process.env.CBASE_FFMPEG; else process.env.CBASE_FFMPEG = prevFf;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("auto-stop at maxSeconds: a stop afterwards returns autoStopped:true", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  const prevFf = process.env.CBASE_FFMPEG;
  process.env.CBASE_FFMPEG = stubFfmpeg(root);
  try {
    const b = fakeBrowser({ frame: { data: fakeJpeg(320, 200).toString("base64"), w: 320, h: 200 } });
    initCaptures({ attachmentsDir: root, browser: b });
    await startRecording({ chatId: "c1", profileKey: "c1", fps: 8, maxSeconds: 1 }); // Deckel: 8 Frames
    // The eighth handle triggers the auto-stop in the same tick. One tick beyond the cap would find the recording finalized —
    // `frames` would stay 8, otherwise the check below would fail.
    await until(() => b.turns >= 8);
    const { capture } = await stopRecording({ profileKey: "c1" });
    assert.equal(capture.autoStopped, true);
    assert.equal(capture.frames, 8);
  } finally {
    if (prevFf === undefined) delete process.env.CBASE_FFMPEG; else process.env.CBASE_FFMPEG = prevFf;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ffmpeg missing → 424 at start, screenshot still works", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  const prevFf = process.env.CBASE_FFMPEG;
  process.env.CBASE_FFMPEG = path.join(root, "exists-not");
  try {
    assert.equal(resolveFfmpeg(), null);
    initCaptures({ attachmentsDir: root, browser: fakeBrowser() });
    await assert.rejects(startRecording({ chatId: "c1", profileKey: "c1" }), (e) => e.status === 424 && /ffmpeg/.test(e.message));
    const { capture } = await takeScreenshot({ chatId: "c1", profileKey: "c1" });
    assert.equal(capture.kind, "screenshot");
  } finally {
    if (prevFf === undefined) delete process.env.CBASE_FFMPEG; else process.env.CBASE_FFMPEG = prevFf;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("retention: cap of 20 unsent captures, sent captures survive pruning and do not count", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  initCaptures({ attachmentsDir: root, browser: fakeBrowser() });
  const first = (await takeScreenshot({ chatId: "c1", profileKey: "c1" })).capture;
  markSent("c1", first.id, "Important — stays");
  assert.equal(listCaptures("c1").find((m) => m.id === first.id).caption, "Important — stays");
  // Sending twice is taboo.
  assert.throws(() => markSent("c1", first.id, "again"), (e) => e.status === 409);
  for (let i = 0; i < 22; i++) await takeScreenshot({ chatId: "c1", profileKey: "c1" });
  const all = listCaptures("c1");
  assert.equal(all.filter((m) => !m.sent).length, 20, "unsent cap");
  assert.ok(all.some((m) => m.id === first.id && m.sent), "sent capture was pruned");
  fs.rmSync(root, { recursive: true, force: true });
});

// A chat that has shown 20 captures: the old cap counted the sent ones too, so every new capture was the only removable one and
// was deleted at once, before its turn end showed it (screenshot and recording alike; the stop still reported a video).
test("retention: a chat with 20 shown captures still shows a new screenshot and a new recording", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-cap-"));
  const prevFf = process.env.CBASE_FFMPEG;
  process.env.CBASE_FFMPEG = stubFfmpeg(root);
  try {
    const b = fakeBrowser({ frame: { data: fakeJpeg(800, 600).toString("base64"), w: 800, h: 600 } });
    initCaptures({ attachmentsDir: root, browser: b });
    for (let i = 0; i < 20; i++) markSent("c1", (await takeScreenshot({ chatId: "c1", profileKey: "c1" })).capture.id);
    assert.equal(toShow("c1").length, 0);
    const shot = (await takeScreenshot({ chatId: "c1", profileKey: "c1" })).capture;
    await startRecording({ chatId: "c1", profileKey: "c1", tab: "", fps: 8, maxSeconds: 60 });
    await until(() => b.turns >= 2);
    const { capture: clip } = await stopRecording({ profileKey: "c1" });
    assert.equal(clip.video, "video.mp4");
    assert.deepEqual(toShow("c1").map((m) => m.id), [shot.id, clip.id], "new captures were pruned before the turn end");
    assert.ok(captureFilePath("c1", clip.id, "video.mp4"), "the video file is gone");
    assert.equal(listCaptures("c1").filter((m) => m.sent).length, 20);
  } finally {
    if (prevFf === undefined) delete process.env.CBASE_FFMPEG; else process.env.CBASE_FFMPEG = prevFf;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ffmpeg deadline grows with the recording: 5 min × 8 frames/s gets more than 60 s, cap 10 min", () => {
  assert.equal(ffmpegDeadline(0), 60_000);
  assert.ok(ffmpegDeadline(300 * 8) > 4 * 60_000, "the long recording (2,400 frames) needs well over 60 s");
  assert.equal(ffmpegDeadline(1e9), 600_000);
});
