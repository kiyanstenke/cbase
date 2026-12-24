// The answer of ONE route chosen by the test, for what the fixture otherwise always answers at once and well:
//   POST /fixture/answer { method?, path, hold: true }                  the request waits until it is let go, then the real route answers
//   POST /fixture/answer { method?, path, status?, json, times? }       this answer instead of the route's, `times` times (default: until reset)
//   POST /fixture/answer { release: true }                              lets everything held go and stops holding
//   GET  /fixture/answer                                                { seen: { "METHOD /path": count }, held }: the path as it came over the wire
// `reset-run` (before every test) takes everything back. First in ROUTERS after the showcase, so it stands before every route.
import { json, body, NEXT } from "./state.mjs";

let rules = [];
let waiting = [];
let seen = {};

function release() {
  rules = rules.filter((r) => !r.hold);
  for (const go of waiting.splice(0)) go();
}

export function resetAnswers() {
  release();
  rules = [];
  seen = {};
}

export async function routesAnswers(ctx) {
  const { req, res, path, method } = ctx;
    if (path === "/fixture/answer" && method === "GET") return json(res, 200, { seen, held: waiting.length });
    if (path === "/fixture/answer" && method === "POST") {
      const b = (await body(req)) || {};
      if (b.release === true) { release(); return json(res, 200, { ok: true }); }
      if (typeof b.path !== "string" || (b.hold !== true && b.json === undefined)) return json(res, 400, { error: "path and hold or json" });
      rules.unshift({ method: b.method || "GET", path: b.path, hold: b.hold === true, status: Number(b.status) || 200, json: b.json, times: Number(b.times) || Infinity });
      return json(res, 200, { ok: true });
    }
    if (path.startsWith("/fixture/")) return NEXT;
    seen[`${method} ${path}`] = (seen[`${method} ${path}`] || 0) + 1;
    const rule = rules.find((r) => r.method === method && r.path === path);
    if (!rule) return NEXT;
    if (rule.hold) { await new Promise((go) => waiting.push(go)); return NEXT; }
    if (--rule.times <= 0) rules = rules.filter((r) => r !== rule);
    return json(res, rule.status, rule.json);
}
