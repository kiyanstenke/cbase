// The images attached to a message, for a model that is reached over the API (engine.js). Claude and Codex get only the path and open the file
// with a tool of their own; here every image goes along with the request, and ONE that the provider refuses fails the whole message, a repetition
// of it as well. So only what models take goes out: one of four formats, by the bytes and not by the name, and not too large. A larger photo is
// made smaller first; of what cannot be shown the model is told why, for the path of the file stands in its prompt.
import { spawn } from "node:child_process";
import { resolveFfmpeg } from "../ffmpeg-path.js";
import { imageRotation, imageType } from "../runtime/image-dimensions.js";
import { writeStdin } from "./kind-stdin.js";

/** Above that providers reject an image; the same limit as for the tool Read (tool-runtime.js). */
export const MAX_IMAGE_BYTES = 3_500_000;
const LONGEST_SIDE = 2048; // models look at an image smaller than this anyway
const SHRINK_MS = 20_000;
/** How an image has to be turned to stand as it was taken (EXIF 1 to 8): the smaller copy has no such note any more. */
const TURN = [null, null, "hflip", "hflip,vflip", "vflip", "transpose=0", "transpose=1", "transpose=3", "transpose=2"];

/** A smaller JPEG of `raw`, or null (no ffmpeg, not decodable, too slow). */
function shrunk(raw) {
  const bin = resolveFfmpeg();
  if (!bin) return Promise.resolve(null);
  const filters = [TURN[imageRotation(raw)], `scale='min(${LONGEST_SIDE},iw)':'min(${LONGEST_SIDE},ih)':force_original_aspect_ratio=decrease`].filter(Boolean).join(",");
  return new Promise((resolve) => {
    const out = [];
    const p = spawn(bin, ["-v", "error", "-noautorotate", "-i", "pipe:0", "-frames:v", "1", "-vf", filters, "-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe", "pipe:1"], { stdio: ["pipe", "pipe", "ignore"] });
    const timer = setTimeout(() => p.kill("SIGKILL"), SHRINK_MS);
    p.stdout.on("data", (c) => out.push(c));
    p.on("error", () => { clearTimeout(timer); resolve(null); });
    p.on("close", (code) => { clearTimeout(timer); const small = Buffer.concat(out); resolve(code === 0 && imageType(small) ? small : null); });
    writeStdin(p, raw, { close: true }); // it may end before it has read everything
  });
}

/** `attachments`: `[{ path, mime }]` of a message; `read(path)` → bytes, throws when there are none → the blocks to put behind its text. */
export async function visionBlocks(attachments, read) {
  const images = [], untold = [];
  for (const att of attachments || []) {
    if (!/^image\//.test(att?.mime || "")) continue;
    let raw;
    try { raw = read(att.path); } catch { continue; } // not readable → none
    let type = imageType(raw), why = "";
    if (!type) why = /^image\/svg/.test(att.mime) ? "an SVG is text: read its source" : "models do not take this format: convert it to PNG first, then read that file";
    else if (raw.length > MAX_IMAGE_BYTES) {
      const small = await shrunk(raw);
      if (small && small.length <= MAX_IMAGE_BYTES) { raw = small; type = imageType(small); }
      else why = `${raw.length} bytes, at most ${MAX_IMAGE_BYTES} are possible: make it smaller first, then read that file`;
    }
    if (why) untold.push(`[Attached, but not shown to you as an image: ${att.path} (${why})]`);
    else images.push({ type: "image", source: { type: "base64", media_type: type, data: raw.toString("base64") } });
  }
  return [...(untold.length ? [{ type: "text", text: untold.join("\n") }] : []), ...images];
}
