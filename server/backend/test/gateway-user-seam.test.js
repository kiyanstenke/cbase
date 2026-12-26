// Seam gateway <-> backend: in every answer to the gateway the backend names the user its container belongs to (CBASE_USER_ID, set by
// server/gateway/containers.js and the deploy), under the header the gateway reads (server/gateway/proxy.js USER_HEADER). If the two drift
// apart nothing breaks visibly: the gateway takes a missing name for an older image, and the second safeguard against another user's
// container on a port that was handed out anew is gone.
//
// Sabotages, each seen red: the header line in server.js dropped, or under another name ⇒ red; the check of the id's form dropped ⇒ red.
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { namesAnother } from "../../../server/gateway/proxy.js";
import { withServer } from "./server-harness.mjs";

const headersOf = (base, path) => new Promise((resolve, reject) => {
  const req = http.get(`${base}${path}`, { agent: false }, (res) => { resolve({ status: res.statusCode, headers: res.headers }); req.destroy(); });
  req.on("error", reject);
});

test("the backend names its user where the gateway looks: event stream, notices, login gate, schedule — and nobody without a container", async () => {
  const before = process.env.CBASE_USER_ID;
  try {
    await withServer(async ({ base }) => {
      for (const path of ["/api/events", "/api/services/events?since=0", "/api/login-gate", "/api/login-gate/request-000000000001/outcomes", "/api/schedules/next", "/api/health"]) {
        process.env.CBASE_USER_ID = "user-a";
        const { status, headers } = await headersOf(base, path);
        assert.ok(status === 200 || status === 404, `${path}: ${status}`);
        assert.deepEqual([namesAnother(headers, "user-a"), namesAnother(headers, "user-b")], [false, true], path);
        // Without a gateway, and with an id no header can carry: no name, and an answer all the same.
        for (const none of [undefined, "", "a\nb"]) {
          if (none === undefined) delete process.env.CBASE_USER_ID; else process.env.CBASE_USER_ID = none;
          const without = await headersOf(base, path);
          assert.deepEqual([without.status, namesAnother(without.headers, "user-b")], [status, false], `${path} ${JSON.stringify(none)}`);
        }
      }
    });
  } finally { if (before === undefined) delete process.env.CBASE_USER_ID; else process.env.CBASE_USER_ID = before; }
});
