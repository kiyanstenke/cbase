#!/usr/bin/env node
// `cbase-machine`: the service and the commands of this machine in one program. On macOS the signed starter calls it, on Linux and from the
// repository it is `node machine/main.js`.
//
//   run                      the service (what the autostart starts). Ends with code 0 to be started again (an update), 3: another one runs on
//                            this folder, 4: this machine is not connected to any cbase
//   connect <server> · status · check · setup · allow · phone · permission · stop · start · log · verify · settle · disconnect · uninstall     commands.js
//   --channel <url>          tests: the service without a gateway, straight to a channel; nothing is asked and everything is allowed
//
// SIGTERM and SIGINT end what it hosts, then itself. A second one for the same folder ends at once with code 3 and touches nothing. Tests
// set other limits with `--limits <json>`.
import process from "node:process";
import { parseArgs } from "node:util";
import { Refused, USAGE, command } from "./commands.js";
import { Taken } from "./lock.js";
import { platformFor } from "./platform/index.js";
import { NotPaired, runMachine } from "./runner.js";
import { startService } from "./service.js";

// The id of a pairing is random and may begin with a dash; as a word of its own it would be taken for an option.
const args = process.argv.slice(2), at = args.indexOf("--pairing");
if (at >= 0 && at + 1 < args.length) args.splice(at, 2, `--pairing=${args[at + 1]}`);
const { values, positionals } = parseArgs({
  args,
  allowPositionals: true,
  options: {
    channel: { type: "string" }, limits: { type: "string", default: "{}" }, name: { type: "string" }, pairing: { type: "string" }, json: { type: "boolean", default: false },
    all: { type: "boolean", default: false }, "take-back": { type: "string" }, last: { type: "string" }, wait: { type: "boolean", default: false }, user: { type: "string" }, grant: { type: "string", multiple: true }, "sign-out": { type: "boolean", default: false }, unconnected: { type: "boolean", default: false }, again: { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false },
  },
});
const [what, ...rest] = positionals;

async function service() {
  const limits = JSON.parse(values.limits);
  const platform = await platformFor();
  if (values.channel) { const s = await startService({ url: values.channel, platform, limits }); return () => s.close({ end: true }); }
  const m = await runMachine({ platform, limits, over: (code) => process.exit(code) });
  return () => m.close();
}

if (values.channel || what === "run") {
  let close = null;
  let asked = false;
  const end = () => { asked = true; close?.().then(() => process.exit(0)); };
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, end);
  try { close = await service(); } catch (e) {
    if (!(e instanceof Taken) && !(e instanceof NotPaired)) throw e;
    console.error(e.message);
    process.exit(e instanceof Taken ? 3 : 4);
  }
  if (asked) end(); // while it was starting
} else if (!what || values.help) {
  console.log(USAGE);
  process.exitCode = values.help ? 0 : 2;
} else {
  try { process.exitCode = await command(what, rest, { ...values, platform: await platformFor() }); } catch (e) {
    if (values.json) console.log(JSON.stringify({ error: e.message, code: e instanceof Refused ? e.code : null, names: e.names }));
    console.error(e instanceof Refused || !process.env.CBASE_MACHINE_DEBUG ? e.message : e);
    process.exitCode = 1;
  }
}
