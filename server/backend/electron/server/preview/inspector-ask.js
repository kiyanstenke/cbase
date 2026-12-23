// Is a port the control port of a browser or debugger? Asked at the port itself, not at who started it: a `node --inspect`, a
// `next dev --inspect`, a browser with a debugging port in a terminal, a service or an agent's shell looks the same from outside.
//
// WHAT THEY SHARE: Node, Chromium, Bun and Deno answer `GET /json/version` with a JSON object that names its `Protocol-Version` —
// from a thread of its own, so also while the program stands at a breakpoint. Control itself is a WebSocket whose path carries a
// random id; the id is found under `/json…`. So the rewrite proxy asks before these two and nothing else:
//   · a request that could mean `/json…` (`namesDiscovery`)
//   · EVERY upgrade: the form of the path does not tell (Node `/<uuid>`, Chromium `/devtools/page/<id>`, Bun `/<any word>`).
// That is enough only because one admitted request stays ONE request at the service: a body goes out framed, and after an upgrade the
// service did not accept nothing more of the visitor follows (rewrite-proxy.js).
//
// NO MEMORY: the answer holds for the request it was asked for. A port changes its owner, and Node opens its inspector on a signal.
//
// Only node:* — a leaf. Caller: rewrite-proxy.js (`admit`).
import http from "node:http";

const MAX_ANSWER = 64 * 1024;

/**
 * true: the port answers like a browser's or debugger's control port · false: it does not (another answer, none that is HTTP, nobody
 * listens) · null: unknown (no whole answer within `ms`, or the question could not be asked).
 */
export function isControlPort({ host, port, ms }) {
  return new Promise((ok) => {
    const req = http.get({ host, port, path: "/json/version", headers: { Host: `localhost:${port}`, Connection: "close" }, setHost: false, agent: false });
    const done = (answer) => { clearTimeout(limit); ok(answer); req.destroy(); };
    const limit = setTimeout(() => done(null), ms);
    req.on("error", (e) => done(/^(ECONNREFUSED|ECONNRESET|EPIPE|HPE_.*)$/.test(e.code) ? false : null));
    req.on("upgrade", () => done(false));
    req.on("response", (res) => {
      let text = "";
      res.setEncoding("latin1");
      res.on("data", (d) => { text += d; if (text.length > MAX_ANSWER) done(false); });
      res.on("error", () => done(false));
      res.on("end", () => {
        let v = null;
        try { v = JSON.parse(text); } catch { /* not JSON */ }
        done(typeof v?.["Protocol-Version"] === "string" || typeof v?.webSocketDebuggerUrl === "string");
      });
    });
  });
}

/**
 * Could a server read this request target as `/json…`? Measured: Node ignores the case, Chromium takes everything that starts with
 * `/json`, with a query, a fragment or a trailing part. Wider than both on purpose — any segment, decoded — so that a server that
 * resolves `..`, an escape or an absolute target is covered too; asking once too often costs an app one small request.
 */
export function namesDiscovery(target) {
  let p = String(target).split(/[?#]/)[0];
  for (let i = 0; i < 2; i += 1) p = p.replace(/%([0-9a-f]{2})/gi, (_m, x) => String.fromCharCode(parseInt(x, 16)));
  return /(?:^|[/\\])json/i.test(p);
}
