#!/usr/bin/env node
// A stand-in for Chromium with --remote-debugging-pipe (CBASE_CHROMIUM points here): one page, empty answers, `Browser.close` ends it.
// For tests whose question is who may reach a browser and where it runs, not what is in it. `FAKE_CHROMIUM_LOG` (a file) gets one JSON
// line per start: { argv, pid, profile }. FAKE_CHROMIUM_WAIT (a file): it answers nothing before that file exists — a slow start. FAKE_CHROMIUM_PATH is the program for CBASE_CHROMIUM.
import fs from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const FAKE_CHROMIUM_PATH = fileURLToPath(import.meta.url);

if (process.argv.includes("--remote-debugging-pipe") || process.argv.some((a) => a.startsWith("--user-data-dir="))) {
  const profile = process.argv.find((a) => a.startsWith("--user-data-dir="))?.slice("--user-data-dir=".length);
  if (process.env.FAKE_CHROMIUM_LOG) fs.appendFileSync(process.env.FAKE_CHROMIUM_LOG, `${JSON.stringify({ argv: process.argv.slice(2), pid: process.pid, profile })}\n`);
  const tell = (m) => fs.writeSync(4, `${JSON.stringify(m)}\0`);
  const page = { targetId: "PAGE", type: "page", url: "about:blank", title: "", attached: false };
  let n = 0, text = "";
  const answer = ({ id, method, sessionId }) => {
    if (method === "Target.setDiscoverTargets" && !sessionId) tell({ method: "Target.targetCreated", params: { targetInfo: page } });
    if (method === "Security.enable") tell({ method: "Security.visibleSecurityStateChanged", sessionId, params: { visibleSecurityState: { securityState: "neutral" } } }); // as Chromium: before the answer
    const result = /^Target\.attachTo/.test(method) ? { sessionId: `session-${++n}` }
      : method === "Target.getTargets" ? { targetInfos: [page] } : method === "Target.getBrowserContexts" ? { browserContextIds: [] }
        : method === "Target.createTarget" ? { targetId: `TAB-${++n}` } : method === "Runtime.evaluate" ? { result: { type: "object", value: [] } }
          : method === "Browser.getVersion" ? { product: "FakeChromium/1", userAgent: profile } : method === "Storage.getCookies" ? { cookies: [] } : {};
    tell({ id, sessionId, result });
    if (method === "Browser.close") process.exit(0);
  };
  while (process.env.FAKE_CHROMIUM_WAIT && !fs.existsSync(process.env.FAKE_CHROMIUM_WAIT)) await new Promise((r) => { setTimeout(r, 10); });
  fs.createReadStream(null, { fd: 3 }).on("data", (d) => {
    text += d;
    for (let i; (i = text.indexOf("\0")) >= 0;) { const m = JSON.parse(text.slice(0, i)); text = text.slice(i + 1); answer(m); }
  }).on("end", () => process.exit(0));
}
