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
//                              `compute(old)` → the new bytes (throws if `old` is not the content the change was computed on), write; → those bytes.
//                              Everything synchronous: no other request of this process gets in between, and for a foreign process
//                              the gap between comparing and writing is two system calls next to each other — no platform cbase runs
//                              on offers a compare-and-write on a file. In place and not via a new file and rename: the file keeps
//                              its inode, owner, mode, hard links and bind mounts. Written first, cut to length afterwards — a
//                              reader never sees an empty file; if the write fails (disk full), the old bytes are put back.
//
//   keepLineEndings(old, data) A text editor knows ONE line ending per file and sends every line with it. In a file with mixed endings
//                              that would rewrite lines nobody touched: `data` with the ending each unchanged line has in `old`; new
//                              and changed lines keep the one that was sent. Only then — a file with one ending, or `data` that is
//                              mixed itself (its writer knows about them), stays exactly as sent.
//
// `replaceContent`, `isUtf8` and `keepLineEndings` also travel as TEXT into the program in the container of a copy (fileAccess.js, "THE CORES"): no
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

export function keepLineEndings(old, data) {
  if (!old.includes(13)) return data; // no "\r": only "\n"
  // latin1: one character per byte, and no byte of a UTF-8 character is "\r" or "\n".
  const rowsOf = (buf) => (buf.toString("latin1").match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) || []).map((z) => {
    const end = z.endsWith("\r\n") ? "\r\n" : /[\r\n]$/.test(z) ? z.slice(-1) : "";
    return { text: end ? z.slice(0, -end.length) : z, end };
  });
  const a = rowsOf(old), b = rowsOf(data);
  const count = {};
  for (const z of a) if (z.end) count[z.end] = (count[z.end] || 0) + 1;
  const kinds = Object.keys(count), sent = [...new Set(b.map((z) => z.end).filter(Boolean))];
  if (sent.length !== 1 || !kinds.length || (kinds.length === 1 && kinds[0] !== "\r")) return data; // "\r" alone: no editor sends it back
  const fresh = count[sent[0]] ? sent[0] : kinds.sort((x, y) => count[y] - count[x])[0];
  const from = new Array(b.length).fill(null); // the line of `old` each line comes from
  let top = 0, enda = a.length, endb = b.length;
  while (top < enda && top < endb && a[top].text === b[top].text) { from[top] = a[top]; top++; }
  while (enda > top && endb > top && a[enda - 1].text === b[endb - 1].text) from[--endb] = a[--enda];
  // Between the first and the last difference: the shortest edit script (Myers), so that every line it does not touch is found.
  const n = enda - top, m = endb - top, off = Math.min(n + m, 2000);
  let found = !n || !m;
  if (!found) {
    const v = new Int32Array(2 * off + 2), trace = [];
    for (let d = 0; d <= off && d * (n + m) <= 4e7 && !found; d++) {
      trace.push(v.slice(off - d, off + d + 1));
      for (let k = -d; k <= d && !found; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
        while (x < n && x - k < m && a[top + x].text === b[top + x - k].text) x++;
        v[off + k] = x;
        found = x >= n && x - k >= m;
      }
    }
    if (found) {
      let x = n, y = m;
      for (let d = trace.length - 1; d >= 0; d--) {
        const at = (k) => (Math.abs(k) <= d ? trace[d][d + k] : 0), k = x - y;
        const prior = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
        const px = d ? at(prior) : 0, py = d ? px - prior : 0;
        while (x > px && y > py) { x--; y--; from[top + y] = a[top + x]; }
        x = px; y = py;
      }
    }
  }
  if (!found) { // too different to compare: a line whose text has one ending everywhere in the file still keeps that
    const ends = new Map();
    for (const z of a) if (z.end) ends.set(z.text, ends.has(z.text) && ends.get(z.text) !== z.end ? "" : z.end);
    for (let i = top; i < endb; i++) from[i] = { end: ends.get(b[i].text) };
  }
  const ends = b.map((z, i) => z.end && (from[i]?.end || fresh));
  // A lone "\r" before an empty line that ends with "\n" would become ONE ending, and the line would be gone.
  for (let i = b.length - 2; i >= 0; i--) if (ends[i] === "\r" && !b[i + 1].text && ends[i + 1] === "\n") ends[i] = sent[0] === "\r" ? "\n" : sent[0];
  return Buffer.from(b.map((z, i) => z.text + ends[i]).join(""), "latin1");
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
  return data;
}
