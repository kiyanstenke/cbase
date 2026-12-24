// The answer of ONE route chosen by the test, for what the fixture otherwise always answers at once and well:
//   POST /fixture/answer { method?, path, hold: true, status?, json?, times? }  the request waits until it is let go, then the real route answers (or this one)
//   POST /fixture/answer { method?, path, status?, json, times? }       this answer instead of the route's, `times` times (default: until reset)
//   POST /fixture/answer { method?, path, cookie: "session=1" }         the route's own answer sets this cookie
//   POST /fixture/answer { release: true }                              lets everything held go and stops holding
//   GET  /fixture/answer                                                { seen: { "METHOD /path": count }, held, cookies: { "METHOD /path": the last one sent } }:
//                                                                       the path as it came over the wire
// `reset-run` (before every test) takes everything back. First in ROUTERS after the showcase, so it stands before every route.
import { json, body, NEXT } from "./state.mjs";

let rules = [];
let waiting = [];
let seen = {};
let cookies = {};

function release() {
  rules = rules.filter((r) => !r.hold);
  for (const go of waiting.splice(0)) go();
}

export function resetAnswers() {
  release();
  rules = [];
  seen = {};
  cookies = {};
}

export async function routesAnswers(ctx) {
  const { req, res, path, method } = ctx;
    if (path === "/fixture/answer" && method === "GET") return json(res, 200, { seen, held: waiting.length, cookies });
    if (path === "/fixture/answer" && method === "POST") {
      const b = (await body(req)) || {};
      if (b.release === true) { release(); return json(res, 200, { ok: true }); }
      if (typeof b.path !== "string" || (b.hold !== true && b.json === undefined && b.cookie === undefined)) return json(res, 400, { error: "path and hold, json or cookie" });
      rules.unshift({ method: b.method || "GET", path: b.path, hold: b.hold === true, status: Number(b.status) || 200, json: b.json, cookie: b.cookie, times: Number(b.times) || Infinity });
      return json(res, 200, { ok: true });
    }
    if (path.startsWith("/fixture/")) return NEXT;
    seen[`${method} ${path}`] = (seen[`${method} ${path}`] || 0) + 1;
    cookies[`${method} ${path}`] = req.headers.cookie || "";
    const rule = rules.find((r) => r.method === method && r.path === path);
    if (!rule) return NEXT;
    if (rule.cookie) { res.setHeader("Set-Cookie", `${rule.cookie}; Path=/; HttpOnly`); return NEXT; }
    if (--rule.times <= 0) rules = rules.filter((r) => r !== rule);
    if (rule.hold) await new Promise((go) => waiting.push(go));
    if (rule.json === undefined) return NEXT;
    return json(res, rule.status, rule.json);
}
