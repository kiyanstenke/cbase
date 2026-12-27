// Which websites have a sign-in of a project's own, and what was imported from a person's own browser. NOTHING of a cookie ever stands in this
// file, neither its name nor its value: those lie in a database of their own (logins/stock.js). Registration "login-lines" in store.js.
//
// `login_owned`: one row per project, website (the registered name, vault/site.js) and why. While a project has ONE row that holds (`ended_at` NULL), nothing its
//   browsers change goes to anybody else (logins/apart.js), and of the websites in its rows nobody else's sign-in comes in.
//   source  entry   a login of the vault is allowed for this project by name. The gateway sends the WHOLE state each time (setOwnedLogins).
//           import  somebody imported the website for this project
//   A row whose time is over stays for a while: what the project had kept lies there as long, and a switch set back loses nothing.
// `login_imports`: one row per place and website, for the list a person sees. A new import of the same website replaces it.
//
// The rows fall with the project or the workspace (workspaces.js), what lies in logins/stock.js and on the disk with logins/forget.js.
import { db, inOneTransaction } from "./db.js";

function initLoginLinesSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS login_owned (
      project_id TEXT NOT NULL,
      domain TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('entry', 'import')),
      since INTEGER NOT NULL,
      ended_at INTEGER,
      PRIMARY KEY (project_id, domain, source)
    );
    CREATE TABLE IF NOT EXISTS login_imports (
      scope_kind TEXT NOT NULL CHECK (scope_kind IN ('workspace', 'project')),
      scope_id TEXT NOT NULL,
      site TEXT NOT NULL,
      browser TEXT NOT NULL,
      profile TEXT NOT NULL,
      profile_label TEXT NOT NULL,
      device TEXT NOT NULL,
      cookies INTEGER NOT NULL,
      storage INTEGER NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (scope_kind, scope_id, site)
    );
  `);
}

const own = (projectId, domain, source, now) => db.prepare(`INSERT INTO login_owned (project_id, domain, source, since) VALUES (?, ?, ?, ?)
  ON CONFLICT (project_id, domain, source) DO UPDATE SET since = excluded.since, ended_at = NULL WHERE ended_at IS NOT NULL`).run(projectId, domain, source, now);
const disown = (projectId, domain, source, now) => db.prepare("UPDATE login_owned SET ended_at = ? WHERE project_id = ? AND domain = ? AND source = ? AND ended_at IS NULL").run(now, projectId, domain, source);

/** The websites this project has a sign-in of its own for right now, whatever for. One is enough, and all its browsers change is the project's. */
const ownedLogins = (projectId) => db.prepare("SELECT DISTINCT domain FROM login_owned WHERE project_id = ? AND ended_at IS NULL ORDER BY domain").all(projectId).map((r) => r.domain);

/** Those that belong to it or did until lately: what the project had of its own is still there. */
const everOwnedLogins = (projectId) => db.prepare("SELECT DISTINCT domain FROM login_owned WHERE project_id = ? ORDER BY domain").all(projectId).map((r) => r.domain);

/** Takes over the state the gateway sent: `projects` = `[{ projectId, domains }]`, everything there is; what is not in it ends. A project nobody knows here
 *  is left out: a login stays allowed for one that was deleted. → what changed, `[{ projectId, began, ended }]`, by what holds and not by the reason. */
function setOwnedLogins(projects, now = Date.now()) {
  return inOneTransaction(() => {
    const all = () => new Map(db.prepare("SELECT id FROM projects").all().map((p) => [p.id, ownedLogins(p.id)]));
    const before = all(), wanted = new Map();
    for (const { projectId, domains } of projects) if (before.has(projectId)) wanted.set(projectId, new Set([...(wanted.get(projectId) ?? []), ...domains]));
    for (const r of db.prepare("SELECT project_id, domain FROM login_owned WHERE source = 'entry' AND ended_at IS NULL").all()) if (!wanted.get(r.project_id)?.has(r.domain)) disown(r.project_id, r.domain, "entry", now);
    for (const [projectId, domains] of wanted) for (const d of domains) own(projectId, d, "entry", now);
    return [...all()].flatMap(([projectId, there]) => {
      const held = before.get(projectId), began = there.filter((d) => !held.includes(d)), ended = held.filter((d) => !there.includes(d));
      return began.length || ended.length ? [{ projectId, began, ended }] : [];
    });
  });
}

/** Projects that had a sign-in of their own until `before` or earlier, and have none any more: everything they kept can go. */
const projectsNoLongerApart = (before) => db.prepare("SELECT project_id FROM login_owned GROUP BY project_id HAVING COUNT(*) = COUNT(ended_at) AND MAX(ended_at) <= ?").all(before).map((r) => r.project_id);
/** Websites that belonged to a project until `before` or earlier, and do not any more: what it kept of them can go. */
const endedOwnedLogins = (before) => db.prepare(`SELECT project_id AS projectId, domain FROM login_owned GROUP BY project_id, domain HAVING COUNT(*) = COUNT(ended_at) AND MAX(ended_at) <= ?`).all(before).map((r) => ({ ...r }));
/** After it went: the rows as well. One that began again meanwhile stays. */
const forgetOwnedLogin = (projectId, domain, before) => db.prepare("DELETE FROM login_owned WHERE project_id = ? AND domain = ? AND ended_at <= ?").run(projectId, domain, before).changes;

const IMPORT = Object.freeze({ browser: "browser", profile: "profile", profileLabel: "profile_label", device: "device", cookies: "cookies", storage: "storage", at: "at" });
/** `scope`: `{ kind, id }`, "workspace" or "project". For a project the website is its own from now on. */
function putLoginImport(scope, { site, ...what }) {
  inOneTransaction(() => {
    const keys = Object.keys(IMPORT);
    db.prepare(`INSERT OR REPLACE INTO login_imports (scope_kind, scope_id, site, ${keys.map((k) => IMPORT[k]).join(", ")}) VALUES (?, ?, ?, ${keys.map(() => "?").join(", ")})`).run(scope.kind, scope.id, site, ...keys.map((k) => what[k]));
    if (scope.kind === "project") own(scope.id, site, "import", what.at);
  });
}
/** → whether there was one. For a project it ends that the website is its own, unless a login says so as well. */
function dropLoginImport(scope, site, now = Date.now()) {
  return inOneTransaction(() => {
    if (scope.kind === "project") disown(scope.id, site, "import", now);
    return db.prepare("DELETE FROM login_imports WHERE scope_kind = ? AND scope_id = ? AND site = ?").run(scope.kind, scope.id, site).changes > 0;
  });
}
const loginImports = (scope) => db.prepare("SELECT * FROM login_imports WHERE scope_kind = ? AND scope_id = ? ORDER BY site").all(scope.kind, scope.id)
  .map((r) => ({ site: r.site, ...Object.fromEntries(Object.entries(IMPORT).map(([key, column]) => [key, r[column]])) }));

export { initLoginLinesSchema, ownedLogins, everOwnedLogins, setOwnedLogins, projectsNoLongerApart, endedOwnedLogins, forgetOwnedLogin, putLoginImport, dropLoginImport, loginImports };
