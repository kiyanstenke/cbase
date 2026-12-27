// The program that looks after the folder of a chat on the machine and brings home what a turn left there. It is started with `node -e`, one job per
// process; the job comes as JSON on stdin, the folder of the chat as its argument. The server's side and what the jobs are for: ../belongings.js.
// It says no path of the machine: the server knows them, and how this machine writes them.
//
//   { do: "ready", attachments: [[name, size]] }
//        makes the folders of the chat → { missing: [name], up }; `up`: so many folders above the working folder is its Git root (0: it is its own, or none)
//   { do: "session", provider, sid, have: [[rel, size, tail]] }
//   { do: "outputs", have: { rel: [size, changed] }, skip: [name], maxFiles, maxBytes }
//        → one line { files: [{ rel, from, size, changed }], left }, then for every piece of a file one line { i, n } and its n bytes; { i: -1 } is the end
//
// A session file is only ever written on, so the server gets what stands behind its part — if that part is the beginning of the file here (`tail`: the
// checksum of its last bytes); otherwise the whole file. `rel` "" is the session itself, any other name lies in the folder beside it.
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const folder = process.argv[1];
const PIECE = 1024 * 1024;
const TAIL = 4096;
const write = (x) => new Promise((done) => { if (process.stdout.write(x)) done(); else process.stdout.once("drain", done); });
const sizeOf = (file) => { try { const s = fs.lstatSync(file); return s.isFile() ? s.size : -1; } catch { return -1; } };

/** The regular files below `root`, never through a link. → [{ rel, file, size, changed }] */
function filesBelow(root, skip = []) {
  const out = [];
  const go = (dir, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!rel && skip.includes(e.name)) continue;
      const file = path.join(dir, e.name), name = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) go(file, name);
      else if (e.isFile()) try { const s = fs.lstatSync(file); out.push({ rel: name, file, size: s.size, changed: Math.round(s.mtimeMs) }); } catch { /* gone meanwhile */ }
    }
  };
  go(root, "");
  return out;
}

function tailAt(file, end) {
  const bytes = Buffer.alloc(Math.min(TAIL, end));
  const fd = fs.openSync(file, "r");
  try { fs.readSync(fd, bytes, 0, bytes.length, end - bytes.length); } finally { fs.closeSync(fd); }
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

async function send(files, left) {
  await write(`${JSON.stringify({ files: files.map(({ file: _f, ...f }) => f), left })}\n`);
  const bytes = Buffer.alloc(PIECE);
  for (const [i, f] of files.entries()) {
    let fd;
    try { fd = fs.openSync(f.file, "r"); } catch { continue; } // gone meanwhile, or nobody may read it: the server sees that it is short
    try {
      for (let at = f.from; at < f.size;) {
        const n = fs.readSync(fd, bytes, 0, Math.min(PIECE, f.size - at), at);
        if (!n) break;
        await write(`${JSON.stringify({ i, n })}\n`);
        await write(Buffer.from(bytes.subarray(0, n)));
        at += n;
      }
    } finally { fs.closeSync(fd); }
  }
  await write(`${JSON.stringify({ i: -1 })}\n`);
}

const newest = (files) => files.sort((a, b) => b.changed - a.changed)[0];
function sessionFiles({ provider, sid }) {
  if (provider === "codex") {
    const root = path.join(process.env.CODEX_HOME, "sessions");
    const f = newest(filesBelow(root).filter((x) => /(^|\/)rollout-[^/]*$/.test(x.rel) && x.rel.endsWith(`-${sid}.jsonl`)));
    return f ? [f] : [];
  }
  const root = path.join(process.env.CLAUDE_CONFIG_DIR, "projects");
  let folders = [];
  try { folders = fs.readdirSync(root); } catch (e) { if (e.code !== "ENOENT") throw e; } // nobody has worked here yet
  const f = newest(folders.map((name) => ({ rel: "", file: path.join(root, name, `${sid}.jsonl`) })).filter((x) => sizeOf(x.file) >= 0)
    .map((x) => { const s = fs.lstatSync(x.file); return { ...x, size: s.size, changed: Math.round(s.mtimeMs) }; }));
  return f ? [f, ...filesBelow(path.join(path.dirname(f.file), sid))] : [];
}

const jobs = {
  async ready({ attachments }) {
    for (const d of ["attachments", "outputs"]) fs.mkdirSync(path.join(folder, d), { recursive: true, mode: 0o700 });
    let up = 0;
    for (let d = process.cwd(); !fs.existsSync(path.join(d, ".git")); d = path.dirname(d), up++) if (path.dirname(d) === d) { up = 0; break; }
    await write(`${JSON.stringify({ missing: attachments.filter(([name, size]) => sizeOf(path.join(folder, "attachments", name)) !== size).map(([name]) => name), up })}\n`);
  },
  async session({ provider, sid, have }) {
    const known = new Map(have.map(([rel, size, tail]) => [rel, { size, tail }]));
    const files = sessionFiles({ provider, sid }).map((f) => {
      const k = known.get(f.rel);
      return { ...f, from: k && k.size <= f.size && tailAt(f.file, k.size) === k.tail ? k.size : 0 };
    });
    await send(files.filter((f) => f.from < f.size || !known.has(f.rel)), 0);
  },
  async outputs({ have, skip, maxFiles, maxBytes }) {
    const news = filesBelow(path.join(folder, "outputs"), skip)
      .filter(({ rel, size, changed }) => !have[rel] || have[rel][0] !== size || Math.abs(have[rel][1] - changed) > 1)
      .sort((a, b) => b.changed - a.changed);
    let bytes = 0;
    const taken = news.filter((f, i) => i < maxFiles && bytes + f.size <= maxBytes && ((bytes += f.size), true)).map((f) => ({ ...f, from: 0 }));
    await send(taken, news.length - taken.length);
  },
};

let text = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { text += d; }).on("end", () => {
  const job = JSON.parse(text);
  jobs[job.do](job).catch((e) => { process.stderr.write(String(e && e.stack || e)); process.exitCode = 1; });
});
