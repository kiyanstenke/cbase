// What the language service has to know of a connected machine (an instance with `kind: "machine"`). The core stays here; the language
// server, the files and the programs are there. A leaf: what machines/ knows comes through the seam (server.js).
//
// WHAT IS DIFFERENT THERE, and where it is done:
//   the packages   the service of the machine brings them (`entryFor`, lsp/table.js); nobody has set them up ⇒ `missing`, and the state carries
//                  `machine`: its name, how much is loaded, and what became of the last set-up. Nothing sets them up by itself.
//   the trust      whatever runs in the folder may run what lies in it (its TypeScript, its Python, its formatter), and that is a person's own machine:
//                  without the yes of a person to this folder nothing starts there, not even a look (`refusal`, `MACHINE_UNTRUSTED` with `trust`:
//                  { answer: null | "no", name, folder }). Only the routes of the interface take the answer, no tool does (machines/routes.js).
//   the end        an unused server ends after THERE_IDLE_MS. It ends with the connection, with the permission, with the trust, when agents are stopped there and
//                  when the last chat has left the folder (lsp/sessions.js `sweepThere`). None of that is a crash: the next question starts
//                  a new one at once, or says why it cannot.
//   the memory     the gate of this server measures this server; it is not asked.
//   the look       what the folder has for Python and for formatting is asked there (lsp/look-there.js), never read here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as access from "../runtime/fileAccess.js";
import { tmpThere } from "../runtime/onMachine.js";
import { rulesOf, uriOfPath } from "./text.js";

let seam = null;
/** `(inst) => { refusal, id, name, installed, offered, download, setup }` — machines/language.js. `refusal`: why no language server may work in this
 *  folder now, an error with `code` and `status`, or null. */
export function setLanguageServersThere(fn) { seam = typeof fn === "function" ? fn : null; }

export const isThere = (inst) => inst?.kind === "machine";
export function aboutThere(inst) {
  if (!seam) throw new Error("language servers on a machine: without a seam — server.js sets it at start (setLanguageServersThere)");
  return seam(inst);
}
/** The part of a state that says how the packages come to be there. */
export function shownThere(inst) {
  const { id, name, offered, download, setup } = aboutThere(inst);
  return { id, name, offered, download, setup };
}

/** Without a question for this long a language server ends on a machine: it takes up to 865 MB of the memory of somebody at work. */
export const THERE_IDLE_MS = 10 * 60_000;

/** The server's texts in the language of the interface (`file`, of this server) laid down in the temporary folder of the service there → its file://
 *  address, or null. */
export async function layMessages(inst, file) {
  if (!file) return null;
  const data = fs.readFileSync(file);
  const folder = tmpThere(inst);
  const there = rulesOf(inst).join(folder, `cbase-lsp-${crypto.createHash("sha256").update(data).digest("hex").slice(0, 16)}-${path.basename(file)}`);
  await access.write(inst, there, data); // the system may have cleared it away since the last time
  return uriOfPath(there, inst);
}
