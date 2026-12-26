// A real Chromium for the tests of the sign-in (vault/): it finds the hosts of the test site under their real names and over https, and
// nothing else — every other name does not exist for it, so no test can reach a real website.
//
// How: `CBASE_CHROMIUM` names a script that puts two switches in front of the real program. One maps the test hosts to the server on this
// machine (default ports, so `https://login.example.com` is an origin as in the world), one accepts exactly one throwaway key as if a
// known authority had signed it: the connection then counts as one without a certificate error. The certificate is written here byte by
// byte, because neither Node nor every image has a program for it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveChromium } from "../electron/server/browser-launch.js";

const asn1 = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const utc = (date) => asn1(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));

/** A certificate signed by itself, made for this run: `{ key, cert, spki }` (PEM, PEM, the hash Chromium's switch takes). */
export function throwawayCertificate(name = "Test") {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const keyInfo = publicKey.export({ type: "spki", format: "der" });
  const algorithm = asn1(0x30, asn1(0x06, [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])); // ecdsa-with-SHA256
  const who = asn1(0x30, asn1(0x31, asn1(0x30, asn1(0x06, [0x55, 0x04, 0x03]), asn1(0x0c, Buffer.from(name)))));
  const day = 86_400_000;
  const body = asn1(0x30, asn1(0xa0, asn1(0x02, [2])), asn1(0x02, [1, ...crypto.randomBytes(8)]), algorithm, who,
    asn1(0x30, utc(new Date(Date.now() - day)), utc(new Date(Date.now() + 30 * day))), who, keyInfo);
  const whole = asn1(0x30, body, algorithm, asn1(0x03, [0], crypto.sign("sha256", body, privateKey)));
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }),
    cert: `-----BEGIN CERTIFICATE-----\n${whole.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END CERTIFICATE-----\n`,
    spki: crypto.createHash("sha256").update(keyInfo).digest("base64"),
  };
}

/**
 * Point `CBASE_CHROMIUM` at the script. `hosts`: the patterns that lead to `port` (the test server with TLS); `spki`: of its certificate; `rules`: more places of names, before these;
 * `switches`: more of them. → whether there is a Chromium at all.
 */
export function useSignInBrowser({ folder, hosts, port, spki, rules: first = [], switches = [] }) {
  const real = resolveChromium();
  if (!real) return false;
  const rules = [...first, ...hosts.map((h) => `MAP ${h} 127.0.0.1:${port}`), "MAP * ~NOTFOUND", "EXCLUDE 127.0.0.1", "EXCLUDE localhost", "EXCLUDE *.localhost"].join(", ");
  const file = path.join(folder, "chromium");
  const quoted = [`--host-resolver-rules=${rules}`, `--ignore-certificate-errors-spki-list=${spki}`, ...switches].map((s) => `'${s}'`).join(" ");
  // Without its error output: on a Mac Chrome starts an updater that keeps it for minutes, and no test process ends before that.
  // CBASE_TEST_WINDOW=1: with a visible window, off to the side (only the tab in front takes keys there, and the others paint less).
  const shown = process.env.CBASE_TEST_WINDOW === "1" ? 'for a; do shift; case "$a" in --headless*|--window-position*) ;; *) set -- "$@" "$a";; esac; done\nset -- --window-position=3000,1500 "$@"\n' : "";
  fs.writeFileSync(file, `#!/bin/sh\n${shown}exec '${real}' ${quoted} "$@" 2>/dev/null\n`, { mode: 0o755 });
  process.env.CBASE_CHROMIUM = file;
  return true;
}
