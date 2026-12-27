// The browsers logins are imported from. `folder`: below ~/Library/Application Support. Which key of the keychain belongs to each stands in the helper
// alone (native/vault-key.swift, `browserKeys`): what this process names is one of these ids, never an entry of the keychain.
export const BROWSERS = Object.freeze({
  chrome: Object.freeze({ name: "Chrome", folder: "Google/Chrome" }),
  edge: Object.freeze({ name: "Edge", folder: "Microsoft Edge" }),
  brave: Object.freeze({ name: "Brave", folder: "BraveSoftware/Brave-Browser" }),
});
export const isBrowser = (id) => typeof id === "string" && Object.hasOwn(BROWSERS, id);

/** Why nothing was read. The code is all that is told: a message of the system names files, and one of a database can quote what is in it. */
export class ImportFault extends Error { constructor(code, more = {}) { super(code); this.name = "ImportFault"; this.code = code; this.more = more; } }
/** An error of the file system as one of those: refused is not missing, and neither is "nothing found". */
export function faultOf(e) {
  if (e instanceof ImportFault) return e;
  if (e?.code === "EPERM" || e?.code === "EACCES") return new ImportFault("DENIED");
  return new ImportFault(e?.code === "ENOENT" ? "NO_DATA" : "UNREADABLE");
}
