// The bench of the connected machines at the gateway: the real gateway (gateway-harness.mjs) with an admin and two users, and a container that notes
// what it is told about the machines and names its user, as the backend does. Not a .test.js.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { prepareSetup } from "./gateway-harness.mjs";
import { asker } from "./machine-device.mjs";

export const PASSWORD = "placeholder-secret-1";

/** `run({ gw, as, other, admin, known, packages })`: `as` = ada, `other` = bob, `admin` = root, each an asker with a cookie. */
export async function withGateway(run, env = {}) {
  const beside = fs.mkdtempSync(path.join(os.tmpdir(), "gw-packages-"));
  const packages = path.join(beside, "machine-packages");
  const gw = await prepareSetup({ env: { GW_MACHINE_PACKAGES: packages, ...env } });
  const user = (username, role) => gw.users.createUser({ username, password: PASSWORD, role });
  const root = user("root", "admin"), ada = user("ada", "user"), bob = user("bob", "user");
  const as = (u) => asker(gw, `cbase_gw=${gw.users.createSession(u.id)}`);
  const lists = [];
  const waiting = new Set();
  gw.echo.answer = (req, res) => {
    res.setHeader("x-cbase-user", ada.id);
    if (req.method !== "PUT" || req.url !== "/api/machines/known") return false;
    let text = "";
    req.on("data", (d) => { text += d; }).on("end", () => {
      lists.push(JSON.parse(text).machines);
      for (const look of [...waiting]) look();
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
    return true;
  };
  const until = (is) => new Promise((resolve) => {
    const look = () => { if (!is()) return; waiting.delete(look); resolve(); };
    waiting.add(look);
    look();
  });
  const known = {
    last: () => lists.at(-1), count: () => lists.length,
    until: (is) => until(() => lists.length > 0 && is(lists.at(-1))),
    after: (n) => until(() => lists.length > n),
  };
  try {
    gw.ada = ada;
    await gw.start();
    await run({ gw, as: as(ada), other: as(bob), admin: as(root), known, packages });
  } finally { await gw.end(); fs.rmSync(beside, { recursive: true, force: true }); }
}
