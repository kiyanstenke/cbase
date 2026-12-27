// The signed starter of macOS as a dummy: the same calls (platform/darwin/starter.js), a key in a file, and nothing that reaches the system.
// What it was asked is written down in `starter.jsonl` beside it; `confirm.txt` there holds the answer of the person ("yes" without it), and while
// `confirm-waits` lies there the question stands on the screen.
// On a system whose platform never asks a starter it lies unused.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const home = process.env.CBASE_FAKE_STARTER;
const [, , , verb, ...args] = process.argv;
const parts = [];
for await (const part of process.stdin) parts.push(part); // not readFileSync(0): on a pipe that is not filled yet it fails with EAGAIN
const input = Buffer.concat(parts);
const answer = await {
  can: () => ({ confirm: true, notify: true, hardwareKey: true }),
  "key-create"([file]) {
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    const { x, y } = crypto.createPublicKey(fs.readFileSync(file)).export({ format: "jwk" });
    return { publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]).toString("base64") };
  },
  "key-sign": ([file]) => ({ signature: crypto.sign("sha256", input, fs.readFileSync(file)).toString("base64") }),
  confirm: async () => {
    if (fs.existsSync(path.join(home, "confirm-waits"))) { fs.writeFileSync(path.join(home, "confirm-asked"), ""); while (fs.existsSync(path.join(home, "confirm-waits"))) await new Promise((r) => { setImmediate(r); }); }
    if (fs.existsSync(path.join(home, "confirm-dies"))) process.kill(process.pid, "SIGKILL"); try { return { answer: fs.readFileSync(path.join(home, "confirm.txt"), "utf8").trim() }; } catch { return { answer: "yes" }; }
  },
  notify: () => ({ shown: true }),
  trash([target]) { fs.renameSync(target, path.join(home, `trashed-${path.basename(target)}`)); return { moved: true }; },
  "no-backup": () => ({ done: true }),
  verify: ([app]) => ({ same: fs.existsSync(path.join(app, "signed")) }),
  autostart: () => ({ done: !fs.existsSync(path.join(home, "autostart-refused")) }),
}[verb]?.(args);
// `autostart-dies`: whoever asked for the autostart ends right there, as with a crash or the power gone.
if (verb === "autostart" && fs.existsSync(path.join(home, "autostart-dies"))) { process.kill(process.ppid, "SIGKILL"); fs.appendFileSync(path.join(home, "starter.jsonl"), `${JSON.stringify({ verb: "autostart died", args: [] })}\n`); process.exit(1); }
if (!answer) { console.error(`the fake starter does not know ${verb}`); process.exit(1); }
if (!["can", "key-sign"].includes(verb)) fs.appendFileSync(path.join(home, "starter.jsonl"), `${JSON.stringify({ verb, args, input: input.toString("utf8") })}\n`);
console.log(JSON.stringify(answer));
