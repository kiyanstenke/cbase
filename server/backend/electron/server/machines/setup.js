// What a person has set up on a machine: Claude Code, Codex, the language servers. One at a time per machine; the interface sees it in the list of the
// machines and in the event `machine` (routes.js).
//
//   setUp(id, what)      asks the machine for it; throws MACHINE_BUSY while another one runs
//   cancelSetUp(id)      ends it there; nothing of it stays
//   setupOf(id)          { what, state: "running" | "done" | "failed", error } — how the last one stands or ended, until the next — or null
//   watchSetUps()        → ends it
// WITHOUT A CONNECTION it goes on there. At the next contact it is asked for again: the machine takes that for the same one, so the end is heard, and one
// that ended with the service begins again. Only a person begins one, and only for as long as nobody has stopped the machine.
import { T } from "../i18n.js";
import { noFromMachine } from "../runtime/onMachine.js";
import * as store from "../store.js";
import { machineOnline, onArrival, operate } from "./channel.js";

export const SET_UP = Object.freeze(["claude", "codex", "lsp"]);
const setups = new Map();
let tell = () => {};
/** routes.js: `(id)`, everybody hears of it. */
export function setSetupTeller(fn) { tell = fn; }
export const setupOf = (id) => setups.get(id) || null;

const nameOf = (id) => store.getMachine(id)?.name || id;
const inWords = (id, { code, message }) => (code === "DISK_FULL" ? T`The disk of ${nameOf(id)} has too little free space for this.`
  : code === "NO_NETWORK" ? T`${nameOf(id)} does not reach the registry of npm, where this is loaded from.`
    : code === "CHECKSUM" ? T("What was loaded is not what cbase knows. Nothing of it was kept.")
      : code === "PROGRAM_MISSING" ? T`cbase Machine on ${nameOf(id)} was not installed from its package and cannot set anything up.`
        : code === "NOT_ALLOWED" ? T`Nobody has allowed this on ${nameOf(id)}.`
          : T`This could not be set up on ${nameOf(id)}. What was said there: ${message}`);

function ask(id, mine) {
  const end = (next) => {
    if (setups.get(id) !== mine) return;
    if (next) setups.set(id, next); else setups.delete(id);
    tell(id);
  };
  operate(id, "setup", { what: mine.what }).then(() => end({ what: mine.what, state: "done", error: "" }), (e) => {
    if (e?.code === "MACHINE_OFFLINE") return; // asked again at the next contact
    if (e?.code === "MACHINE_STOPPED" || e?.code === "CANCELLED") end(null);
    else end({ what: mine.what, state: "failed", error: inWords(id, { code: e?.code, message: e?.message || String(e) }) });
  });
}

export function setUp(id, what) {
  if (setups.get(id)?.state === "running") throw noFromMachine("MACHINE_BUSY", T("Something is being set up there already."));
  const mine = { what, state: "running", error: "" };
  setups.set(id, mine);
  ask(id, mine);
  tell(id);
}

export async function cancelSetUp(id) {
  const mine = setups.get(id);
  if (mine?.state !== "running") return;
  await operate(id, "setup", { what: mine.what, cancel: true });
  if (setups.get(id) === mine) { setups.delete(id); tell(id); }
}

/** The person forgot the machine, or stopped everything on it (which ends it there, too): nobody asks for it again. */
export function dropSetUp(id) { setups.delete(id); }
export function watchSetUps() {
  const off = onArrival((id) => { const mine = setups.get(id); if (mine?.state === "running" && machineOnline(id)) ask(id, mine); });
  return () => { off(); setups.clear(); };
}
