// The codes of a refusal the gateway sends in front of the vault's routes, read from its source (server/gateway/index.js): setting up a server, an
// address that is not its own, http. They are not on the sheet (vault-contract.js CODES), and every client needs a sentence for them.
import fs from "node:fs";
import { CODES } from "../../../server/gateway/vault-contract.js";
import { ACCOUNT_DELETE_CODES } from "../../../server/gateway/administration-contract.js";

const source = fs.readFileSync(new URL("../../../server/gateway/index.js", import.meta.url), "utf8");
export const FRONT_CODES = [...new Set([...source.matchAll(/\bcode: "([A-Z_]+)"/g)].map((m) => m[1]))].filter((c) => !Object.hasOwn(CODES, c) && !ACCOUNT_DELETE_CODES.includes(c));
for (const c of ["SETUP_TOKEN", "ORIGIN", "HTTPS"]) if (!FRONT_CODES.includes(c)) throw new Error(`${c} is not found in index.js any more: adjust the reading or drop its sentences`);
