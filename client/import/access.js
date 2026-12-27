// May this app read the folder of another browser? Since macOS 27 that is not a matter of file rights alone: the system refuses the data of other makers'
// apps, or asks the person first. Which of the ways opens it on this Mac is known only by trying, so nothing is assumed:
//
//   "ready"      it can be read, right away or by now
//   "choose"     refused. The person chooses the folder in the dialog of the system, which can count as a yes
//   "full-disk"  refused after that as well: what is left is Full Disk Access, and the page explains what it means
//   "absent"     there is no such browser here
//
// Refused is never "nothing found". Every look is asynchronous: while the system shows its question the call stands, and the app must not.
import fs from "node:fs/promises";
import path from "node:path";
import { BROWSERS, faultOf, ImportFault } from "./browsers.js";

/** Only who has Full Disk Access can open it. It is opened and closed, never read. */
const PROOF = "Library/Application Support/com.apple.TCC/TCC.db";
const STATE_MAX = 32 * 1024 * 1024;

/** `chooseFolder(folder)`: the dialog of the system, standing in `folder` → the chosen one, null = cancelled. */
export function browserAccess({ home, chooseFolder }) {
  const chosen = new Set(); // the browsers whose folder was chosen by hand since the window came up
  const folderOf = (browser) => path.join(home, "Library", "Application Support", BROWSERS[browser].folder);
  const stateOf = (browser) => path.join(folderOf(browser), "Local State");

  /** The text of `Local State`: that it can be read is the answer, and it names the profiles. */
  async function read(browser) {
    const file = await fs.open(stateOf(browser), "r");
    try { if ((await file.stat()).size > STATE_MAX) throw new ImportFault("UNREADABLE"); return await file.readFile("utf8"); } finally { await file.close(); }
  }
  async function look(browser) {
    try { return { step: "ready", state: await read(browser) }; } catch (e) {
      const { code } = faultOf(e);
      if (code === "DENIED") return { step: chosen.has(browser) ? "full-disk" : "choose" };
      if (code === "NO_DATA") return { step: "absent" };
      throw faultOf(e);
    }
  }
  const real = async (folder) => { try { return await fs.realpath(folder); } catch { return path.resolve(folder); } };
  return {
    folderOf, look,
    /** Whether the folder is there. That it is can be seen without being let in. */
    async there(browser) { try { await fs.stat(folderOf(browser)); return true; } catch (e) { return e.code !== "ENOENT"; } },
    async choose(browser) {
      const folder = await chooseFolder(folderOf(browser));
      if (folder === null) return { step: "choose", cancelled: true };
      // The yes counts for the folder that was chosen: another one, or one inside of it, opens nothing.
      if (await real(folder) !== await real(folderOf(browser))) return { step: "choose", wrong: true };
      chosen.add(browser);
      return look(browser);
    },
    /** true: this app has Full Disk Access right now, also after macOS started it anew for that. null: nobody knows. */
    async fullDisk() {
      try { await (await fs.open(path.join(home, PROOF), "r")).close(); return true; } catch (e) { return faultOf(e).code === "DENIED" ? false : null; }
    },
  };
}
