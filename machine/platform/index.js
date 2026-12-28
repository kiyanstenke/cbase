// The ONE place that knows which operating system this is. Everything else in the service — and everything on the server — asks this
// module and the reported capabilities, never `process.platform` (guard: machine/test/platform.test.mjs).
//
// One flat module per system (`<os>.js`), each with exactly the functions of FUNCTIONS. A function a system cannot do is there all the
// same and gives its `cannot` answer, and the matching capability is missing from `can()`. An unknown system is an error at the start,
// never a guess. A new system is a new file and its name in SYSTEMS; no other file changes.
//
//   paths(home?)           → { service, copies, logs, tmp }; `home`: another than that of this process
//   name()                 → what the person called this computer, or null: nobody did, or the system knows no such name. Not its name in the network
//   can(measured)          → the capabilities this machine has (names from protocol.js), measured now; `measured.terminal`: whether a
//                            pseudo terminal could be opened (the service tries that itself, it is the same everywhere); `measured.env`: the
//                            environment of the login shell, whose PATH finds the person's programs (an autostart has a short one)
//   key.create()           → the public key (base64 of the uncompressed P-256 point), kept if it exists; key.sign(bytes) → DER, base64;
//   key.remove()
//   confirm(text)          → "yes" | "no" | "none" (nobody can be asked here)
//   notify(title, text)    → shown or not
//   autostart(on)          → done or not
//   awake(on)              → done or not; holds off idle sleep only
//   family(proc)           → [{ pid, startedAt }]: the process, its descendants, its group, and who carries its mark. `startedAt` is opaque,
//                            only equality counts.
//                            proc: { pid, startedAt|null, own, known:[{ pid, startedAt }], mark, scopes:[…] }. A number whose start time does
//                            not match is a foreign process and never in the list. `own`: started by this very service, its output still open.
//                            `mark`: the value of MARK in the environment, which a child inherits however it detaches; one that ends in "."
//                            stands for all that begin with it. Not every program shows its environment, so it is one way of several.
//                            `scopes`: also everybody the system counts to one of these (see scope()).
//                            `named`: each with the `name` of its program, for a person to read.
//                            `grouped`: each with the `group` it stands in, where one of the family leads or led that; among `known` such a one brings in who stands in that group now, also after
//                            its leader was ended. Only as long as somebody keeps looking: numbers of groups are given out again later. A hard stop reaches
//                            the groups as a whole.
//                            `guess`: also who only stands in a group with its number while the process itself is gone — enough to say
//                            "something may still live", never to end it.
//   families([proc])       → the same for several with one look at the processes
//   stop(proc, how)        → "soft" | "hard" to that family; resolves to the list, with `denied` where the system lets nobody of here end it
//   scope()                → an opaque name for what the system itself keeps together: everything the service starts belongs to it, also what
//                            detaches and what outlives the service. null: there is none, or it holds programs of the person too
//   shell()                → { program, args(command|null), env } the person's login shell; null = interactive; `env`: what it exports
//   posixShell()           → a path, or null
//   standIns(env)          → [file]: programs of the system that lie there without being installed. Starting one would open the system's own dialog that
//                            wants to install it, so the service takes them for not there: it neither starts nor offers them. Looked at, never started
//   noDialog(env)          → { name: value }: variables with which such a program, started by another one, says that nothing is there instead of opening
//                            that dialog. For everything nobody sits in front of
//   endpoint(folder)       → where the commands on this machine reach the service of this folder (`net` listens on it and connects to it)
//   listeners()            → [{ port, address, program, pid }]; `pid` null: of a process of somebody else
//   permissions()          → [{ id, state }] · ask(id) → state
//   trash(path)            → moved or not
//   unbacked(folder)       → left out of the backups of this system or not
//   packaged()             → { folder, program }: the one folder a package of this system holds, and where in it the program lies that the autostart
//                            starts; null: there is no package for it
//   verifyPackage(file, like?) → signed by the same identity as this service, and checked by the maker of the system where it does that; `like`: as that app, for the desktop app, which asks before a
//                            service lies here
//   signer(app)            → who signed that program, as an opaque name, or null: nobody whom this system knows
import os from "node:os";

/** The variable every process of the service carries, with everything it starts: `<service>.<number>`. */
export const MARK = "CBASE_MACHINE_RUN";
/** In a text of variables: the mark, or undefined. */
export const markIn = (text) => [...text.matchAll(new RegExp(`(?:^|[ \0])${MARK}=([0-9a-f]{16}\\.\\d+)(?=[ \0]|$)`, "g"))].at(-1)?.[1];

export const SYSTEMS = Object.freeze(["darwin", "linux"]);

/** The contract: every function with the answer of a system that cannot do it (`undefined`: every system must). */
export const FUNCTIONS = Object.freeze({
  paths: undefined, can: undefined, key: undefined, family: undefined, families: undefined, stop: undefined, shell: undefined, posixShell: undefined, listeners: undefined,
  endpoint: undefined, name: null, scope: null, standIns: Object.freeze([]), noDialog: Object.freeze({}),
  confirm: "none", notify: false, autostart: false, awake: false, permissions: Object.freeze([]), ask: "unasked", trash: false, verifyPackage: false, signer: null, unbacked: false, packaged: null,
});

export async function platformFor(name = process.platform) {
  if (!SYSTEMS.includes(name)) throw new Error(`cbase Machine does not run on ${name} yet (it knows ${SYSTEMS.join(", ")})`);
  return import(`./${name}.js`);
}

/** Only for display and for choosing the package. */
export const system = () => ({ os: process.platform, arch: process.arch, name: `${os.type()} ${os.release()}` });
