// Text files in B — the ways to a file for text-bytes.js (its header has the rules): plain, or through a checked descriptor when the
// path belongs to a converted project (`area` = the real roots, real-path.js). For the editor's routes (files.js), the file tools of
// the built-in engine (providers/tool-runtime.js) and the language service of the agents (lsp/limit.js). The counterpart in a copy
// are `edit` and `write` of fileAccess.js.
//
//   editTextFile(abs, area, fn)          read, `fn(text)` → new text, write back
//   replaceTextFile(abs, area, data, judge, { create, link })
//                                        replace the whole content; `judge(old)` sees the bytes that are there now (text-bytes.js) and
//                                        may answer the bytes to write instead of `data`. → the bytes written.
//                                        A missing file: with `create` it arises (with its folders, `judge` is asked nothing about it),
//                                        otherwise ENOENT. `link: false`: the last part must not be a symlink.
//   openable(abs, area, { link })        opens a file the way replaceTextFile does and closes it again; throws its error, writes nothing
//   onlyOverText(name)                   the judge of a writer that knows no earlier state: what is there must be UTF-8
// Guard: server/backend/test/text-files.test.js.
import fs from "node:fs";
import path from "node:path";
import { openFileWithoutReference, openInArea, writeInArea } from "./real-path.js";
import { decodeText, encodeText, isUtf8, notUtf8, replaceContent } from "./text-bytes.js";

const O = fs.constants;
const READ_WRITE = O.O_RDWR | (O.O_NONBLOCK || 0); // O_NONBLOCK: a FIFO does not stall B

export const onlyOverText = (name) => (old) => { if (!isUtf8(old)) throw notUtf8(name); };

const judged = (data, judge) => (old) => judge?.(old) ?? data;

function through(fd, abs, compute) {
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw Object.assign(new Error(`Not a regular file: ${abs}`), { code: "ENOFILE" });
    return replaceContent(fs, fd, compute);
  } finally { fs.closeSync(fd); }
}

export function editTextFile(abs, area, fn) {
  const fd = area ? openInArea(abs, area, READ_WRITE) : fs.openSync(abs, READ_WRITE);
  return through(fd, abs, (old) => encodeText(fn(decodeText(old, abs)), abs));
}

function openToReplace(abs, area, link) {
  if (!area) return fs.openSync(abs, READ_WRITE | (link ? 0 : O.O_NOFOLLOW));
  return link ? openInArea(abs, area, READ_WRITE) : openFileWithoutReference(abs, area, { flags: READ_WRITE });
}
export function openable(abs, area, { link = true } = {}) { fs.closeSync(openToReplace(abs, area, link)); }

export function replaceTextFile(abs, area, data, judge, { create = false, link = true } = {}) {
  let fd;
  try { fd = openToReplace(abs, area, link); } catch (e) {
    if (e?.code !== "ENOENT" || !create) throw e;
    if (area) return writeInArea(abs, data, area, { judge });
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    // O_CREAT without O_EXCL and O_TRUNC: a file that appears right now is judged like any other, a link without a target gets one.
    fd = fs.openSync(abs, READ_WRITE | O.O_CREAT, 0o666);
  }
  return through(fd, abs, judged(data, judge));
}
