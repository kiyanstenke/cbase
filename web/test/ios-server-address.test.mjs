// The iOS app follows its server to https (mobile/CbaseMobile/Models/SessionStore.swift): a gateway behind TLS redirects `GET /gw/info` from
// http to https and refuses the sign-in over http. `ServerAddress.secured` is EXECUTED with `xcrun swift` and held against the desktop
// client's rule (client/shell-rules.js securedServerUrl) — the same answer for every case; by path: `connect` asks with the address
// the answer came from, before the address is stored and the client is kept.
//
// Counter-tests: without the host comparison the "another host" case is red; without the scheme comparison "http stays http" is red;
// `connect` without the `ServerAddress.secured` call turns the path binding red.
//
// macOS only (latch.json `onlyMacOS`). Run:  node --test web/test/ios-server-address.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { securedServerUrl } from "../../client/shell-rules.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SOURCE = fs.readFileSync(path.join(repo, "mobile", "CbaseMobile", "Models", "SessionStore.swift"), "utf8");
const MARK = "// MARK: - Server address";

// [what, stored address, address of the answer, expected]
const CASES = [
  ["http to https", "http://cbase.local", "https://cbase.local/gw/info", "https://cbase.local"],
  ["the port goes", "http://cbase.local:8080", "https://cbase.local/gw/info", "https://cbase.local"],
  ["the port comes", "http://192.0.2.7", "https://192.0.2.7:8443/gw/info", "https://192.0.2.7:8443"],
  ["the case of the name", "http://CBASE.local", "https://cbase.local/gw/info", "https://cbase.local"],
  ["another host", "http://cbase.local", "https://login.example.com/gw/info", null],
  ["http stays http", "http://cbase.local", "http://cbase.local/gw/info", null],
  ["https stays", "https://cbase.example.com", "https://cbase.example.com/gw/info", null],
  ["never back to http", "https://cbase.example.com", "http://cbase.example.com/gw/info", null],
];

test("ServerAddress.secured (executed): http to https on the same host only, as in the desktop client", () => {
  const at = SOURCE.indexOf(MARK);
  assert.ok(at > 0, `SessionStore.swift lost its "${MARK}" divider`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-server-address-"));
  const file = path.join(tmp, "address.swift");
  fs.writeFileSync(file, `import Foundation
${SOURCE.slice(at)}
let results: [String] = [
    ${CASES.map(([, a, b]) => `ServerAddress.secured(URL(string: ${JSON.stringify(a)})!, answeredAt: URL(string: ${JSON.stringify(b)}))?.absoluteString ?? ""`).join(",\n    ")},
    ServerAddress.secured(URL(string: "http://cbase.local")!, answeredAt: nil)?.absoluteString ?? "",
]
print(String(decoding: try! JSONSerialization.data(withJSONObject: results), as: UTF8.self))
`);
  let output;
  try {
    output = execFileSync("xcrun", ["swift", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    assert.fail(`ServerAddress could not be executed (xcrun swift): ${e.stderr || e.message}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const results = JSON.parse(output.trim().split("\n").at(-1));
  assert.equal(results.pop(), "", "an answer without an address");
  for (const [i, [what, stored, answered, expected]] of CASES.entries()) {
    assert.equal(results[i].toLowerCase(), expected ?? "", what);
    assert.equal(securedServerUrl(stored, answered), expected, `${what} (desktop client)`);
  }
});

test("connect takes the secured address over before it stores the address and keeps the client", () => {
  const body = SOURCE.slice(SOURCE.indexOf("func connect() async"), SOURCE.indexOf("func refreshGatewayInfo()"));
  const order = ['getWithAddress("/gw/info")', "ServerAddress.secured(url, answeredAt: answeredAt)", "nextClient = APIClient(baseURL: secured)", "defaults.set(serverAddress", "client = nextClient"].map((s) => body.indexOf(s));
  assert.ok(order.every((n, i) => n > (order[i - 1] ?? 0)), `order in connect: ${order}`);
});
