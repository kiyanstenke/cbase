"use client";
// One login: seen (values only while the vault is open), and the form to add or change it. A value that is shown lives in this component's
// state and goes with it, and at the latest when the vault closes.
import { useCallback, useEffect, useRef, useState } from "react";
import { Hint, Toggle, field, ghost, ghostSm, quietDanger, quietDangerSm } from "@/components/CbKit";
import { AllowedIn, EVERYWHERE, placesText, sameScopes, type Places } from "@/components/vault/places";
import { PlaceCosts } from "@/components/vault/PlaceCost";
import { FormerPasswords } from "@/components/vault/SetAside";
import { Labelled, Say, Sheet, useWork, when } from "@/components/vault/parts";
import { SecretArea, SecretField } from "@/components/vault/SecretField";
import { SiteName } from "@/components/vault/SiteName";
import { OpenButton, useEnrol } from "@/components/vault/WaysIn";
import { useT } from "@/lib/i18n";
import { cleanNote } from "@/lib/vault/csv";
import { newId } from "@/lib/vault/bytes";
import { LIMITS } from "@/lib/vault/contract";
import { chosenWay, type Secret } from "@/lib/vault/crypto";
import { codeOf } from "@/lib/vault/fault";
import type { Entry, Scope } from "@/lib/vault/requests";
import { endedText } from "@/lib/vault/texts";
import { siteFrom, siteText, standingSite } from "@/lib/vault/sites";
import { totpCode, totpFrom, totpLeft, type Totp } from "@/lib/vault/totp";
import { useVault } from "@/lib/vault/use-vault";
import { vault } from "@/lib/vault/vault";

/** A page that did not come over https has no clipboard: then there is no button for it. */
const hasClipboard = (): boolean => !!navigator.clipboard;
/** Copies and says that the clipboard keeps it. `what`: which value was copied, for the button. */
function useCopy() {
  const [copied, setCopied] = useState("");
  const copy = async (what: string, text: string) => { await navigator.clipboard.writeText(text); setCopied(what); };
  const clear = async () => { await navigator.clipboard.writeText(""); setCopied(""); };
  return { copied, copy, clear };
}

function Value({ label, children, actions, data }: { label: string; children: React.ReactNode; actions?: React.ReactNode; data?: string }) {
  return (
    <div className="flex min-h-[44px] items-center gap-3 px-3.5 py-2" data-vault-value={data}>
      <span className="min-w-0 flex-1">
        <span className="block text-[11.5px] text-dim">{label}</span>
        <span className="block whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere]">{children}</span>
      </span>
      {actions && <span className="flex shrink-0 gap-1.5">{actions}</span>}
    </div>
  );
}

/** The code right now and how long it is valid. */
function LiveCode({ totp }: { totp: Totp }) {
  const t = useT();
  const [now, setNow] = useState<{ code: string; left: number } | null>(null);
  useEffect(() => {
    let on = true;
    const tick = async () => { const at = Date.now(), code = await totpCode(totp, chosenWay(), at); if (on) setNow({ code, left: totpLeft(totp, at) }); };
    void tick();
    const clock = window.setInterval(() => void tick(), 1000);
    return () => { on = false; window.clearInterval(clock); };
  }, [totp]);
  if (!now) return <>…</>;
  return <><span className="font-mono tabular-nums" data-vault-code>{now.code.replace(/^(\d{3})(\d+)$/, "$1 $2")}</span> <span className="text-[11.5px] text-dim">{t("{n} s left", { n: now.left })}</span></>;
}

/** `scopes`: where a new login is allowed until the person says otherwise. `opens`: the page around it has no button of its own that opens the vault. */
export function EntrySheet({ entry, places, onClose, scopes, opens = false }: { entry: Entry | null; places: Places; onClose: () => void; scopes?: Scope[]; opens?: boolean }) {
  const { open } = useVault();
  /** The form is open; `stored`: the values of the vault it was filled with, null while the vault is closed. */
  const [editing, setEditing] = useState<{ stored: Secret | null } | null>(entry ? null : { stored: null });
  // What was read goes with the vault. What the person typed is theirs and stays (EntryForm, `mine`).
  useEffect(() => { if (!open) setEditing((e) => e && { stored: null }); }, [open]);
  if (editing) return <EntryForm entry={entry} stored={open ? editing.stored : null} onStored={(stored) => setEditing({ stored })} places={places} scopes={scopes} opens={opens} onClose={onClose} onUntouched={() => setEditing(null)} />;
  return entry ? <EntryView entry={entry} places={places} opens={opens} onClose={onClose} onEdit={(stored) => setEditing({ stored })} /> : null;
}

function EntryView({ entry, places, opens, onClose, onEdit }: { entry: Entry; places: Places; opens: boolean; onClose: () => void; onEdit: (s: Secret) => void }) {
  const t = useT();
  const work = useWork();
  const { open } = useVault();
  const { copied, copy, clear } = useCopy();
  const [shown, setShown] = useState<Secret | null>(null);
  const [deleting, setDeleting] = useState(false);
  const enrol = useEnrol();
  useEffect(() => { if (!open) setShown(null); }, [open]);
  useEffect(() => { setShown(null); }, [entry.rev]);
  const read = (use: (s: Secret) => unknown) => void work.run(async () => { await use(await vault.read(entry)); }, { reads: true });
  const copyButton = (what: string, get: (s: Secret) => string | Promise<string>) => hasClipboard() && (
    <button type="button" className={ghostSm} onClick={() => read(async (s) => copy(what, await get(s)))} data-vault-copy={what}>{copied === what ? t("Copied") : t("Copy")}</button>
  );
  if (deleting) {
    return (
      <Sheet title={t("Delete this login?")} work={work} onClose={() => setDeleting(false)} danger hint={`${siteText(entry.sites[0] ?? "")} · ${entry.username || t("Without a user name")}`}
             submit={{ label: t("Delete"), busy: t("Deleting…"), run: () => void work.run(async () => { try { await vault.remove(entry); } catch (e) { if (codeOf(e) !== "NOT_FOUND") { if (codeOf(e) === "REV") await vault.load(); throw e; } } }).then((ok) => { if (ok) onClose(); }) }} />
    );
  }
  return (
    <Sheet title={siteText(entry.sites[0] ?? "")} heading={<SiteName site={entry.sites[0] ?? ""} />} work={work} onClose={onClose} left={open && (
      <>
        <button type="button" className={ghost} onClick={() => read(onEdit)} data-vault-edit>{t("Edit")}</button>
        <button type="button" className={quietDanger} onClick={() => setDeleting(true)} data-vault-delete>{t("Delete…")}</button>
      </>
    )}>
      <div className="divide-y divide-edge/60 rounded-xl bg-bg">
        {entry.sites.length > 1 && <Value label={t("Websites")}>{entry.sites.map((x) => <span key={x} className="block"><SiteName site={x} /></span>)}</Value>}
        <Value label={t("Username")} data="username" actions={entry.username && hasClipboard() && <button type="button" className={ghostSm} onClick={() => void work.run(() => copy("username", entry.username))}>{copied === "username" ? t("Copied") : t("Copy")}</button>}>{entry.username || "–"}</Value>
        {entry.hasPassword && (
          <Value label={t("Password")} data="password" actions={open && (
            <>
              <button type="button" className={ghostSm} onClick={() => (shown ? setShown(null) : read(setShown))} data-vault-show>{shown ? t("Hide") : t("Show")}</button>
              {copyButton("password", (s) => s.password)}
            </>
          )}>{shown ? <span className="font-mono">{shown.password}</span> : "••••••••"}</Value>
        )}
        {entry.hasTotp && (
          <Value label={t("One-time code")} data="code" actions={open && (
            <>
              {!shown && <button type="button" className={ghostSm} onClick={() => read(setShown)}>{t("Show")}</button>}
              {copyButton("code", (s) => (s.totp ? totpCode(s.totp, chosenWay()) : ""))}
            </>
          )}>{shown?.totp ? <LiveCode totp={shown.totp} /> : "••• •••"}</Value>
        )}
        {entry.hasNote && <Value label={t("Notes")} data="note" actions={open && !shown && <button type="button" className={ghostSm} onClick={() => read(setShown)}>{t("Show")}</button>}>{shown ? shown.note : "••••••••"}</Value>}
        <Value label={t("Allowed in")}>{placesText(entry.scopes, places.value, t)}</Value>
        <Value label={t("Standing permission")}>{entry.standing ? (entry.standingTotp ? t("On, with the one-time code") : t("On")) : t("Off: agents ask you each time")}</Value>
      </div>
      <FormerPasswords entry={entry} />
      {copied && copied !== "username" && (
        <div className="flex items-center justify-between gap-3 text-[12px] text-dim" role="status">
          {t("It stays in the clipboard until something else is copied.")}
          <button type="button" className={`${ghostSm} shrink-0 whitespace-nowrap`} onClick={() => void work.run(clear)}>{t("Clear clipboard")}</button>
        </div>
      )}
      {entry.rejectedAt !== null && (
        <Hint tone="warn"><span data-vault-refused={entry.rejectedPurpose}>{entry.rejectedPurpose === "code" ? t("The website refused the one-time code on {date}. Agents ask you for the code until you use or change it yourself.", { date: when(entry.rejectedAt) })
          : t("The website refused this password on {date}. Agents ask first until you use or change it yourself.", { date: when(entry.rejectedAt) })}</span></Hint>
      )}
      {!open && <div className="flex flex-wrap items-center justify-between gap-2"><Say>{t("Open the vault to see or change the values.")}</Say>{opens && <OpenButton onEnrol={enrol.start} small />}</div>}
      {enrol.sheet}
    </Sheet>
  );
}

type Values = { sites: string[]; username: string; password: string; note: string; totp: Totp | null; scopes: Scope[]; standing: { totp: boolean } | null };
const NOTHING: Secret = { password: "", note: "", totp: null };
/** What stands in the vault. The standing permission as far as this browser knows it from the person: one the server alone claims is no reason
 *  to send it the password (memory.ts). */
const valuesOf = (e: Entry | null, secret: Secret | null, hand = e && vault.standingByHand(e)): Values => ({
  sites: e ? e.sites.map(siteText) : [""], username: e?.username ?? "", ...(secret ?? NOTHING), scopes: e?.scopes ?? EVERYWHERE, standing: hand,
});
/** The standing permission as the server has it, whoever switched it on. */
const kept = (e: Entry): Values["standing"] => (e.standing ? { totp: e.standingTotp } : null);
/** What was changed here (`x`, of `old`) and differently on another device (`now`): the person says which. Whether the permission was changed there
 *  is read from the server's word, which is more than this browser knows from the person. */
const bothChanged = (m: Partial<Values>, x: Values, old: Values, now: Values, b: Entry, other: Entry): (keyof Values)[] => ALL.filter((f) => f in m && !same(f, x, old)
  && (f === "standing" ? JSON.stringify(kept(b)) !== JSON.stringify(kept(other)) && JSON.stringify(x.standing) !== JSON.stringify(kept(other)) : !same(f, now, old) && !same(f, x, now)));
const originsOf = (sites: string[]) => sites.map((s) => s.trim()).filter(Boolean).map(siteFrom);
const same = (f: keyof Values, a: Values, b: Values): boolean => {
  if (f === "sites") return sameList(originsOf(a.sites).map(String), originsOf(b.sites).map(String));
  if (f === "scopes") return sameScopes(a.scopes, b.scopes);
  return JSON.stringify(a[f]) === JSON.stringify(b[f]);
};
const ALL: (keyof Values)[] = ["sites", "username", "password", "totp", "note", "scopes", "standing"];
const fieldText = (f: keyof Values, t: ReturnType<typeof useT>) => ({
  sites: t("Website"), username: t("Username"), password: t("Password"), totp: t("One-time code"), note: t("Notes"), scopes: t("Allowed in"), standing: t("Standing permission"),
})[f];
/** What of a standing permission is missing in `now` that `shown` had. */
const fallen = (shown: Values["standing"], now: Values["standing"]): "all" | "code" | null => (shown && !now ? "all" : shown?.totp && !now?.totp ? "code" : null);
const without = (mine: Partial<Values>, gone: (keyof Values)[]): Partial<Values> => Object.fromEntries(Object.entries(mine).filter(([k]) => !gone.includes(k as keyof Values)));

function EntryForm({ entry, stored, onStored, places, scopes, opens, onClose, onUntouched }: {
  entry: Entry | null; scopes?: Scope[]; opens: boolean;
  /** The values of the vault under what is typed; null while it is closed. They live with the caller, which drops them with the vault. */
  stored: Secret | null; onStored: (s: Secret) => void; places: Places; onClose: () => void;
  /** The vault closed and nothing was changed here. */
  onUntouched: () => void;
}) {
  const t = useT();
  const work = useWork();
  const { open, state } = useVault();
  /** Same id over every try: a lost answer does not make a second login. */
  const id = useRef(entry?.id ?? newId());
  const [base, setEntry] = useState(entry);
  /** The permission of `base` as this browser knew it from the person when the form was put on it: a newer list may have ended that knowledge. */
  const [hand, setHand] = useState(() => entry && vault.standingByHand(entry));
  const setBase = (e: Entry | null) => { setEntry(e); setHand(e && vault.standingByHand(e)); };
  /** What the person changed, and nothing else: the rest is always the vault's. */
  const [mine, setMine] = useState<Partial<Values>>(entry || !scopes ? {} : { scopes });
  const [pasted, setPasted] = useState("");
  const [answered, setAnswered] = useState(false); // the person has touched the switch
  /** Changed here and elsewhere. `ended`: what of the standing permission the form showed is over since then, whoever is right about the rest. */
  const [clash, setClash] = useState<{ fields: (keyof Values)[]; ended: "all" | "code" | null } | null>(null);
  /** The permission the form showed when it was sent off, kept over a question. */
  const promised = useRef<Values["standing"]>(null);
  /** Gone on another device. `lost`: what stood in it and can be read by nobody any more, because the vault has another key as well. */
  const [deleted, setDeleted] = useState<{ lost: (keyof Values)[] } | null>(null);
  /** Saved, and something about it has to be said: the server could not keep its copy, or a standing permission ended with it. */
  const [saved, setSaved] = useState<"failed" | "all" | "code" | null>(null);
  const [unread, setUnread] = useState(false); // the stored values could not be read after opening again
  const enrol = useEnrol();

  const under = valuesOf(base, stored, hand), v: Values = { ...under, ...mine };
  const set = (change: Partial<Values>) => setMine((m) => ({ ...m, ...change }));
  const readable = !base || !!stored; // the stored values are at hand
  const origins = originsOf(v.sites);
  const code = pasted.trim() ? totpFrom(pasted) : v.totp;
  // Over http the gateway never uses a standing permission: the password would lie readable at the server for nothing.
  const sites = [...new Set(origins.filter((s) => s !== null))], asking = sites.filter((s) => !standingSite(s)), never = sites.length > 0 && asking.length === sites.length;
  const standing = !!v.standing && !never && (!!v.password || !readable), withCode = !!v.standing?.totp;
  const byHand = hand, claimed = !!base?.standing && !byHand, claimedCode = !!byHand && !!base?.standingTotp && !byHand.totp;
  const locked = state?.is === "there" && state.key !== "ready" && state.key !== "none";
  const ready = open && readable && origins.length > 0 && origins.every((s) => s !== null) && (!!v.password || !!code) && v.scopes.length > 0 && (!pasted.trim() || !!code);
  const touched = !base || !!pasted || answered || (Object.keys(mine) as (keyof Values)[]).some((f) => !same(f, v, under));
  const leaves = useRef(onUntouched);
  leaves.current = onUntouched;
  useEffect(() => { if (!open && !touched && !work.running) leaves.current(); }, [open, touched, work.running]);
  // Open again: the values the form stands on are read once more, whatever failed before. Only a reading that failed itself waits for a press.
  /** With another key every login has another ciphertext, and what the form stands on cannot be read any more: then the one of the list takes
   *  its place. Of a newer one nobody can tell what was changed there in the values nobody can read, so those are asked about. */
  const reread = async () => {
    if (!base || state?.is !== "there") return;
    const now = vault.entry(base.id);
    if (base.keyGen === state.keyGen) return onStored(await vault.read(base));
    const old = valuesOf(base, null, hand), hidden: (keyof Values)[] = ["password", "totp", "note"];
    if (!now) {
      // What can still be read goes on: the places above all, or the new login would be allowed everywhere.
      setMine((m) => ({ sites: old.sites, username: old.username, scopes: old.scopes, ...m }));
      return setDeleted({ lost: [...(base.hasPassword ? ["password" as const] : []), ...(base.hasTotp ? ["totp" as const] : []), ...(base.hasNote ? ["note" as const] : [])].filter((f) => !(f in mine)) });
    }
    vault.newerThan(base);
    const secret = await vault.read(now), theirs = valuesOf(now, secret), x = { ...old, ...mine };
    const both = [...(now.rev === base.rev ? [] : hidden.filter((f) => f in mine && !same(f, x, theirs))), ...bothChanged(mine, x, old, theirs, base, now).filter((f) => !hidden.includes(f))];
    setBase(now); onStored(secret);
    if (!both.length) return;
    promised.current = hand;
    setClash({ fields: both, ended: "standing" in mine ? null : fallen(hand, vault.standingByHand(now)) });
  };
  const { run } = work, reads = useRef(reread);
  reads.current = reread;
  const again = useCallback(() => void run(() => reads.current(), { reads: true }).then((ok) => setUnread(!ok)), [run]);
  useEffect(() => { if (!open) setUnread(false); }, [open]);
  useEffect(() => { if (open && base && !stored && !deleted && !work.running && !unread) again(); }, [open, base, stored, deleted, work.running, unread, again]);

  /** Saves `m` on top of `b`. If the login was saved elsewhere meanwhile, every field not changed here takes the other's value; only a field
   *  both have changed is asked about. What was typed and put back is no change: it must not go over the other's value. */
  const write = async (b: Entry | null, prior: Secret, typed: Partial<Values>): Promise<void> => {
    /** The permission as the form showed it when it was sent off. */
    let shown: Values["standing"] = null;
    for (let m = typed, known = hand, round = 0; ; round++) {
      const old = valuesOf(b, prior, known), x: Values = { ...old, ...m };
      m = without(m, ALL.filter((f) => f in m && same(f, x, old)));
      const next = {
        id: id.current, rev: b?.rev ?? 0, accessRev: b?.accessRev, sites: [...new Set(originsOf(x.sites) as string[])], username: x.username.trim(), secret: { password: x.password, note: cleanNote(x.note).trim(), totp: x.totp },
        scopes: x.scopes, standing: x.standing && x.password && (originsOf(x.sites) as string[]).some(standingSite) ? { totp: x.standing.totp && !!x.totp } : null,
      };
      if (!round) shown = promised.current ?? next.standing;
      const content = !b || next.username !== b.username || !sameList(next.sites, b.sites) || next.secret.password !== prior.password || next.secret.note !== prior.note || JSON.stringify(next.secret.totp) !== JSON.stringify(prior.totp);
      const elsewhere = !b || !sameScopes(next.scopes, b.scopes), allowed = !!next.standing !== !!b?.standing || !!next.standing?.totp !== !!b?.standingTotp || (!!b && !!next.standing && !known);
      try {
        // Only what changed: a new revision ends the server's copy, a change of the places alone does not need one.
        if (b && !content && !allowed) { if (elsewhere) await vault.setScopes(b, next.scopes); }
        else if (b && !content && !elsewhere) await (next.standing ? vault.standingOn(b, next.standing.totp) : vault.standingOff(b));
        else {
          const { standingFailed, ended } = await vault.save(next);
          if (standingFailed) return setSaved("failed");
          // Told is what the form did not show: that the server has one stood there otherwise, with the switch.
          if (ended && !(ended === "all" ? base?.standing : base?.standingTotp)) return setSaved(ended);
        }
        // Ended on another device while this form still showed it as on.
        const over = fallen(shown, next.standing);
        if (over) return setSaved(over);
        onClose();
        return;
      } catch (e) {
        if (!b || (codeOf(e) !== "REV" && codeOf(e) !== "NOT_FOUND")) throw e;
        // The list was read again with the refusal, and it alone is believed: what a refusal carries may be about another login.
        // Not in it: these values stand here alone now, all of them are the person's.
        if (!vault.entry(b.id)) { setMine(x); setDeleted({ lost: [] }); return; }
        const other = vault.newerThan(b);
        if (!other || round > 2) throw e;
        const theirs = await vault.read(other), now = valuesOf(other, theirs), both = bothChanged(m, x, old, now, b, other);
        setBase(other); setMine(m); onStored(theirs);
        if (both.length) {
          promised.current = both.includes("standing") ? null : shown;
          setClash({ fields: both, ended: fallen(promised.current, "standing" in m ? m.standing ?? null : now.standing) });
          return;
        }
        [b, prior, known] = [other, theirs, vault.standingByHand(other)];
      }
    }
  };
  const save = () => {
    const m = pasted.trim() ? { ...mine, totp: code } : mine;
    setMine(m); setPasted("");
    return work.run(() => write(base, (base && stored) || NOTHING, m));
  };

  if (saved) return <Sheet title={t("Login saved")} onClose={onClose}><Say>{saved !== "failed" ? endedText(saved, t) : t("Standing permission is off: the server cannot keep it right now, its key file is missing.")}</Say></Sheet>;
  // A question comes after the passkey that is being set up over this form: it would take that sheet away in the middle.
  if (deleted && !enrol.sheet) {
    return (
      <Sheet title={t("Deleted in the meantime")} onClose={onClose} closeLabel={t("Leave it deleted")} hint={t("Somebody deleted this login on another device while you were changing it.")}
             submit={{ label: t("Keep mine as a new login"), busy: "", run: () => { id.current = newId(); setBase(null); work.setError(""); setDeleted(null); } }}>
        {deleted.lost.length > 0 && <Say><span data-vault-lost>{t("The vault also has a new key since then, so nobody can read these values any more: {fields}. Type them again if you keep it.", { fields: deleted.lost.map((f) => fieldText(f, t)).join(", ") })}</span></Say>}
      </Sheet>
    );
  }
  if (clash && base && !enrol.sheet) {
    const go = (m: Partial<Values>) => { setMine(m); setClash(null); work.setError(""); };
    return (
      <Sheet title={t("Changed in the meantime")} onClose={() => setClash(null)} closeLabel={t("Back to the form")} hint={t("This login was saved on another device while you were changing it.")}
             left={<button type="button" className={ghost} onClick={() => go(without(mine, clash.fields))} data-vault-theirs>{t("Keep the other one")}</button>}
             submit={{ label: t("Keep mine"), busy: "", run: () => go(mine) }}>
        <Say>{`${base.sites.map(siteText).join(", ")} · ${base.username || t("Without a user name")} · ${when(base.updatedAt)}`}</Say>
        <Say><span data-vault-clash>{t("Changed here and there: {fields}. Everything else is put together.", { fields: clash.fields.map((f) => fieldText(f, t)).join(", ") })}</span></Say>
        {clash.ended && <Say><span data-vault-ended>{clash.ended === "all" ? t("Its standing permission has ended with that. Switch it on again in the form if you want to keep it.") : t("Its standing permission no longer covers the one-time code since then. Switch that on again in the form if you want to keep it.")}</span></Say>}
      </Sheet>
    );
  }
  return (
    <Sheet title={entry ? t("Edit login") : t("Add a login")} work={work} onClose={onClose} width={500} ready={ready} submit={{ label: t("Save"), busy: t("Saving…"), run: () => void save() }}>
      {!open && (
        <Hint tone="warn">
          <span className="flex flex-wrap items-center justify-between gap-2">{opens && !entry ? t("Open the vault to save this.") : t("The vault has closed. Open it to save this.")}{state?.is === "there" && <OpenButton small onEnrol={enrol.start} />}</span>
        </Hint>
      )}
      {enrol.sheet}
      {open && unread && !stored && <div className="flex justify-end"><button type="button" className={ghostSm} disabled={work.running} onClick={again} data-vault-reread-entry>{t("Try again")}</button></div>}
      <div className="text-[12.5px] text-dim">
        {t("Website")}
        {v.sites.map((s, i) => (
          <div key={i} className="mt-1 flex items-center gap-2">
            <input className={`${field} w-full min-w-0 text-fg`} value={s} onChange={(e) => set({ sites: v.sites.map((x, j) => (j === i ? e.target.value : x)) })} placeholder="shop.example.com" aria-label={t("Website")} autoFocus={!entry && i === 0} autoCapitalize="off" spellCheck={false} autoComplete="off" inputMode="url" />
            {v.sites.length > 1 && <button type="button" className={quietDangerSm} onClick={() => set({ sites: v.sites.filter((_, j) => j !== i) })}>{t("Remove")}</button>}
          </div>
        ))}
        {v.sites.some((s) => s.trim() && !siteFrom(s)) && <span className="mt-1 block text-[11.5px]">{t("This is not the address of a website.")}</span>}
        {v.sites.length < LIMITS.sites && !!v.sites.at(-1)?.trim() && <button type="button" className={`${ghostSm} mt-1.5`} onClick={() => set({ sites: [...v.sites, ""] })}>{t("Another website")}</button>}
      </div>
      <Labelled label={t("Username")}><input className={`${field} w-full`} value={v.username} maxLength={LIMITS.username} onChange={(e) => set({ username: e.target.value })} autoCapitalize="off" spellCheck={false} autoComplete="off" /></Labelled>
      <Labelled label={t("Password")}><SecretField text={v.password} onText={(x) => set({ password: x.slice(0, LIMITS.password) })} autoComplete="new-password" reveal={open} disabled={!readable && !("password" in mine)} placeholder={base?.hasPassword && !readable && !("password" in mine) ? "••••••••" : undefined} data={{ "data-vault-field": "secret" }} /></Labelled>
      {base?.hasTotp && !stored && !("totp" in mine) && !pasted ? (
        <div className="text-[12.5px] text-dim">{t("One-time code")}: ••• •••</div>
      ) : v.totp && !pasted ? (
        <div className="flex items-center justify-between gap-3 text-[12.5px] text-dim">
          <span>{t("One-time code")}: {open ? <LiveCode totp={v.totp} /> : "••• •••"}</span>
          <button type="button" className={quietDangerSm} onClick={() => set({ totp: null, ...(v.standing ? { standing: { totp: false } } : {}) })}>{t("Remove")}</button>
        </div>
      ) : (
        <Labelled label={t("One-time code")} hint={pasted.trim() ? (code ? (open ? <LiveCode totp={code} /> : undefined) : t("This is neither a secret nor an otpauth link.")) : t("Optional. Paste the secret or the otpauth link of the website.")}>
          <SecretField text={pasted} onText={setPasted} autoComplete="new-password" data={{ "data-vault-field": "totp" }} />
        </Labelled>
      )}
      <Labelled label={t("Notes")}><SecretArea text={v.note} onText={(x) => set({ note: x.slice(0, LIMITS.note) })} disabled={!readable && !("note" in mine)} placeholder={base?.hasNote && !readable && !("note" in mine) ? "••••••••" : undefined} /></Labelled>
      <AllowedIn value={v.scopes} onChange={(scopes) => set({ scopes })} places={places} />
      {state?.is === "there" && <PlaceCosts entries={state.entries} login={{ sites, domains: base?.domains, scopes: base?.scopes ?? [] }} chosen={v.scopes} places={places} />}
      <div className="flex items-start justify-between gap-4 text-[12.5px] text-dim">
        <span><span className="block text-fg">{t("Standing permission")}</span><span className="mt-0.5 block text-[11.5px] leading-relaxed"><span data-vault-standing-says>{locked ? t("Not possible right now: the server's key file is missing.") : never ? t("Only for websites over https.")
          : `${t("Agents fill in this login without asking you, and you are told each time.")} ${t("The server can then read this password. Any of your agents that runs commands on this server could get at it, not only those in the chosen places.")}`}</span>
          {!locked && !never && asking.length > 0 && <span className="mt-1 block" data-vault-asking>{t("Only for websites over https.")} {t("Agents keep asking you for: {sites}.", { sites: asking.map(siteText).join(", ") })}</span>}</span></span>
        <Toggle on={standing} disabled={!v.password || never || (locked && !v.standing)} title={t("Standing permission")} onClick={() => { set({ standing: v.standing ? null : { totp: false } }); setAnswered(true); promised.current = null; }} />
      </div>
      {claimed && !answered && !never && (
        <Hint tone="warn">{t("The server says that agents may use this login without asking. This browser does not know that from you. Switch it on here if that is right; otherwise it is off once you save.")}</Hint>
      )}
      {standing && code && (
        <div className="flex items-start justify-between gap-4 text-[12.5px] text-dim">
          <span><span className="block text-fg">{t("With the one-time code")}</span><span className="mt-0.5 block text-[11.5px] leading-relaxed">{t("The server can compute the code as well: then both halves of the sign-in are with it.")}</span></span>
          <Toggle on={withCode} title={t("With the one-time code")} onClick={() => { set({ standing: { totp: !withCode } }); setAnswered(true); promised.current = null; }} />
        </div>
      )}
      {claimedCode && !answered && !never && (
        <Hint tone="warn">{t("The server says that the standing permission covers the one-time code as well. This browser does not know that from you. Switch it on here if that is right; otherwise the code is no longer covered once you save.")}</Hint>
      )}
    </Sheet>
  );
}
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
