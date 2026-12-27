// The routes of the imported sign-ins. A person's alone: the fence lets no project container here (projectbox/fence-table.js "logins"), and there is no tool for an agent.
//   POST   /api/logins/import                    { scope: { kind, id } } → { importId, publicKey, until }: a key for 15 minutes
//   POST   /api/logins/import/:importId          { n, site, sealed } → { site, cookies: { set, refused }, storage: { kept, refused }, live, waits, over }: one website (import.js)
//   DELETE /api/logins/import/:importId          → { ok }: the key is forgotten
//   GET    /api/logins/imports?scope=<kind>&id=  → { imports: [{ site, browser, profile, profileLabel, device, cookies, storage, at }], over }
//   DELETE /api/logins/imports                   { scope, site } → { ok, live, waits }
// `sealed` holds { source: { browser, profile, profileLabel, device }, cookies: [as Storage.setCookies takes them], storage: [{ origin, items: [[key, value]] }] }. `live`: in how many open browsers it has
// happened already, `waits`: in how many it will as soon as no agent works in them. `over`: so many cookies are kept for this place that a browser does not hold this many of them; more than 0, and some websites may not be
// signed in there.
// Refused with `code`: 400 BODY, 403 EXCLUDED (never imported), 404 SCOPE, 409 HOST (nobody knows under which address this server is reached), 410 OVER (the key), 413 TOO_LARGE, 503 STOCK.
import { NEXT, readBodyOrEmpty, send } from "../runtime/http.js";
import { HOST_HEADER, ownHosts } from "./incoming.js";
import { forgetImport, importsOf, openImport, overIn, removeImport, takePart } from "./import.js";

const WAY = /^\/api\/logins\/(import|imports)(?:\/([0-9a-f-]{36}))?$/;
const REFUSED = Object.freeze({
  BODY: [400, "This is not an import of a website."], EXCLUDED: [403, "Sign-ins of this website are never imported."], SCOPE: [404, "This project or workspace is not there."],
  HOST: [409, "This server does not know its own address, so it cannot leave out its own sign-in."], OVER: [410, "This import is over. Begin a new one."], TOO_LARGE: [413, "This website brings more than can be imported."],
  STOCK: [503, "The kept sign-ins cannot be opened on this server."],
});

const scopeFrom = (s) => { if (!["workspace", "project"].includes(s?.kind) || typeof s.id !== "string" || !s.id) throw Object.assign(new Error("BODY"), { code: "BODY" }); return { kind: s.kind, id: s.id }; };
function hostsFor(req) {
  const own = ownHosts({ header: req.headers[HOST_HEADER], host: req.headers.host, gateway: process.env.CBASE_CONTAINER === "1" });
  if (!own) throw Object.assign(new Error("HOST"), { code: "HOST" });
  return own;
}

async function answerTo({ req, url, m }, what, id) {
  const body = async () => { try { return await readBodyOrEmpty(req); } catch (e) { throw e?.status === 413 ? Object.assign(e, { code: "TOO_LARGE" }) : e; } };
  if (what === "import" && m === "POST") {
    const b = await body(), own = hostsFor(req);
    return id ? takePart(id, b ?? {}, own) : openImport(scopeFrom(b?.scope));
  }
  if (what === "import" && id && m === "DELETE") { forgetImport(id); return { ok: true }; }
  if (what === "imports" && !id && m === "GET") {
    const scope = scopeFrom({ kind: url.searchParams.get("scope"), id: url.searchParams.get("id") });
    return { imports: importsOf(scope), over: overIn(scope) };
  }
  if (what === "imports" && !id && m === "DELETE") {
    const b = await body(), scope = scopeFrom(b?.scope);
    if (typeof b.site !== "string" || !b.site) throw Object.assign(new Error("BODY"), { code: "BODY" });
    return { ok: true, ...await removeImport(scope, b.site) };
  }
  return null;
}

export async function importRoutes(ctx) {
  const way = WAY.exec(ctx.p);
  if (way) return answered(ctx, way);
  return NEXT;
}

async function answered(ctx, way) {
  try {
    const answer = await answerTo(ctx, way[1], way[2]);
    return answer ? send(ctx.res, 200, answer) : send(ctx.res, 405, { error: "method not allowed" });
  } catch (e) {
    const known = REFUSED[e?.code];
    if (known) return send(ctx.res, known[0], { error: known[1], code: e.code });
    if (e?.status) throw e; // the body is no JSON
    // What failed may quote what it was given: only its kind is said.
    console.error("[logins] an import:", e?.code || "failed");
    return send(ctx.res, 500, { error: "The import failed." });
  }
}
