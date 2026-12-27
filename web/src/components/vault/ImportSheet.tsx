"use client";
// Logins from another password manager's file. It is read in this page and never uploaded; what goes to the server is encrypted before. The
// preview shows no password, nothing is selected in advance, and nothing that is already there is overwritten. Whatever of the file does not
// get into the vault is named, before anybody is told to delete the file.
import { useMemo, useRef, useState } from "react";
import { Hint, ghostSm, select } from "@/components/CbKit";
import { AllowedIn, EVERYWHERE, type Places } from "@/components/vault/places";
import { PlaceCosts } from "@/components/vault/PlaceCost";
import { Labelled, Say, Sheet, useWork } from "@/components/vault/parts";
import { SiteName } from "@/components/vault/SiteName";
import { OpenButton, useEnrol } from "@/components/vault/WaysIn";
import { useT } from "@/lib/i18n";
import { newId } from "@/lib/vault/bytes";
import { LIMITS } from "@/lib/vault/contract";
import { BrokenTable, FIELDS, columnsOf, compared, doubtful, hasHeader, isList, loginsFrom, parseCsv, sampleOf, fileText, type Columns, type Compared, type Field, type Found, type Skip } from "@/lib/vault/csv";
import type { Scope } from "@/lib/vault/requests";
import { endedText } from "@/lib/vault/texts";
import { siteText } from "@/lib/vault/sites";
import { useVault } from "@/lib/vault/use-vault";
import { vault } from "@/lib/vault/vault";

const MAX_BYTES = 20 * 1024 * 1024;
type T = ReturnType<typeof useT>;
type Row = Compared & { id: string };
const fieldText = (f: Field, t: T) => ({ url: t("Website"), username: t("Username"), password: t("Password"), note: t("Notes"), totp: t("One-time code") })[f];
const both = (x: ("code" | "note")[], code: string, note: string, all: string) => (x.length > 1 ? all : x[0] === "code" ? code : note);
const differText = (x: ("code" | "note")[], t: T) => both(x, t("already there, with another one-time code"), t("already there, with another note"), t("already there, with another one-time code and note"));
const stateText = (l: Compared, t: T) => ({
  new: "", same: t("already there"), other: t("there with another password"), twice: t("twice in the file"),
  lacks: t("already there, without {what}", { what: [...l.missing.map(siteText), ...(l.adds.includes("code") ? [t("its one-time code")] : []), ...(l.adds.includes("note") ? [t("its note")] : [])].join(", ") }),
  differs: differText(l.differs, t),
})[l.state];
const skipText = (s: Skip, t: T) => ({
  "no-website": t("no website"), app: t("belongs to a phone app"), kind: t("not a login"), empty: t("neither password nor code"), username: t("user name cannot be stored"),
  password: t("password cannot be stored"), note: t("note too long"),
})[s];
/** What of a row that is taken does not get into the vault. */
const leftText = (l: Found, t: T): string[] => [
  ...(l.left.sites.length ? [t("left out: {addresses}", { addresses: l.left.sites.join(", ") })] : []), ...(l.left.code ? [t("code not readable, left out")] : []), ...l.left.columns.map((c) => (typeof c === "number" ? t("column {n} left out", { n: c }) : t("column “{name}” left out", { name: c }))),
];
const nameOf = (l: Found, t: T) => `${l.sites.map(siteText).join(", ")} · ${l.username || t("Without a user name")}`;
type Line = { row: number; text: string };
const lineText = (x: Line, t: T) => `${t("Line {n}", { n: x.row })}: ${x.text}`;
/** What only the file has once the chosen rows are in. Words alone: the values of the file are dropped by then. */
const onlyInFile = (all: { l: Row; chosen: boolean }[], skipped: { row: number; name: string; why: Skip }[], t: T): Line[] => [
  ...all.flatMap(({ l, chosen }) => {
    const done = l.state === "same" || l.state === "twice";
    const what = [...(!chosen && !done ? [t("not chosen")] : []), ...(chosen && l.state === "lacks" && l.differs.length ? [differText(l.differs, t)] : []), ...leftText(l, t)];
    return what.length ? [{ row: l.row, text: `${nameOf(l, t)}: ${what.join(", ")}` }] : [];
  }),
  ...skipped.map((s) => ({ row: s.row, text: `${s.name ? `${s.name}: ` : ""}${skipText(s.why, t)}` })),
];

/** The sheet for a passkey stands beside the steps, not in one of them: they change while it is on, the moment the vault opens. */
export function ImportSheet(props: { places: Places; onClose: () => void }) {
  const enrol = useEnrol();
  return <><ImportSteps {...props} onEnrol={enrol.start} />{enrol.sheet}</>;
}

function ImportSteps({ places, onClose, onEnrol }: { places: Places; onClose: () => void; onEnrol: ReturnType<typeof useEnrol>["start"] }) {
  const t = useT();
  const work = useWork();
  const { open, state } = useVault();
  /** `header`: null = the file names no columns, its first line is a login. `sure`: the letters are the right ones for certain (csv.ts, fileText). */
  const [table, setTable] = useState<{ header: string[] | null; rows: string[][]; sure: boolean } | null>(null);
  const [columns, setColumns] = useState<Columns | null>(null);
  const [doubt, setDoubt] = useState<string[] | null>(null);
  const [found, setFound] = useState<{ logins: Row[]; skipped: { row: number; name: string; why: Skip }[] } | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [scopes, setScopes] = useState<Scope[]>(EVERYWHERE);
  /** Under way: how many are in, of how many, what stays behind, and whose standing permission ended. The rows still to come are in `rest`. */
  const [under, setUnder] = useState<{ done: number; of: number; left: Line[]; over: Line[] } | null>(null);
  const rest = useRef<Row[]>([]);

  const compare = async (by: Columns, tab: NonNullable<typeof table>) => {
    const r = loginsFrom(tab.rows, by, tab.header);
    setDoubt(null);
    setFound({ ...r, logins: compared(r.logins, await vault.held()).map((l) => ({ ...l, id: newId() })) });
  };
  const go = async (by: Columns, tab: NonNullable<typeof table>) => { if (tab.sure) await compare(by, tab); else setDoubt(doubtful(tab.rows, by)); };
  const read = (file: File | undefined) => {
    if (!file) return;
    void work.run(async () => {
      if (file.size > MAX_BYTES) throw new Error(t("This file is too large for a list of logins."));
      const read = fileText(new Uint8Array(await file.arrayBuffer()));
      if (!read) throw new Error(t("This is not a text file. Export the logins as CSV."));
      let all: string[][];
      try { all = parseCsv(read.text); } catch (e) {
        if (!(e instanceof BrokenTable)) throw e;
        throw new Error(t("The quotation marks in this file do not fit together, from line {n} on: logins behind it would be lost. Nothing was imported. Export the file again.", { n: e.line }));
      }
      const header = all.length && hasHeader(all[0]) ? all[0] : null, rows = header ? all.slice(1) : all;
      if (!rows.length) throw new Error(t("There is nothing in this file."));
      const c = columnsOf(header ?? []), tab = { header, rows, sure: read.sure };
      setTable(tab);
      setColumns(c.columns);
      if (c.complete) await go(c.columns, tab);
    }, { reads: true });
  };
  const room = LIMITS.entries - (state?.is === "there" ? state.entries.length : 0);
  const rows = useMemo(() => found?.logins.map((l, i) => ({ l, i })) ?? [], [found]);
  const fresh = rows.filter(({ l }) => l.state === "new" || l.state === "lacks");
  const news = rows.filter(({ l, i }) => chosen.has(i) && l.state !== "lacks"), adding = news.length;
  /** Goes on where it stopped: a row that is in is no longer in `rest`. */
  const carryOn = () => work.run(async () => {
    const step = (n: number) => { rest.current = rest.current.slice(n); setUnder((u) => u && { ...u, done: u.of - rest.current.length }); };
    while (rest.current[0]?.state === "lacks") {
      const l = rest.current[0], { into, adds, secret } = l;
      // Deleted elsewhere since the file was compared: then it is a new one.
      if (!vault.entry(into!)) { rest.current = [...rest.current.slice(1), { ...rest.current[0], state: "new" }]; continue; }
      const { left, ended } = await vault.complete(into!, { password: secret.password, ...(adds.includes("site") ? { sites: l.missing } : {}), ...(adds.includes("code") ? { totp: secret.totp } : {}), ...(adds.includes("note") ? { note: secret.note } : {}) });
      // Something else stands there since the file was compared, or there is no room for one more website.
      const here = left.filter((x) => x === "code" || x === "note"), what = [...(left.includes("password") ? [t("there with another password")] : []), ...(left.includes("site") ? [t("left out: {addresses}", { addresses: l.missing.join(", ") })] : []), ...(here.length ? [differText(here, t)] : [])];
      const line = (text: string): Line => ({ row: l.row, text: `${nameOf(l, t)}: ${text}` });
      setUnder((u) => u && { ...u, left: what.length ? [...u.left, line(what.join(", "))] : u.left, over: ended ? [...u.over, line(endedText(ended, t))] : u.over });
      step(1);
    }
    let seen = 0;
    const r = await vault.importRows(rest.current, scopes, (n) => { step(n - seen); seen = n; });
    if (r.stopped) throw r.stopped;
  });
  const start = () => {
    if (!found) return;
    const picked = rows.filter(({ i }) => chosen.has(i)).map(({ l }) => l);
    rest.current = [...picked.filter((l) => l.state === "lacks"), ...picked.filter((l) => l.state !== "lacks")];
    setUnder({ done: 0, of: picked.length, left: onlyInFile(rows.map(({ l, i }) => ({ l, chosen: chosen.has(i) })), found.skipped, t), over: [] });
    // The passwords of the file that are not needed any more go now, the others row by row.
    setTable(null); setFound(null); setChosen(new Set());
    void carryOn();
  };

  const inVault = under && (under.done === 1 ? (under.of === 1 ? t("1 login is in the vault now.") : t("1 of {of} logins is in the vault now.", { of: under.of })) : t("{n} of {of} logins are in the vault now.", { n: under.done, of: under.of }));
  if (under && under.done === under.of && !work.running) {
    return (
      <Sheet title={t("Import done")} onClose={onClose} closeLabel={t("Done")}>
        <Say>{inVault}</Say>
        {under.left.length > 0 && (
          <div className="text-[12.5px] text-fg" data-vault-left>
            {t("Only the file has:")}
            <div className="mt-1 max-h-48 space-y-1 overflow-y-auto rounded-xl bg-bg px-3 py-2 text-[12px] text-dim [overflow-wrap:anywhere]">{[...under.left].sort((a, b) => a.row - b.row).map((x, i) => <div key={i}>{lineText(x, t)}</div>)}</div>
          </div>
        )}
        {under.over.length > 0 && <div className="max-h-32 space-y-1 overflow-y-auto text-[12px] text-dim [overflow-wrap:anywhere]" data-vault-over>{under.over.map((x) => <div key={x.row}>{x.text}</div>)}</div>}
        <Hint tone="warn">{under.left.length > 0 ? t("The file still holds all passwords in readable form. Once you have what you need of the list above, delete it, and empty the trash.") : t("The file still holds all passwords in readable form. Delete it, and empty the trash.")}</Hint>
      </Sheet>
    );
  }
  if (under) {
    return (
      <Sheet title={work.running ? t("Import logins") : t("Import stopped")} work={work} onClose={onClose} ready={open} submit={{ label: t("Go on"), busy: t("{n} imported…", { n: under.done }), run: () => void carryOn() }} closeLabel={t("Stop here")}>
        <Say>{inVault}{!work.running && ` ${t("Keep the file until the rest is in, too.")}`}</Say>
        {!open && !work.running && <div className="flex flex-wrap items-center justify-between gap-3"><Say>{t("The vault is closed. Open it to go on.")}</Say><OpenButton small onEnrol={onEnrol} /></div>}
      </Sheet>
    );
  }
  if (!open) return <Sheet title={t("Import logins")} onClose={onClose}><div className="flex flex-wrap items-center justify-between gap-3"><Say>{t("The vault is closed. Open it to go on.")}</Say><OpenButton small onEnrol={onEnrol} /></div></Sheet>;
  if (!table || !columns) {
    return (
      <Sheet title={t("Import logins")} work={work} onClose={onClose} hint={t("Export a CSV file from Chrome, Edge, Firefox, Safari, Passwords, 1Password or Bitwarden and choose it here. It is read in this page and not uploaded.")}>
        <input type="file" accept=".csv,text/csv" onChange={(e) => read(e.target.files?.[0])} disabled={work.running} aria-label={t("CSV file")} className="block w-full text-[12.5px] text-dim file:mr-3 file:rounded-full file:border file:border-edge file:bg-transparent file:px-3 file:py-1.5 file:text-[12px] file:font-medium file:text-fg" data-vault-file />
      </Sheet>
    );
  }
  if (doubt) {
    return (
      <Sheet title={t("Are these letters right?")} work={work} onClose={onClose} hint={t("The file does not say how its letters are written. If they are wrong here, they would be wrong in the passwords as well: then export it again as UTF-8.")}
             submit={{ label: t("They are right"), busy: t("Reading…"), run: () => void work.run(() => compare(columns, table), { reads: true }) }}>
        {doubt.length > 0 ? <div className="space-y-1 rounded-xl bg-bg px-3.5 py-2.5 text-[13px] [overflow-wrap:anywhere]" data-vault-doubt>{doubt.map((w) => <div key={w}>{w}</div>)}</div>
          : <Hint tone="warn">{t("Only passwords have such letters, and they are not shown here. Compare one of them after the import.")}</Hint>}
      </Sheet>
    );
  }
  if (!found) {
    const wide = Math.max(...table.rows.slice(0, 50).map((r) => r.length), table.header?.length ?? 0);
    const label = (i: number) => { const sample = table.header ? "" : sampleOf(table.rows, i); return table.header?.[i] || `${t("Column {n}", { n: i + 1 })}${sample && ` (${sample})`}`; };
    const choose = (f: Field, at: number | null) => setColumns({ ...columns, [f]: at, ...(f === "url" ? { list: at !== null && isList(table.header?.[at] ?? "") } : {}) });
    return (
      <Sheet title={t("Import logins")} work={work} onClose={onClose} hint={t("Which column holds what?")} ready={columns.url !== null && (columns.password !== null || columns.totp !== null)}
             submit={{ label: t("Continue"), busy: t("Reading…"), run: () => void work.run(() => go(columns, table), { reads: true }) }}>
        {!table.header && <Say>{t("The first line of this file names no columns. It counts as a login.")}</Say>}
        {FIELDS.map((f) => (
          <Labelled key={f} label={fieldText(f, t)}>
            <select className={`${select} w-full`} value={columns[f] ?? ""} onChange={(e) => choose(f, e.target.value === "" ? null : Number(e.target.value))} data-vault-column={f}>
              <option value="">{t("not in the file")}</option>
              {Array.from({ length: wide }, (_, i) => <option key={i} value={i}>{label(i)}</option>)}
            </select>
          </Labelled>
        ))}
      </Sheet>
    );
  }
  const toggle = (i: number) => { const next = new Set(chosen); if (!next.delete(i)) next.add(i); setChosen(next); };
  const all = fresh.length > 0 && fresh.every(({ i }) => chosen.has(i));
  return (
    <Sheet title={t("Import logins")} work={work} onClose={onClose} width={600} ready={chosen.size > 0 && adding <= room && scopes.length > 0}
           submit={{ label: chosen.size ? t("Import {n}", { n: chosen.size }) : t("Import"), busy: t("Reading…"), run: start }}
           left={fresh.length > 0 && <button type="button" className={ghostSm} onClick={() => setChosen(all ? new Set() : new Set([...chosen, ...fresh.map(({ i }) => i)]))} data-vault-all>{all ? t("Select none") : t("Select everything new")}</button>}>
      {rows.length === 0 && <Say>{t("No login in this file can be imported.")}</Say>}
      {rows.length > 0 && (
        <div className="max-h-[38vh] divide-y divide-edge/60 overflow-y-auto rounded-xl bg-bg" data-vault-preview>
          {rows.map(({ l, i }) => (
            <label key={i} className={`flex min-h-[38px] items-center gap-3 px-3 py-1.5 text-[12.5px] ${l.state === "same" || l.state === "twice" ? "text-dim" : ""}`}>
              <input type="checkbox" checked={chosen.has(i)} onChange={() => toggle(i)} />
              <span className="min-w-0 flex-1">
                {l.sites.map((s) => <span key={s} className="block"><SiteName site={s} /></span>)}
                <span className="block text-[11.5px] text-dim [overflow-wrap:anywhere]">{[l.username || t("Without a user name"), ...leftText(l, t)].join(" · ")}</span>
              </span>
              <span className="max-w-[40%] shrink-0 text-right text-[11.5px] text-dim">{stateText(l, t)}</span>
            </label>
          ))}
        </div>
      )}
      {found.skipped.length > 0 && (
        <details className="text-[12px] text-dim">
          <summary className="cursor-pointer">{found.skipped.length === 1 ? t("1 line is left out") : t("{n} lines are left out", { n: found.skipped.length })}</summary>
          <div className="mt-1 max-h-40 space-y-0.5 overflow-y-auto [overflow-wrap:anywhere]">{found.skipped.map((s) => <div key={s.row}>{t("Line {n}", { n: s.row })}: {skipText(s.why, t)}{s.name && ` (${s.name})`}</div>)}</div>
        </details>
      )}
      {adding > room && <Hint tone="warn">{t("The vault has room for {n} more.", { n: Math.max(0, room) })}</Hint>}
      <AllowedIn value={scopes} onChange={setScopes} places={places} />
      {/* For everything chosen together. A login that is there already keeps its places. */}
      {state?.is === "there" && <PlaceCosts entries={state.entries} login={{ sites: [...new Set(news.flatMap(({ l }) => l.sites))], domains: [], scopes: [] }} chosen={scopes} places={places} named={10} />}
    </Sheet>
  );
}
