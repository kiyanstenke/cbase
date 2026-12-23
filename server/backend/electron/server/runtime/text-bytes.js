// Text files as bytes — the ONE rule by which cbase reads a text file it will write back, and the ONE way a changed text gets onto
// the disk. A leaf (node:* only); the ways to a file (plain, checked area, copy) are in text-file.js, real-path.js, fileAccess.js.
//
//   decodeText(buf, name)      the text of a file that is going to be WRITTEN BACK: strict UTF-8. `buf.toString("utf8")` replaces every
//                              invalid byte by U+FFFD without a word, and the write then destroys it — also in lines the change never
//                              touched. A file that is not UTF-8 throws `code: "ENOTUTF8"`: nothing is written. A BOM stays in the
//                              text (U+FEFF) and goes back with it, line endings stay as they are.
//   encodeText(text, name)     the way back; a text with half a surrogate pair has no UTF-8 bytes (Buffer.from would write U+FFFD) and
//                              throws as well.
//   isUtf8(buf)                the question alone (the editor's read route: shown, not editable).
//   replaceContent(fs, fd, compute)
//                              Compare and replace through ONE descriptor (opened O_RDWR, not read from yet): read what is there NOW,
//                              `compute(old)` → the new bytes (throws if `old` is not the content the change was computed on), write.
//                              Everything synchronous: no other request of this process gets in between, and for a foreign process
//                              the gap between comparing and writing is two system calls next to each other — no platform cbase runs
//                              on offers a compare-and-write on a file. In place and not via a new file and rename: the file keeps
//                              its inode, owner, mode, hard links and bind mounts. Written first, cut to length afterwards — a
//                              reader never sees an empty file; if the write fails (disk full), the old bytes are put back.
//
// `replaceContent` and `isUtf8` also travel as TEXT into the program in the container of a copy (fileAccess.js, "THE CORES"): no
// reference to anything outside their parameters.
// Guard: server/backend/test/text-files.test.js.

export function isUtf8(buf) {
  try { new TextDecoder("utf-8", { fatal: true }).decode(buf); return true; } catch { return false; }
}

/** The error of a file that is not UTF-8 — `name` as the reader of the message knows the file. English: models read it too; the
 *  editor's routes translate by `code`. */
export function notUtf8(name = "") {
  return Object.assign(new Error(`The file is not UTF-8 text${name ? `: ${name}` : ""} — nothing written, a change would damage its other characters. Convert it to UTF-8 first.`), { code: "ENOTUTF8" });
}

export function decodeText(buf, name = "") {
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buf); } catch { throw notUtf8(name); }
}

export function encodeText(text, name = "") {
  const s = String(text);
  if (!s.isWellFormed()) throw Object.assign(new Error(`The change leaves half a character (a lone surrogate)${name ? ` in ${name}` : ""} — nothing written.`), { code: "ENOTUTF8" });
  return Buffer.from(s, "utf8");
}

export function replaceContent(fs, fd, compute) {
  const old = fs.readFileSync(fd);
  const data = compute(old);
  const put = (buf) => {
    let n = 0;
    while (n < buf.length) n += fs.writeSync(fd, buf, n, buf.length - n, n);
    fs.ftruncateSync(fd, buf.length);
  };
  try { put(data); } catch (e) {
    try { put(old); } catch { /* the first error counts */ }
    throw e;
  }
}
