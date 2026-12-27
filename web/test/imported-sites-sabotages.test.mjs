// The sabotages of the imported websites (imported-sites.test.mjs says the promises): each is built in, in memory, and has to be noticed by what a person sees.
import test from "node:test";
import { inApp, noList, noVault, older, olderApp, removes, slow, unread } from "./fixtures/imported-sites-works.mjs";
import { noticed } from "./fixtures/vault-ui.mjs";

const FILE = "components/vault/ImportedSites.tsx", PAGE = "components/vault/PlaceLogins.tsx", API = "lib/api/logins.ts";
const SECTION = "<ImportedSites key={`${place.kind}:${place.id}`} scope={scopeOf(place)} />";
for (const [what, file, edit, work] of [
  ["(1) the list only beside a vault", PAGE, [SECTION, `{there && ${SECTION}}`], noVault],
  ["(2) a failure as an empty list", API, ["    throw e;\n", "    return { imports: [], over: 0 };\n"], unread],
  ["(2) an answer without a list as an empty one", API, ['if (!list) throw new Error("The answer has no list");\n  return list;', "return list ?? { imports: [], over: 0 };"], noList],
  ["(2) an older server as a failure", API, ['if (httpStatus === 404 && typeof code !== "string") return null;', ""], older],
  ["(3) no question", FILE, ["onRemove={() => { setWaits(null); setAsks(x.site); }}", "onRemove={() => void removeImportedSite({ kind, id }, x.site).then(load)}"], removes],
  ["(3) no advice", FILE, ['<Say>{t("To be safe, also sign out on {site} itself.", { site })}</Say>', ""], removes],
  ["(3) the app hears nothing", FILE, ["importsChanged(window); ", ""], removes],
  ["(4) any app", FILE, ['shellVaultHas(typeof window === "undefined" ? null : window, "import")', '!!(typeof window !== "undefined" && (window as unknown as { cbaseShell?: unknown }).cbaseShell)'], olderApp],
  ["(4) “Refresh” without the website", FILE, ["...(site ? { site } : {})", ""], inApp],
  ["(5) one component for every place", PAGE, ["<ImportedSites key={`${place.kind}:${place.id}`} ", "<ImportedSites "], slow],
]) test(`sabotage: ${what}`, () => noticed(work({ replace: { [file]: [edit] } }), what));
