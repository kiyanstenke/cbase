// Everything the stocks of the sign-ins have that is not one project's (electron/server/logins/): to compare before with after, every row and every byte. For login-apart.test.js and login-apart-pages.test.js.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DIRS } from "../electron/server/app-state.js";
import { workspaceProfiles } from "../electron/server/logins/forget.js";
import * as stock from "../electron/server/logins/stock.js";

/** Of the workspace `ws` and every project but `p`: the rows, and the files of Local Storage in the folders of the projects and in the two profiles of the workspace. */
export function others(p, ws) {
  const db = new DatabaseSync(path.join(DIRS.data, "logins", "stock.db"), { readOnly: true, timeout: 5_000 }), out = {}, theirs = `proj:${p}`, mine = (r) => [r.place, r.line].includes(theirs);
  try {
    // Not which chat's profile has whose state: those of the project may be on the line of the workspace until it has a sign-in of its own. What the stocks have is looked at.
    for (const table of ["cookies", "gone", "cuts", "copies", "changed", "chores", "places", "swept", "imported"]) out[table] = db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all().filter((r) => !mine(r)).map((r) => JSON.stringify(r));
    out.profiles = workspaceProfiles(ws).map((dir) => JSON.stringify(stock.profileOf(dir)));
  } finally { db.close(); }
  const folder = path.join(DIRS.data, "logins", "site-data"), places = [...workspaceProfiles(ws), ...(fs.existsSync(folder) ? fs.readdirSync(folder).filter((id) => id !== p && !id.endsWith(".new")).map((id) => path.join(folder, id)) : [])];
  const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort().map((f) => path.join(dir, f)).filter((f) => fs.lstatSync(f).isFile()) : []);
  out.files = places.flatMap(files).map((f) => `${f} ${fs.readFileSync(f, "latin1")}`);
  return out;
}
