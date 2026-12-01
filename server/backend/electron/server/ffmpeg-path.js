// Find ffmpeg — ONE lookup for the captures (captures.js, re-exported there) and the video mode of the streamed browser
// (browsers.js, browser-video.js). Its own module because captures.js imports browsers.js: browsers.js importing captures.js back
// would be a cycle.
// CBASE_FFMPEG wins (uncached; tests switch it); otherwise a PATH probe + absolute candidates, because GUI apps start with a
// minimal PATH (same trap as NPX_BIN).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import process from "node:process";

let ffmpegCache; // undefined = not searched yet, null = not found
export function resolveFfmpeg() {
  const env = process.env.CBASE_FFMPEG;
  if (env) return fs.existsSync(env) ? env : null;
  if (ffmpegCache !== undefined) return ffmpegCache;
  const cands = [];
  try {
    const r = spawnSync("which", ["ffmpeg"], { encoding: "utf8" });
    if (r.status === 0) cands.push(String(r.stdout).trim().split("\n")[0]);
  } catch { /* which is missing: the candidates suffice */ }
  cands.push("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg");
  ffmpegCache = cands.find((c) => c && fs.existsSync(c)) || null;
  return ffmpegCache;
}
