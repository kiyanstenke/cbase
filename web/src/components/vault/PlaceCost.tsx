"use client";
// What it costs that a login is allowed at a place: where its agents have to sign in once more (lib/vault/place.ts `costOf`). Said before it is allowed there.
import { Hint } from "@/components/CbKit";
import { Say } from "@/components/vault/parts";
import { placesName, type Places } from "@/components/vault/places";
import { Sited } from "@/components/vault/SiteName";
import { useT } from "@/lib/i18n";
import { costOf, type Cost, type Placed } from "@/lib/vault/place";
import type { Scope } from "@/lib/vault/requests";

/** `name`: of the project or the workspace. `named`: more websites than that are counted, not named (ImportSheet.tsx; what is new there costs a workspace nothing). */
function Lines({ kind, name, cost, named = Infinity }: { kind: Scope["kind"]; name: string; cost: Cost; named?: number }) {
  const t = useT(), project = kind === "project", many = (x: string[]) => project && x.length > named;
  return (
    <>
      {many(cost.again) && <span className="block">{t("Agents of {project} have to sign in to {n} websites again.", { project: name, n: cost.again.length })}</span>}
      {many(cost.maybe) && <span className="block">{t("Agents of {project} may have to sign in to {n} websites again.", { project: name, n: cost.maybe.length })}</span>}
      {cost.again.length > 0 && !many(cost.again) && <span className="block"><Sited sites={cost.again} say={(...sites) => (project ? t("Agents of {project} have to sign in to {site} again.", { project: name, site: sites.join(", ") })
        : t("Agents of {workspace} have to sign in to {site} once.", { workspace: name, site: sites.join(", ") }))} /></span>}
      {cost.maybe.length > 0 && !many(cost.maybe) && <span className="block"><Sited sites={cost.maybe} say={(...sites) => (project ? t("Agents of {project} may have to sign in to {site} again.", { project: name, site: sites.join(", ") })
        : t("Agents of {workspace} may have to sign in to {site} once.", { workspace: name, site: sites.join(", ") }))} /></span>}
    </>
  );
}
const some = (c: Cost): boolean => c.again.length + c.maybe.length > 0;

/** What a project with a login of its own does with every other sign-in (server/backend/electron/server/logins/README.md, "The rule"). */
function OwnRule() {
  const t = useT();
  return <Say><span data-place-rule>{t("A project with a sign-in of its own keeps every new one to itself, and a website may ask for it again, in the workspace or in the project.")}</span></Say>;
}

/** One login, one place where it is not allowed yet. */
export const PlaceCost = ({ kind, name, cost }: { kind: Scope["kind"]; name: string; cost: Cost }) => (
  <>
    {some(cost) && <Hint tone="warn"><span data-place-again><Lines kind={kind} name={name} cost={cost} /></span></Hint>}
    {kind === "project" && <OwnRule />}
  </>
);

/** A login in its form, or all those of an import, and every place chosen. Places with the same cost share a sentence. */
export function PlaceCosts({ entries, login, chosen, places, named }: { entries: Placed[]; /** `scopes`: where it is allowed so far. */ login: Pick<Placed, "sites" | "scopes" | "domains">; chosen: Scope[]; places: Places; named?: number }) {
  const t = useT(), same = new Map<string, { kind: Scope["kind"]; names: string[]; cost: Cost }>();
  for (const s of login.sites.length ? chosen : []) {
    const cost = s.kind === "all" ? null : costOf(entries, login, s);
    if (!cost || !some(cost)) continue;
    const key = JSON.stringify([s.kind, cost]), line = same.get(key) ?? { kind: s.kind, names: [], cost };
    line.names.push(placesName(s, places.value) ?? t("this place"));
    same.set(key, line);
  }
  const alone = login.sites.length > 0 && chosen.some((s) => s.kind === "project" && !login.scopes.some((had) => had.kind === s.kind && had.id === s.id));
  return (
    <>
      {same.size > 0 && <Hint tone="warn"><span data-place-again>{[...same].map(([key, x]) => <Lines key={key} kind={x.kind} name={[...new Set(x.names)].join(", ")} cost={x.cost} named={named} />)}</span></Hint>}
      {alone && <OwnRule />}
    </>
  );
}
