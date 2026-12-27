// Preloaded into the server process (`crash({ execArgv: ["--import", …] })`): the server dies, as by SIGKILL, at the very moment it hands a message
// over to a process, a machine or a model. The words in the message say when:
//   DIES-BEFORE   everything is decided, not one byte has left          DIES-BEHIND   the message has left, the server does nothing more
//   CBASE_TEST_DIES_AT (environment, a pattern): not one byte of the first thing that fits it has left
//   CBASE_TEST_DIES_WRITTEN (the same): the first row that fits it, as statement and values, is in the database, and nothing else happens
//   CBASE_TEST_DIES_UNWRITTEN (the same): that row is not in the database any more
import { createRequire, syncBuiltinESMExports } from "node:module";
const require = createRequire(import.meta.url);
const net = require("node:net"), processes = require("node:child_process");

const at = process.env.CBASE_TEST_DIES_AT && new RegExp(process.env.CBASE_TEST_DIES_AT);
const moment = (bytes) => /DIES-(BEFORE|BEHIND)/.exec(bytes)?.[1];
function dies(when, act) {
  if (when === "BEHIND") act();
  process.kill(process.pid, "SIGKILL");
  for (;;); // until it arrives
}
const framed = new WeakSet();
const write = net.Socket.prototype.write;
net.Socket.prototype.write = function (chunk, ...more) {
  const bytes = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  // The input of a process, a frame of bytes to a machine (its head goes first, both corked), or a request to the model: not what a client is told.
  const over = this._handle?.constructor.name === "Pipe" || framed.has(this) || bytes[0] === 0x82 || bytes.includes('"messages":[');
  if (bytes[0] === 0x82 && bytes.length <= 10) framed.add(this); else framed.delete(this);
  const when = at?.test(bytes) ? "BEFORE" : over && moment(bytes);
  return when ? dies(when, () => { write.call(this, chunk, ...more); while (this.writableCorked) this.uncork(); }) : write.call(this, chunk, ...more);
};
const [written, unwritten] = ["WRITTEN", "UNWRITTEN"].map((k) => process.env[`CBASE_TEST_DIES_${k}`]).map((p) => p && new RegExp(p));
if (written || unwritten) {
  const { DatabaseSync } = require("node:sqlite"), { prepare } = DatabaseSync.prototype;
  DatabaseSync.prototype.prepare = function (sql, ...more) {
    const statement = prepare.call(this, sql, ...more);
    if (!/^\s*(INSERT|UPDATE)/.test(sql)) return statement;
    const { run } = statement;
    statement.run = function (...values) {
      const row = `${sql} ${JSON.stringify(values)}`;
      if (unwritten?.test(row)) dies("UNWRITTEN");
      const r = run.apply(this, values);
      return written?.test(row) ? dies("WRITTEN") : r;
    };
    return statement;
  };
}
const { spawn } = processes;
processes.spawn = (program, args, ...more) => {
  const when = Array.isArray(args) && moment(args.join(" "));
  return when ? dies(when, () => spawn(program, args, ...more)) : spawn(program, args, ...more);
};
syncBuiltinESMExports();
