"use client";
// The sheet behind "Sign in…" of a card in the chat (components/LoginCard.tsx), in a browser: the accounts of the vault for this website, or
// the empty form. What it names is what the gateway measured when it was opened, not what the card says. No account is chosen
// beforehand: every one has its own button, and pressing it asks for the passkey. The vault closes again with the sheet.
//
// What was typed outlives everything but the person: another page, another request, a sign-in answered elsewhere, an ended session. Then the
// form stays, says what happened, and cannot be sent until the page was looked at again.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Hint, Toggle, field, ghostSm, primary } from "@/components/CbKit";
import { AllowedIn, EVERYWHERE, placesText, usePlaces } from "@/components/vault/places";
import { Again, Labelled, Say, Sheet, useWork, when } from "@/components/vault/parts";
import { SecretField } from "@/components/vault/SecretField";
import { SiteName, Sited } from "@/components/vault/SiteName";
import { SetUpSheet } from "@/components/vault/SetUp";
import { EnrolSheet, Missed, OpenButton, supportText, useMissed, useSupport } from "@/components/vault/WaysIn";
import { useGateway } from "@/lib/gateway";
import { useT } from "@/lib/i18n";
import type { LoginCardData } from "@/lib/login-card";
import { LIMITS } from "@/lib/vault/contract";
import { codeOf } from "@/lib/vault/fault";
import { AgentWords } from "@/components/vault/AgentWords";
import type { Answer, LoginFlow } from "@/lib/vault/login-flow";
import type { Entry, Opened, Scope } from "@/lib/vault/requests";
import { siteText } from "@/lib/vault/sites";
import { endedText, faultText } from "@/lib/vault/texts";
import { useVault } from "@/lib/vault/use-vault";
import { vault } from "@/lib/vault/vault";

/** A website reached without encryption: whoever is on the way reads along. This machine itself is no way. */
const readable = (origin: string) => origin.startsWith("http:") && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|[^/:]+\.localhost)(:|$)/.test(origin);

/** What is sent, in the heading: exactly what the request asks for. */
function heading({ fields }: Opened["request"], site: string, t: ReturnType<typeof useT>): string {
  return fields.includes("code") ? t("One-time code for {site}", { site }) : fields.length > 1 ? t("Sign in to {site}", { site }) : fields[0] === "password" ? t("Password for {site}", { site }) : t("User name for {site}", { site });
}

/** What the sheet has to know of who asks. A card of the chat has it all; of a field of the streamed browser (BrowserLogins.tsx) the opening says it. */
export type Asker = Pick<LoginCardData, "requestId" | "actions" | "origin" | "reason" | "account" | "agentName">;
/** For a sign-in begun at the streamed browser. `person`: by the person who sits there, and nobody waits for it; else an agent does, whose card stands in its chat. `atOnce`: the login that was named on
 *  the button they pressed: the question for the passkey follows without a second one, if nothing speaks against it. Never for an agent: that it goes on signed in is not said on that button. */
export type FromField = { person: boolean; atOnce: boolean };

/** `gone`: the chat of the card was deleted, on another device: nobody waits any more. */
export function LoginSheet({ card, requestId: first, gone, flow, from = null, onClose }: { card: Asker; requestId: string; gone: boolean; flow: LoginFlow; from?: FromField | null; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const username = useGateway()?.user.username ?? "";
  const { asked, offer, offerSite } = useSyncExternalStore(flow.subscribe, flow.snapshot, flow.snapshot);
  const { state, failure, open } = useVault();
  const support = useSupport();
  const [requestId, setRequestId] = useState(first);
  const [wasOpen] = useState(() => vault.snapshot().open);
  const [own, setOwn] = useState(false); // types it, although the vault has an account
  const [enrol, setEnrol] = useState(false);
  const direct = useRef(!!from?.atOnce && from.person && !wasOpen);
  const { missed, open: openVault, forget } = useMissed();
  // The last page that was measured: the form keeps standing while another opening is on its way. It is sent only with `asked` itself.
  const last = useRef<Opened | null>(null);
  const [typing, setTyping] = useState(false); // something stands in the form: from now on it stays
  if (asked) last.current = asked;
  const { run } = work;
  const look = (id: string) => { setRequestId(id); return run(() => flow.open(id), { reads: true }); };
  const looks = useRef(look);
  looks.current = look;
  useEffect(() => {
    void looks.current(first);
    const back = () => { if (!document.hidden) void vault.load(); }; // somebody else may be signed in here by now
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pagehide", vault.lock);
    return () => { document.removeEventListener("visibilitychange", back); window.removeEventListener("pagehide", vault.lock); flow.close(); };
  }, [flow, first]);
  // Opened for one confirmation: with the sheet the vault closes, except where it was open already (Settings).
  useEffect(() => () => { if (!wasOpen) vault.lock(); }, [wasOpen]);

  const there = state?.is === "there" ? state : null, page = last.current;
  // The gateway may name a login this browser has not read yet: the list is read with the sheet, and once more after every look at the page.
  const known = (id: string) => !!there?.entries.some((e) => e.id === id);
  const missing = !!page && page.candidates.some((c) => !known(c.entryId));
  const [read, setRead] = useState<Opened | null | "first">(null); // for which look the list was read
  useEffect(() => { let on = true; const of = asked; void vault.load().then(() => { if (on) setRead(of ?? "first"); }); return () => { on = false; }; }, [asked]);
  // Another request took its place, or it was answered: what stands here is not sent any more.
  const elsewhere = gone || (!work.running && (card.requestId !== requestId || !card.actions.includes("confirm")));
  const next = !gone && card.requestId !== null && card.actions.includes("confirm") ? card.requestId : null;
  const why = from?.person ? t("This sign-in is over: the page went on, or it took too long.") : gone ? t("This sign-in is over: its chat was deleted.") : next ? t("The agent asks for something else by now. Look at the new request before you send anything.")
    : t("This sign-in was answered in the meantime, on another device or by a standing permission. The chat shows how it goes on.");
  const site = siteText(page?.request.origin ?? card.origin);
  const lookAgain = { label: t("Look at the page again"), busy: t("Looking at the page…"), run: () => void look(next ?? requestId) };
  // A refused code says nothing against the password, and the other way round.
  const accounts = (page?.candidates ?? []).flatMap((c) => { const entry = there?.entries.find((e) => e.id === c.entryId); return entry ? [{ entry, rejectedAt: (c.rejectedPurpose === "code") === page!.request.fields.includes("code") ? c.rejectedAt : null }] : []; });
  // The list is on its way: the form would jump away under the hands.
  const waits = missing && !accounts.length && !own && !typing && !failure && !(asked && read === asked);
  const form = typing || own || !accounts.length;

  // Another account in this browser: nothing typed for the one is shown to the other, or stored with them.
  if (codeOf(failure) === "OTHER_ACCOUNT") return <Sheet title={site} onClose={onClose} submit={{ label: t("Reload the page"), busy: "", run: () => window.location.reload() }}><Say>{faultText(failure, t)}</Say></Sheet>;

  if (enrol && there) return <EnrolSheet username={username} there={there} onClose={() => { setEnrol(false); if (!wasOpen) vault.lock(); }} />;
  if (!page || waits || !typing) {
    if (elsewhere) return <Sheet title={next ? t("A new request") : gone ? t("Sign-in over") : t("Already answered")} hint={why} work={work} onClose={onClose} submit={next ? lookAgain : undefined} closeLabel={t("Close")} />;
    if (!page || waits || !asked) {
      return (
        <Sheet title={site} heading={<SiteName site={page?.request.origin ?? card.origin} />} work={work} onClose={onClose} submit={work.error ? { ...lookAgain, label: t("Try again") } : undefined} closeLabel={t("Cancel")}>
          {!work.error && <Say>{t("Looking at the page…")}</Say>}
        </Sheet>
      );
    }
  }
  const { request } = page, code = request.fields.includes("code"), canOpen = open || vault.passkeysHere().length > 0;
  const warnings = (
    <>
      {!elsewhere && <AgentWords card={from ? { ...card, reason: request.reason } : card} />}
      {!elsewhere && from && !from.person && <Hint tone="warn">{t("An agent waits for this sign-in and goes on with it.")}</Hint>}
      {request.origin !== card.origin && !elsewhere && <Hint tone="warn"><Sited sites={[request.origin]} say={(x) => from ? t("The browser shows another website by now: {site}.", { site: x }) : t("The browser now shows another website than the card: {site}.", { site: x })} /></Hint>}
      {request.topOrigin !== request.origin && <Hint tone="warn"><Sited sites={[request.origin, request.topOrigin]} say={(x, page) => t("This form belongs to {site} and stands inside a page of {page}.", { site: x, page })} /></Hint>}
      {(readable(request.origin) || readable(request.topOrigin)) && <Hint tone="warn">{t("This website is not encrypted: others in the network can read what is sent to it.")}</Hint>}
      {request.fields.includes("password") && (offer === "unsure" || (offer === "sure" && form)) && <Hint tone="warn"><span data-login-drops><Sited sites={[offerSite]} say={(x) => t("The login for {site} you typed before is not saved yet. It is gone once you sign in again here.", { site: x })} /></span></Hint>}
    </>
  );
  const head = { title: heading(request, site, t), heading: <Sited sites={[request.origin]} say={(x) => heading(request, x, t)} /> };
  if (!form && asked) {
    // `shown` is the row as it stood there when it was pressed. One question for the passkey is one confirmation: a vault that this sheet
    // opened, or that is open for whatever other reason, is closed again behind it, also after a failure.
    const use = (shown: Entry) => work.run(async () => {
      if (!wasOpen || !vault.snapshot().open) await openVault();
      try { await flow.confirmEntry(asked, shown); } finally { if (!wasOpen) vault.lock(); }
    }).then((ok) => { if (ok) onClose(); });
    // Whatever the person should read first, or choose, keeps the button.
    const plain = accounts.length === 1 && accounts[0].rejectedAt === null && canOpen && !open && request.origin === card.origin && request.topOrigin === request.origin && !readable(request.origin);
    return (
      <Sheet {...head} work={work} onClose={onClose} closeLabel={t("Cancel")}
             hint={from?.person ? t("The login is typed into the page for you. It goes there encrypted.") : t("What you confirm goes encrypted to the browser of the agent. The agent does not see it.")}
             left={(!from?.person || code) && <button type="button" className={ghostSm} disabled={work.running} onClick={() => { work.setError(""); setOwn(true); }} data-login-own>{code ? t("Type the code…") : t("Type another login…")}</button>}>
        {plain && !work.running && direct.current && <AtOnce run={() => { direct.current = false; void use(accounts[0].entry); }} />}
        {warnings}
        <div className="divide-y divide-edge/60 rounded-xl bg-bg" data-login-accounts>
          {accounts.map(({ entry, rejectedAt }) => (
            <div key={entry.id} className="flex min-h-[48px] items-center gap-3 px-3.5 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] text-fg [overflow-wrap:anywhere]">{entry.username || t("Without a user name")}</span>
                {rejectedAt !== null && <span className="block text-[11.5px] text-dim">{t("Refused by the website on {date}", { date: when(rejectedAt) })}</span>}
              </span>
              {canOpen && <button type="button" className={`${primary} shrink-0 disabled:opacity-40`} disabled={work.running} onClick={() => void use(entry)} data-login-use={entry.id}>{code ? t("Send the code") : t("Sign in")}</button>}
            </div>
          ))}
        </div>
        {canOpen && missed && support !== "no" && support !== "no-page" && <Missed disabled={work.running} onEnrol={() => { work.setError(""); forget(); setEnrol(true); }} />}
        {!canOpen && (support === "no" || support === "no-page" ? <Say>{supportText(support, t)}</Say> : (
          <div className="flex flex-wrap items-center justify-between gap-3"><Say>{t("To use them here, this browser needs a passkey.")}</Say><OpenButton small onEnrol={() => setEnrol(true)} /></div>
        ))}
      </Sheet>
    );
  }
  const notAllowedHere = !page.candidates.length && !!there?.entries.some((e) => e.sites.includes(request.origin) && (code ? e.hasTotp : e.hasPassword));
  return (
    <TypedForm page={page} asked={elsewhere ? null : asked} flow={flow} work={work} onClose={onClose} head={head} onTyping={setTyping} look={elsewhere && !next ? null : lookAgain}
               hint={from?.person ? t("What you type is put into the page for you. It goes there encrypted.") : t("What you type goes encrypted to the browser of the agent. The agent does not see it.")}
               savable={!from && (state?.is === "none" || (!!there && there.judgement !== "other" && there.judgement !== "oldKey"))}>
      {elsewhere && <Hint tone="warn">{why}</Hint>}
      {warnings}
      {!!failure && <Hint tone="warn">{t("The vault could not be read: {reason}", { reason: faultText(failure, t) })}</Hint>}
      {notAllowedHere && <Say>{t("Your vault has a login for this website, but it is not allowed here. You can change that in Settings → Logins.")}</Say>}
    </TypedForm>
  );
}

/** Goes on by itself, once: what the button outside of the sheet has promised. */
function AtOnce({ run }: { run: () => void }) {
  const go = useRef(run);
  useEffect(() => { go.current(); }, []);
  return null;
}

function TypedForm({ page, asked, flow, work, head, hint, savable, look, onTyping, onClose, children }: {
  /** What the form shows, and the opening it may be sent with: null = none right now. */
  page: Opened; asked: Opened | null;
  flow: LoginFlow; work: ReturnType<typeof useWork>; hint: string; head: { title: string; heading: React.ReactNode }; onTyping: (yes: boolean) => void; savable: boolean; look: { label: string; busy: string; run: () => void } | null; onClose: () => void; children: React.ReactNode;
}) {
  const t = useT();
  const { fields, projectId, workspaceId, origin } = page.request;
  const places = usePlaces();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [save, setSave] = useState(false);
  const typed = !!username || !!password || !!code;
  const [picked, setPicked] = useState<Scope[] | null>(null); // null: the place the request comes from
  const scopes: Scope[] = picked ?? (projectId ? [{ kind: "project", id: projectId }] : workspaceId ? [{ kind: "workspace", id: workspaceId }] : EVERYWHERE);
  const has = (f: Opened["request"]["fields"][number]) => fields.includes(f);
  const maySave = has("password") && savable, { here: twin, elsewhere } = maySave && save ? flow.twins(username.trim(), origin, page.request) : {};
  // What stands in the fields was typed for ONE website. Another one gets it only after the person has read both names.
  const [meant, setMeant] = useState(origin), other = typed && meant !== origin;
  if (!typed && meant !== origin) setMeant(origin);
  const empty = () => { setUsername(""); setPassword(""); setCode(""); };
  const ready = !!asked && !other && (!has("username") || !!username.trim()) && (!has("password") || !!password) && (!has("code") || !!code.trim()) && (!save || !!twin || scopes.length > 0);
  useEffect(() => { onTyping(typed); }, [typed, onTyping]);
  const send = () => work.run(async () => {
    if (!asked) return;
    await flow.confirmTyped(asked, { username: username.trim(), password, code }, maySave && save ? { username: username.trim(), scopes } : null);
    setPassword(""); setCode("");
  }).then((ok) => { if (ok) onClose(); });
  const name = <input className={`${field} w-full`} value={username} maxLength={LIMITS.username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="off" spellCheck={false} autoComplete="off" autoFocus={has("username")} data-vault-field="username" />;
  return (
    <Sheet {...head} work={work} onClose={onClose} ready={!asked || ready}
           submit={asked || work.running ? { label: has("code") ? t("Send the code") : t("Sign in"), busy: asked ? t("Sending…") : t("Looking at the page…"), run: () => void send() } : look ?? undefined}
           hint={hint}>
      {children}
      {other && (
        <Hint tone="warn">
          <span data-login-meant><Sited sites={[meant, origin]} say={(from, to) => t("You typed this for {from}. Send it to {to}?", { from, to })} /></span>
          <span className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={ghostSm} onClick={empty} data-login-empty>{t("Empty the fields")}</button>
            <button type="button" className={ghostSm} onClick={() => setMeant(origin)} data-login-mean>{t("Use it here")}</button>
          </span>
        </Hint>
      )}
      {has("username") && <Labelled label={t("Username")}>{name}</Labelled>}
      {has("password") && <Labelled label={t("Password")}><SecretField text={password} onText={(v) => setPassword(v.slice(0, LIMITS.password))} autoComplete="new-password" autoFocus={!has("username")} reveal data={{ "data-vault-field": "secret" }} /></Labelled>}
      {has("code") && <Labelled label={t("One-time code")}><SecretField text={code} onText={(v) => setCode(v.slice(0, 64))} autoComplete="one-time-code" autoFocus shown data={{ "data-vault-field": "code" }} /></Labelled>}
      {maySave && (
        <div className="flex items-start justify-between gap-4 text-[12.5px] text-dim">
          <span><span className="block text-fg">{t("Save in the vault")}</span><span className="mt-0.5 block text-[11.5px] leading-relaxed">{t("Once the website has accepted it, the chat asks you to save it.")}</span></span>
          <Toggle on={save} title={t("Save in the vault")} onClick={() => setSave(!save)} />
        </div>
      )}
      {maySave && save && !has("username") && <Labelled label={t("Username")} hint={t("For the vault only: the page does not ask for it here.")}>{name}</Labelled>}
      {maySave && save && (twin ? <Say>{t("The vault already has this user name for this website. Its password is replaced; it stays allowed in: {places}.", { places: placesText(twin.scopes, places.value, t) })}</Say>
        : (
          <>
            {elsewhere && <Say>{t("The vault already has this user name for this website, allowed in: {places}. When it comes to saving, you say whether that one is replaced or both are kept.", { places: placesText(elsewhere.scopes, places.value, t) })}</Say>}
            <AllowedIn value={scopes} onChange={setPicked} places={places} />
          </>
        ))}
    </Sheet>
  );
}

/** Under the card: a typed login the website has taken goes into the vault, if the person wants that. */
export function SaveLogin({ flow }: { flow: LoginFlow }) {
  const t = useT();
  const work = useWork();
  const username = useGateway()?.user.username ?? "";
  const { offer, offerSite, standingEnded } = useSyncExternalStore(flow.subscribe, flow.snapshot, flow.snapshot);
  const { state, failure } = useVault();
  const support = useSupport();
  const { missed, open: openVault, forget } = useMissed();
  const [sheet, setSheet] = useState<"enrol" | "setup" | null>(null);
  const places = usePlaces(), answer = useRef<Answer>({ how: "add", named: null }); // waits behind a set-up
  const asks = offer === "sure" || offer === "unsure", { here, elsewhere } = flow.twinsOfTyped(), ends = flow.endsStanding(here ?? elsewhere);
  useEffect(() => { if (asks) void vault.load(); }, [asks]);
  // Somebody else is signed in here by now: what was typed is not theirs to save.
  useEffect(() => { if (codeOf(failure) === "OTHER_ACCOUNT") flow.discard(); }, [failure, flow]);
  if (offer === "saved") return <div className="mt-2 text-[12.5px] text-dim" role="status" data-login-offer="saved">{t("Saved in the vault.")}{standingEnded && ` ${endedText(standingEnded, t)}`}</div>;
  if (!asks) return null;
  const known = vault.passkeysHere().length > 0;
  const save = (a: Answer) => work.run(async () => {
    const wasOpen = vault.snapshot().open;
    if (!wasOpen) await openVault();
    try { await flow.save(a); } finally { if (!wasOpen) vault.lock(); }
  });
  // Set up or enrolled on the way: open now, so it is saved at once; the vault closes behind it.
  const after = () => { setSheet(null); if (vault.snapshot().open) void work.run(() => flow.save(answer.current)).then(vault.lock); };
  const go = (how: Answer["how"]) => { answer.current = { how, named: (here ?? elsewhere)?.id ?? null }; if (state?.is === "none") setSheet("setup"); else if (known || vault.snapshot().open) void save(answer.current); else setSheet("enrol"); };
  const cannot = !known && (support === "no-page" || (support === "no" && state?.is !== "none"));
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-edge/60 pt-3 text-[12.5px]" data-login-offer={offer}>
      <span className="min-w-0 flex-1 basis-60 leading-snug text-dim">
        <Sited sites={[offerSite]} say={(site) => (offer !== "sure" ? t("It is not clear whether the login for {site} is right. Save it in the vault anyway?", { site })
          : here ? t("Replace the password for {site} in the vault?", { site }) : t("Save the login for {site} in the vault?", { site }))} />
        {elsewhere && <span className="mt-1 block" data-login-elsewhere>{elsewhere.scopes.length
          ? t("The vault already has this user name for this website, allowed in: {places}. Replace its password, or keep both?", { places: placesText(elsewhere.scopes, places.value, t) })
          : t("The vault already has this user name for this website, allowed nowhere. Replace its password and allow it in: {places}, or keep both?", { places: placesText(flow.scopesOfTyped(), places.value, t) })}</span>}
        {ends && <span className="mt-1 block">{elsewhere && `${t("If you replace it:")} `}{ends === "all" ? t("Its standing permission ends with that: this browser does not know it from you.") : t("Its standing permission no longer covers the one-time code after that: this browser does not know that from you.")}</span>}
        {cannot && <span className="mt-1 block">{supportText(support, t)}</span>}
        {(work.error || !!failure) && <span className="mt-1 block text-danger" role="alert">{work.error || faultText(failure, t)}</span>}
      </span>
      <button type="button" className={ghostSm} disabled={work.running} onClick={flow.discard} data-login-forget>{t("Do not save")}</button>
      {!cannot && state && elsewhere && <button type="button" className={`${ghostSm} disabled:opacity-40`} disabled={work.running || support === null} onClick={() => go("replace")} data-login-replace>{t("Replace it")}</button>}
      {!cannot && state && (
        <button type="button" className={`${primary} disabled:opacity-40`} disabled={work.running || support === null} onClick={() => go(here ? "replace" : "add")} data-login-save>
          {work.running ? t("Saving…") : state.is === "none" ? t("Set up the vault…") : elsewhere ? t("Keep both") : t("Save")}
        </button>
      )}
      {missed && support !== "no" && support !== "no-page" && <span className="basis-full"><Missed disabled={work.running} onEnrol={() => { work.setError(""); forget(); setSheet("enrol"); }} /></span>}
      <Again work={work} />
      {sheet === "setup" && state && state.is !== "old" && <SetUpSheet username={username} needsNewPassword={state.needsNewPassword} onClose={after} />}
      {sheet === "enrol" && state?.is === "there" && <EnrolSheet username={username} there={state} onClose={after} />}
    </div>
  );
}
