"use client";
// Credentials → "Logins" of a workspace or a project: which logins of the vault count here, and where they come from. The same source as "Allowed in" at
// a login (its `scopes`), read the other way round (lib/vault/place.ts); nothing is stored for this page.
//
// The list needs no open vault, a switch does: the first one asks for the passkey. What comes from the workspace or from everywhere has no switch here,
// the row leads to the login. One switched off here stays in its place with its switch off until the page is left: a wrong click is undone where it was
// made. In the Mac app the vault never opens on this page, so switches, adding and rows open the app's own window (lib/shell-bridge.ts).
import { Fragment, useContext, useRef, useState, type RefObject } from "react";
import { EmptyRow, EmptySentence, COLUMN, FACTS, Fact, Hint, LIST_ROW, Loading, PagesHeader, SELECTED, SYM, Search, Section, Tile, Toggle, field, ghost, ghostSm, primary } from "@/components/CbKit";
import { EntrySheet } from "@/components/vault/EntrySheet";
import { ImportedSites } from "@/components/vault/ImportedSites";
import { ListUnread } from "@/components/vault/ListUnread";
import { PlaceCost } from "@/components/vault/PlaceCost";
import { usePlaces } from "@/components/vault/places";
import { Again, InView, Say, Sheet, useWork } from "@/components/vault/parts";
import { SetUpSheet } from "@/components/vault/SetUp";
import { SiteName } from "@/components/vault/SiteName";
import { Missed, supportText, useEnrol, useMissed, useSupport } from "@/components/vault/WaysIn";
import { useGateway } from "@/lib/gateway-user";
import { useT } from "@/lib/i18n";
import { RoomContext, type Room } from "@/lib/modal-room";
import { openSettings } from "@/lib/settings-jump";
import { hasShellVault, openShellVault, type ShellVaultAt } from "@/lib/shell-bridge";
import { codeOf } from "@/lib/vault/fault";
import { loginsAt, restAt, scopeOf, switched, type Cost, type Place, type PlaceRow, type PlaceSection } from "@/lib/vault/place";
import type { Entry } from "@/lib/vault/requests";
import { siteFrom, siteKey, siteText } from "@/lib/vault/sites";
import { useVaultPage } from "@/lib/vault/use-vault";
import { vault, type There } from "@/lib/vault/vault";

type T = ReturnType<typeof useT>;
/** From this many on there is a field to look for one. */
const MANY = 8;
const byName = (a: Entry, b: Entry) => siteKey(a.sites[0] ?? "").localeCompare(siteKey(b.sites[0] ?? ""), undefined, { numeric: true }) || a.username.localeCompare(b.username);
const fits = (e: Entry, search: string): boolean => {
  const wanted = search.trim().toLowerCase(), site = siteFrom(search);
  return !wanted || e.username.toLowerCase().includes(wanted) || e.sites.some((s) => siteText(s).includes(wanted) || (site !== null && siteText(s).includes(siteText(site))));
};

/** `name`: of the project or the workspace, as the page around it knows it. */
export function PlaceLogins({ place, name }: { place: Place; name: string }) {
  const t = useT();
  const { state, failure } = useVaultPage();
  const username = useGateway()?.user.username ?? "";
  const places = usePlaces();
  const [sheet, setSheet] = useState<"setup" | "add" | "new" | { entry: string } | null>(null);
  const [search, setSearch] = useState("");
  const inApp = hasShellVault(typeof window === "undefined" ? null : window);
  const close = () => setSheet(null);
  const inWindow = (page: "setup" | "logins", at: ShellVaultAt = {}) => void openShellVault(window, page, at).then(vault.load);
  // As on the page of the settings: a sheet stays with what it had when its login is gone, and asks what to do.
  const id = typeof sheet === "object" && sheet ? sheet.entry : null, last = useRef<Entry | undefined>(undefined);
  last.current = (state?.is === "there" ? state.entries.find((e) => e.id === id) : undefined) ?? (last.current?.id === id ? last.current : undefined);
  const open = (entry: string) => (inApp ? inWindow("logins", { entryId: entry }) : setSheet({ entry }));
  const here = () => inWindow("logins", { place: scopeOf(place) });

  const unread = !!failure && <ListUnread failure={failure} />;
  if (codeOf(failure) === "OTHER_ACCOUNT") return <div className={COLUMN}>{unread}</div>;
  const there = state?.is === "there" ? state : null, rest = there ? restAt(there.entries, place) : [];
  const add = () => (inApp ? here() : setSheet(rest.length ? "add" : "new"));
  const usable = !!there && there.judgement !== "other" && there.judgement !== "oldKey";
  return (
    <div className={`${COLUMN} flex min-h-0 flex-col pb-8`} data-place-logins={place.kind}>
      <PagesHeader title={t("Logins")} under={t("Agents sign in to websites with your logins and never see the passwords.")}>
        {there && there.entries.length > MANY && <Search value={search} onChange={setSearch} placeholder={t("Search by website or user name")} className="w-[150px] sm:w-[260px]" />}
        {there && <button type="button" className={`${primary} disabled:opacity-40`} disabled={!usable} onClick={add} data-place-add>{t("Add…")}</button>}
      </PagesHeader>
      {unread}
      {!state && !failure && <Loading />}
      {state?.is === "old" && <EmptySentence title={t("This server is too old for this. It needs cbase 0.16 or newer.")} />}
      {state?.is === "none" && (state.gone ? <LookFirst title={t("There was a vault here")} /> : (
        <EmptySentence title={t("No vault yet")}>
          <span className="block">{t("Passwords are encrypted on your devices. The server sees websites and user names only.")}</span>
          <button type="button" className={`${primary} mt-3`} onClick={() => (inApp ? inWindow("setup") : setSheet("setup"))} data-vault-setup>{t("Set up…")}</button>
        </EmptySentence>
      ))}
      {there && there.judgement !== "ok" && <LookFirst title={there.judgement === "older" ? t("The server went back to an older state") : there.judgement === "other" ? t("The vault was set up again") : t("The vault stays closed here")} />}
      {there && <Sections there={there} place={place} search={search} usable={usable} onOpen={open} onWindow={inApp ? here : null} />}
      <ImportedSites key={`${place.kind}:${place.id}`} scope={scopeOf(place)} />

      {sheet === "setup" && state && state.is !== "old" && <SetUpSheet username={username} needsNewPassword={state.needsNewPassword} onClose={close} />}
      {sheet === "add" && there && <AddSheet there={there} rest={rest} place={place} name={name} onNew={() => setSheet("new")} onClose={close} />}
      {sheet === "new" && <EntrySheet entry={null} places={places} scopes={[scopeOf(place)]} opens onClose={close} />}
      {last.current && <EntrySheet key={last.current.id} entry={last.current} places={places} opens onClose={close} />}
    </div>
  );
}

/** Something about the vault as a whole waits for a word of the person. It is said and answered in one place, the page of the settings. */
function LookFirst({ title }: { title: string }) {
  const t = useT();
  return (
    <div className="pb-6">
      <Hint tone="warn"><span className="flex flex-wrap items-center justify-between gap-2">{title}<button type="button" className={ghostSm} onClick={() => openSettings("logins")} data-place-look>{t("Look at it…")}</button></span></Hint>
    </div>
  );
}

/** One switch, or one login allowed here: opens the vault first where it is closed, or leads to a passkey and goes on from there. */
function useAllow(place: Place) {
  const work = useWork(), enrol = useEnrol(), passkey = useMissed(), support = useSupport();
  /** null = done. "ENROL": there is no passkey for this address yet; "LAST_PLACE"; "FAILED": `work` says why. */
  const allow = async (id: string, on: boolean): Promise<string | null> => {
    vault.wake();
    if (!vault.snapshot().open && !vault.passkeysHere().length) return "ENROL";
    let refused: string | null = null;
    const ok = await work.run(async () => {
      if (!vault.snapshot().open) await passkey.open();
      try { await vault.allowAt(id, scopeOf(place), on); } catch (e) { refused = codeOf(e); if (refused !== "LAST_PLACE") throw e; }
    });
    return refused ?? (ok ? null : "FAILED");
  };
  return { work, enrol, passkey, allow, can: support !== "no-page" && (support !== "no" || vault.passkeysHere().length > 0), support };
}

function Sections({ there, place, search, usable, onOpen, onWindow }: { there: There; place: Place; search: string; usable: boolean; onOpen: (id: string) => void; /** In the Mac app: a switch opens the window. */ onWindow: (() => void) | null }) {
  const t = useT();
  /** Switched off while this page stands: they keep their row. */
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [only, setOnly] = useState<string | null>(null); // allowed nowhere else
  const looking = useRef(false);
  const { work, enrol, passkey, allow, can, support } = useAllow(place);
  const entries = [...there.entries].sort(byName), sections = loginsAt(entries, place), entry = new Map(entries.map((e) => [e.id, e]));
  /** Whether nothing more is to do for a login the screen shows as allowed nowhere else. The screen can be older than what another device did since: the list is read
   *  again first, which needs no open vault, and where it cannot be read it says so itself. */
  const onlyHere = async (id: string): Promise<boolean> => {
    if (looking.current) return true;
    looking.current = true;
    try { await vault.load(); } finally { looking.current = false; }
    const now = vault.entry(id);
    if (vault.snapshot().failure || !now) return true;
    const left = switched(now.scopes, scopeOf(place), false);
    if (!left.length) setOnly(id);
    return !left.length || left === now.scopes;
  };
  const flip = async (id: string, on: boolean, last: boolean) => {
    if (onWindow) return onWindow();
    if (!on && last && await onlyHere(id)) return;
    const why = await allow(id, on);
    if (why === "ENROL") return enrol.start(null, () => void flip(id, on, last));
    if (why === "LAST_PLACE") return setOnly(id);
    if (why === null && !on) setOff((all) => new Set([...all, id]));
  };
  if (!entries.length) return <EmptySentence title={t("No logins yet")}>{t("Add one here, and the agents of this place can ask for it.")}</EmptySentence>;
  const kept = (s: PlaceSection): { id: string; row: PlaceRow | null }[] => {
    const rows = new Map(s.rows.map((r) => [r.id, r]));
    return entries.filter((e) => rows.has(e.id) || (s.switches && off.has(e.id))).map((e) => ({ id: e.id, row: rows.get(e.id) ?? null }));
  };
  const chosen = only === null ? undefined : entry.get(only);
  const inherited = sections.find((s) => !s.switches && s.rows.length > 0); // the first of them says it for all
  return (
    <div className="flex flex-col gap-8">
      {sections.map((s) => {
        const all = kept(s), rows = all.filter((r) => fits(entry.get(r.id)!, search));
        return (
          <Section key={s.kind} {...HEADS[s.kind]} title={heading(s, t)} under={s === inherited ? t("You change these at the login itself.") : undefined} data={{ "data-place-section": s.kind }}>
            <div className="flex flex-col gap-0.5">
              {rows.length === 0 && <EmptyRow>{all.length ? t("Nothing found.") : t("None yet.")}</EmptyRow>}
              {rows.map(({ id, row }) => (
                <Row key={id} entry={entry.get(id)!} row={row} onOpen={() => onOpen(id)}>
                  {s.switches && <Toggle on={row !== null} disabled={work.running || !usable || (!onWindow && !can)} title={row ? t("Allowed here") : t("Not allowed here")} onClick={() => void flip(id, row === null, !!row?.last)} />}
                </Row>
              ))}
              {s.switches && !onWindow && !can && support !== null && rows.length > 0 && <Say>{supportText(support, t)}</Say>}
              {s.switches && work.error && <InView><Hint tone="danger">{work.error}</Hint></InView>}
              {s.switches && passkey.missed && <Missed disabled={work.running} onEnrol={() => enrol.start(null)} />}
            </div>
          </Section>
        );
      })}
      <Again work={work} />
      {enrol.sheet}
      {chosen && (
        <Sheet title={t("Allowed nowhere else")} onClose={() => setOnly(null)} submit={{ label: t("Open login"), busy: "", run: () => { setOnly(null); onOpen(chosen.id); } }}>
          <Say>{t("This login is allowed nowhere else. Open it to choose another place, or delete it.")}</Say>
        </Sheet>
      )}
    </div>
  );
}

const GLOBE = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3c2.6 2.5 3.8 5.5 3.8 9s-1.2 6.5-3.8 9c-2.6-2.5-3.8-5.5-3.8-9S9.4 5.5 12 3z" /></svg>;
const HEADS = { project: { symbol: SYM.project(14), tile: "bg-accent/12 text-accent" }, workspace: { symbol: SYM.workspace(14), tile: "bg-edge text-dim" }, all: { symbol: GLOBE, tile: "bg-edge text-dim" } };
const heading = (s: PlaceSection, t: T): string => (s.kind === "all" ? t("Everywhere") : s.kind === "project" ? t("This project") : s.switches ? t("This workspace") : t("From the workspace"));

/** Why a login does not count here: one that is allowed closer by answers for its website. */
function notUsed(row: PlaceRow, entry: Entry, t: T): string | null {
  if (!row.displaced.length) return null;
  const project = row.by === "project";
  if (row.displaced.length === entry.sites.length) return project ? t("Not used here: the project has its own login.") : t("Not used here: the workspace has its own login.");
  const sites = row.displaced.map(siteText).join(", ");
  return project ? t("Not used here for {sites}: the project has its own login.", { sites }) : t("Not used here for {sites}: the workspace has its own login.", { sites });
}

/** An address that breaks after its dots first, not in the middle of a name. */
const Dotted = ({ text }: { text: string }) => <>{text.split(/(?<=\.)/).map((part, i) => <Fragment key={i}>{part}<wbr /></Fragment>)}</>;

/** `row` null: switched off here a moment ago. */
function Row({ entry: e, row, onOpen, children }: { entry: Entry; row: PlaceRow | null; onOpen: () => void; children: React.ReactNode }) {
  const t = useT();
  const displaced = row && notUsed(row, e, t), used = !!row && row.displaced.length < e.sites.length;
  return (
    <div className={`${LIST_ROW} items-center hover:bg-hover`} data-place-login={e.id}>
      <span className="hidden sm:block"><Tile color={used ? "text-ok" : "text-dim"}>{SYM.key(16)}</Tile></span>
      <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen} data-place-open>
        <span className={`block text-[13px] font-medium [overflow-wrap:anywhere] ${used ? "" : "text-dim"}`}>{e.sites.map((s, i) => <Fragment key={s}>{i > 0 && ", "}<Dotted text={siteText(s)} /></Fragment>)}</span>
        <span className={`mt-0.5 ${FACTS}`}>
          <Fact><span className="min-w-0 [overflow-wrap:anywhere]">{e.username || t("Without a user name")}</span></Fact>
          {row?.standing && <Fact>{t("Without asking")}</Fact>}
          {row?.refused && <Fact className="text-warn">{row.refused === "code" ? t("Code refused") : t("Password refused")}</Fact>}
        </span>
        {displaced && <span className="mt-0.5 block text-[12px] leading-relaxed text-dim" data-place-displaced>{displaced}</span>}
      </button>
      {children}
    </div>
  );
}

/** The sheet around what is drawn in it, for what opens from its buttons. */
function Around({ at }: { at: RefObject<Room | null> }) { at.current = useContext(RoomContext); return null; }

/** "Allow a login here": the logins of the vault that do not count here yet. Nothing is chosen beforehand. */
function AddSheet({ there, rest, place, name, onNew, onClose }: { there: There; rest: ({ id: string } & Cost)[]; place: Place; name: string; onNew: () => void; onClose: () => void }) {
  const t = useT();
  const { work, enrol, passkey, allow, can, support } = useAllow(place);
  const [chosen, setChosen] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const around = useRef<Room | null>(null);
  const more = new Map(rest.map((r) => [r.id, r])), entries = there.entries.filter((e) => more.has(e.id)).sort(byName), rows = entries.filter((e) => fits(e, search));
  const cost = chosen === null ? undefined : more.get(chosen), standing = !!cost && !!entries.find((e) => e.id === chosen)?.standing;
  const go = async () => {
    if (chosen === null) return;
    const why = await allow(chosen, true);
    if (why === "ENROL") enrol.start(around.current, () => void go()); else if (why === null) onClose();
  };
  return (
    <Sheet title={t("Allow a login here")} work={work} onClose={onClose} width={500} ready={can && more.has(chosen ?? "")} submit={{ label: t("Allow"), busy: t("Saving…"), run: () => void go() }}
           hint={place.kind === "project" ? (standing ? t("Agents of {project} may then use it without asking you.", { project: name }) : t("Agents of {project} may then ask for it.", { project: name }))
             : standing ? t("Agents of {workspace} and all its projects may then use it without asking you.", { workspace: name }) : t("Agents of {workspace} and all its projects may then ask for it.", { workspace: name })}
           left={<button type="button" className={ghost} disabled={work.running} onClick={onNew} data-place-new>{t("New login…")}</button>}>
      <Around at={around} />
      {entries.length > MANY && <input type="search" className={`${field} w-full`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Search by website or user name")} aria-label={t("Search by website or user name")} autoComplete="off" spellCheck={false} />}
      <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto" role="radiogroup" aria-label={t("Allow a login here")}>
        {rows.length === 0 && <EmptyRow>{entries.length ? t("Nothing found.") : t("Every login already counts here.")}</EmptyRow>}
        {rows.map((e) => (
          <button key={e.id} type="button" role="radio" aria-checked={chosen === e.id} onClick={() => setChosen(e.id)} className={`${LIST_ROW} items-center ${chosen === e.id ? SELECTED : "hover:bg-hover"}`} data-place-choose={e.id}>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px]">{e.sites.map((s) => <span key={s} className="block"><SiteName site={s} /></span>)}</span>
              <span className={FACTS}>
                <Fact><span className="min-w-0 [overflow-wrap:anywhere]">{e.username || t("Without a user name")}</span></Fact>
                {e.standing && <Fact>{t("Without asking")}</Fact>}
              </span>
            </span>
          </button>
        ))}
      </div>
      {cost && <PlaceCost kind={place.kind} name={name} cost={cost} />}
      {!can && support !== null && <Say>{supportText(support, t)}</Say>}
      {passkey.missed && <Missed disabled={work.running} onEnrol={() => enrol.start(around.current)} />}
      {enrol.sheet}
    </Sheet>
  );
}
