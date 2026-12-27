// After a large import. Local Storage is written by a page of each address, one after the other (browser-steps.js): some hundred of them take many seconds, and every browser that starts would do it for itself, until the
// first one has ended and given back what it has. Somebody waits for those. So once a person is through with an import, a browser nobody sees does it for the stock of that place, and the others take it over as files.
//
// It is a browser like any other (session.js), on a profile that is thrown away. If it does not come up, or the server ends meanwhile, the next browser does what is due, as always.
import fs from "node:fs";
import { launchBrowser } from "../browser-launch.js";
import { endGroup } from "../runtime/process-group.js";
import * as store from "../store.js";
import { siteDataDir, throwawayProfile, workspaceProfiles } from "./forget.js";
import { loginsOf } from "./session.js";
import { choresAfter, dropProfile, placeOf, profileOf, stockReady } from "./stock.js";

/** So many addresses still to be written: about what the start of a browser costs, and more than anybody brings with a website or two. */
export const CATCH_UP_FROM = 20;

/** → promise: whether there was so much to do. */
export async function catchUp({ kind, id }) {
  const project = kind === "project" ? store.getProject(id) : null, workspaceId = project ? project.workspaceId : id;
  if (!stockReady() || (kind === "project" ? !project : !store.getWorkspace(id))) return false;
  const stocks = workspaceProfiles(workspaceId), done = Math.max(...(project ? [siteDataDir(id)] : stocks).map((dir) => profileOf(dir)?.chore ?? 0));
  if (choresAfter(placeOf({ kind, id }), done).filter((c) => c.kind === "set").length < CATCH_UP_FROM) return false;
  const profile = throwawayProfile(), logins = loginsOf({ workspaceId, projectId: project ? id : null, profile, stocks, hidden: true });
  let proc = null;
  try {
    await logins.prepare();
    const { gate } = await launchBrowser({ profileDir: profile, window: { w: 800, h: 600 }, onProcess: (p) => { proc = p; } }), over = new Promise((r) => { proc.once("exit", r); });
    await logins.start(gate);
    await logins.end();
    await gate.send("Browser.close").catch(() => {}); // in order: it writes its databases now
    await over;
  } finally {
    if (proc) await endGroup(proc, { graceMs: 1_000 });
    await logins.over();
    dropProfile(profile);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  return true;
}
