"use client";
// Below the logins of a workspace or a project: the websites whose sign-in somebody took over from a browser of their own (lib/api/logins.ts). No vault is needed for it. Taking them over and doing it
// once more is the Mac app's, in its own window (lib/shell-bridge.ts); taking one out goes from anywhere.
import { useCallback, useEffect, useState } from "react";
import { EmptyRow, FACTS, Fact, Hint, LIST_ROW, SYM, Section, ghostSm, quietDangerSm } from "@/components/CbKit";
import { Again, Say, Sheet, day, useWork } from "@/components/vault/parts";
import { loadImportedSites, removeImportedSite, type ImportedSite, type ImportedSites as List, type LoginScope } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { importsChanged, openShellVault, shellVaultHas } from "@/lib/shell-bridge";

/** How the browsers are called; one this page does not know keeps the name it was given. */
const BROWSERS: Record<string, string> = { chrome: "Chrome", edge: "Edge", brave: "Brave" };

/** Drawn with a `key` of its place: what one had never stands under another. */
export function ImportedSites({ scope }: { scope: LoginScope }) {
  const t = useT();
  const { kind, id } = scope;
  const [list, setList] = useState<List | null | undefined>(undefined); // undefined = not read yet, null = this server knows none
  const [asks, setAsks] = useState<string | null>(null);
  const [waits, setWaits] = useState<string | null>(null); // the website that was taken out while an agent works with it
  const reading = useWork();
  const { run } = reading;
  const load = useCallback(() => run(async () => { setList(await loadImportedSites({ kind, id })); }, { reads: true }), [run, kind, id]);
  useEffect(() => { void load(); }, [load]);
  const canImport = shellVaultHas(typeof window === "undefined" ? null : window, "import");
  const inWindow = (site?: string) => void openShellVault(window, "import", { place: { kind, id }, ...(site ? { site } : {}) }).then(load);
  if (list === null || (list === undefined && !reading.error)) return null;
  return (
    <Section symbol={SYM.link(14)} tile="bg-edge text-dim" title={t("Imported websites")} data={{ "data-imported-sites": kind }} className="pt-8"
             under={kind === "project" ? t("Sign-ins taken over from a browser of yours. What was imported for the workspace counts here as well.") : t("Sign-ins taken over from a browser of yours. They count in all projects of this workspace.")}
             right={canImport && <button type="button" className={ghostSm} onClick={() => inWindow()} data-import-open>{t("Import…")}</button>}>
      {reading.error && <Hint tone="danger"><span className="flex flex-wrap items-center justify-between gap-2">{t("The imported websites could not be read.")} {reading.error}<button type="button" className={ghostSm} disabled={reading.running} onClick={() => void load()} data-imports-again>{t("Try again")}</button></span></Hint>}
      {list && <div className="flex flex-col gap-0.5">
        {list.imports.length === 0 && <EmptyRow>{canImport ? t("None yet.") : t("None yet. The Mac app can take sign-ins over from Chrome, Edge or Brave.")}</EmptyRow>}
        {list.imports.map((x) => <Row key={x.site} imported={x} onAgain={canImport ? () => inWindow(x.site) : null} onRemove={() => { setWaits(null); setAsks(x.site); }} />)}
      </div>}
      {waits && <Say>{t("Where an agent is working in a browser right now, {site} goes as soon as it is done.", { site: waits })}</Say>}
      {!!list?.over && <Hint tone="warn">{t("More is kept for this place than a browser holds. What was used least recently stays out of it.")}</Hint>}
      <Again work={reading} />
      {asks !== null && <Remove site={asks} scope={{ kind, id }} onClose={() => setAsks(null)} onDone={(left) => { setWaits(left ? asks : null); setAsks(null); importsChanged(window); void load(); }} />}
    </Section>
  );
}

function Row({ imported: { site, browser, profileLabel, device, at }, onAgain, onRemove }: { imported: ImportedSite; onAgain: (() => void) | null; onRemove: () => void }) {
  const t = useT();
  const from = [browser && (BROWSERS[browser] ?? browser), profileLabel].filter(Boolean).join(", ");
  return (
    <div className={`${LIST_ROW} flex-wrap items-center hover:bg-hover`} data-imported-site={site}>
      <span className="min-w-0 flex-1 basis-40">
        <span className="block text-[13px] font-medium [overflow-wrap:anywhere]">{site}</span>
        <span className={`mt-0.5 ${FACTS}`}>{from && <Fact><span className="min-w-0 [overflow-wrap:anywhere]">{from}</span></Fact>}{device && <Fact><span className="min-w-0 [overflow-wrap:anywhere]">{device}</span></Fact>}{at !== null && <Fact>{day(at)}</Fact>}</span>
      </span>
      {onAgain && <button type="button" className={ghostSm} onClick={onAgain} data-import-again>{t("Refresh")}</button>}
      <button type="button" className={quietDangerSm} onClick={onRemove} data-import-remove>{t("Remove")}</button>
    </div>
  );
}

function Remove({ site, scope, onClose, onDone }: { site: string; scope: LoginScope; onClose: () => void; onDone: (waits: number) => void }) {
  const t = useT();
  const work = useWork();
  const go = () => void work.run(async () => onDone((await removeImportedSite(scope, site)).waits));
  return (
    <Sheet title={t("Remove {site}?", { site })} work={work} onClose={onClose} danger submit={{ label: t("Remove"), busy: t("Removing…"), run: go }}>
      <Say>{t("The agents here are then signed out there, and so is the browser of the Mac app that took it over.")}</Say>
      <Say>{t("To be safe, also sign out on {site} itself.", { site })}</Say>
    </Sheet>
  );
}
