"use client";
// The card of a sign-in an agent waits for (role `login`, lib/login-card.ts): in its place in the history, and above the field for an open one
// whose rows lie before the loaded window (chat/chatAround.ts). It says which website, who asks and why — in the agent's words, marked as
// such — and what became of it, each in one sentence with what the person can do.
//
// NOTHING IS TYPED IN THE CARD. "Sign in…" opens the sheet (components/vault/LoginSheet.tsx) or, in the Mac app, its own window. The card
// itself sends only "Decline" (gateway), "Done" and "Start anew in the browser" (backend); none carries a value. A typed login may be saved from here afterwards, once
// the website has taken it (lib/vault/login-flow.ts). Guard: web/test/login-card.test.mjs.
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ic } from "@/components/CbKit";
import { BUTTON_BESIDE, BUTTON_MAIN, CARD, CARDS_HEADER, StatusLine } from "@/components/chat/StatusLine";
import { AgentWords } from "@/components/vault/AgentWords";
import { LoginSheet, SaveLogin } from "@/components/vault/LoginSheet";
import { Again, useWork } from "@/components/vault/parts";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { fewWords, readLoginCard, type LoginCardData } from "@/lib/login-card";
import { hasShellVault, openShellVault } from "@/lib/shell-bridge";
import { flowOf } from "@/lib/vault/login-flow";
import { declineRequest } from "@/lib/vault/requests";
import { siteText } from "@/lib/vault/sites";
import { SiteName, Sited } from "@/components/vault/SiteName";
import { loginResultText } from "@/lib/vault/texts";

/** The chat around the card: takes a card an answer brought, and shows the browser of an agent. */
export type LoginHost = { take: (card: LoginCardData) => void; showBrowser: (chatId: string, agentId: string | null) => void };
const Host = createContext<LoginHost & { open: (card: LoginCardData) => void }>({ take: () => {}, showBrowser: () => {}, open: () => {} });

/** Around the history. It holds the one sheet of a sign-in OUTSIDE the rows: these are built anew, move when older ones come and go with a
 *  switch of the chat, and nothing of that may take away what a person is typing. It stands around everything a chat can show, the empty one
 *  included: a chat may be deleted on another device while somebody types. `cards`: the ones the chat shows now; `gone`: the chat of a card is
 *  no longer there. */
export function LoginCards({ host, cards, gone, children }: { host: LoginHost; cards: LoginCardData[]; gone: (chatId: string) => boolean; children: React.ReactNode }) {
  const [sheet, setSheet] = useState<LoginCardData | null>(null);
  const value = useMemo(() => ({ ...host, open: setSheet }), [host]);
  // The card as it is now; of a chat that was left, as it was: a request that is over by then is refused by the gateway.
  const now = sheet && (cards.find((c) => c.id === sheet.id) ?? sheet);
  return (
    <Host.Provider value={value}>
      {children}
      {sheet?.requestId && now && <LoginSheet key={sheet.id} card={now} requestId={sheet.requestId} gone={gone(sheet.chatId)} flow={flowOf(sheet.id)} onClose={() => setSheet(null)} />}
    </Host.Provider>
  );
}

const KEY = ic(<><circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8.2-8.2" /><path d="m16 7 3 3" /></>, 13);
const CHECK = ic(<path d="M20 6 9 17l-5-5" />, 13);

export function LoginCard({ card }: { card: LoginCardData }) {
  const t = useT();
  const host = useContext(Host);
  const flow = flowOf(card.id);
  const { sent } = useSyncExternalStore(flow.subscribe, flow.snapshot, flow.snapshot);
  const work = useWork();
  const [inApp, setInApp] = useState(false); // the window of the Mac app is open
  const [byHand, setByHand] = useState(false); // sent to the browser from here
  useEffect(() => { flow.see(card); }, [flow, card]);
  useEffect(() => () => flow.unseen(), [flow]);

  const who = card.agentId ? t("A subagent") : t("The agent");
  if (!card.open) {
    const said = card.state === "result" ? t("Signed in") : card.state === "declined" ? t("Sign-in declined") : card.state === "taken_over" ? t("Signed in by hand in the browser")
      : card.state === "withdrawn" ? t("Sign-in no longer needed") : t("Sign-in over");
    return (
      <div className="flex flex-col gap-2" data-login-card={card.id} data-login-state={card.state}>
        <StatusLine icon={card.state === "result" ? CHECK : KEY} header={said} rest={`${siteText(card.origin)}${card.agentName ? ` · ${fewWords(card.agentName)}` : ""}`} />
        <SaveLogin flow={flow} />
      </div>
    );
  }

  const may = (a: LoginCardData["actions"][number]) => card.actions.includes(a);
  const code = card.purpose === "code", busy = card.actions.length === 0;
  const humanOnly = card.status === "captcha" || card.status === "unknown" || card.status === "no_form" || card.status === "second_step";
  // A password belongs into no field of such a browser, by nobody's hand: it is looked at to be closed.
  const unsafe = card.status === "certificate_warning";
  const warned = unsafe && card.detail ? [`https://${card.detail}`] : [];
  const result = !busy && card.status !== null && <Sited sites={warned} say={(mark) => loginResultText(card.status, card.purpose, t, mark ?? (unsafe ? null : card.detail)) ?? ""} />;
  const confirm = async () => {
    const requestId = card.requestId;
    if (!requestId) return;
    if (!hasShellVault(window)) { host.open(card); return; }
    // The app's window asks the gateway itself and takes the finger; what came of it arrives as the next card.
    setInApp(true);
    try { await openShellVault(window, "confirm", { requestId }); } finally { setInApp(false); }
  };
  const decline = () => void work.run(async () => { if (card.requestId) await declineRequest(card.requestId); });
  /** → whether it was done; over already: the refusal brings the card as it is. */
  const tell = async (what: "done" | "anew") => {
    try { return take(await api<{ card?: unknown }>(`${path}/${what}`, { method: "POST", body: "{}" })); } catch (e) {
      if (!take(e as { card?: unknown })) throw e;
      return false;
    }
  };
  const done = () => void work.run(async () => { await tell("done"); });
  // The browser is locked while it waits for the code, nobody could do anything in it: first the server gives up what waits there.
  const anew = () => void work.run(async () => { if (await tell("anew")) toBrowser(); });
  const path = `/api/chats/${encodeURIComponent(card.chatId)}/logins/${encodeURIComponent(card.id)}`;
  const take = (answer: { card?: unknown }) => { const c = readLoginCard(answer?.card); if (c) host.take(c); return !!c; };
  const toBrowser = () => { setByHand(!unsafe); host.showBrowser(card.chatId, card.agentId); };
  const locked = work.running || inApp;

  const confirmButton = may("confirm") && (
    <button key="confirm" type="button" className={humanOnly || byHand ? BUTTON_BESIDE : BUTTON_MAIN} disabled={locked} onClick={() => void confirm()} data-login-confirm>
      {inApp ? t("Waiting for the app…") : code ? t("Enter the code…") : card.status ? t("Try again…") : t("Sign in…")}
    </button>
  );
  const doneButton = may("done") && (humanOnly || byHand) && <button key="done" type="button" className={BUTTON_MAIN} disabled={locked} onClick={done} data-login-done>{t("Done")}</button>;
  return (
    <div className={CARD} data-login-card={card.id} data-login-state={card.state} data-open="">
      <div className={CARDS_HEADER}>
        <span className="font-medium text-fg">{code ? t("{who} needs a one-time code", { who }) : t("{who} needs a sign-in", { who })}</span>
        {busy && <span role="status">{t("Signing in…")}</span>}
      </div>
      <div className="text-[18px] font-semibold leading-snug tracking-tight text-fg [overflow-wrap:anywhere]" data-login-site><SiteName site={card.origin} /></div>
      {card.topOrigin !== card.origin && <div className="mt-0.5 text-[12.5px] leading-snug text-fg" data-login-frame><Sited sites={[card.origin, card.topOrigin]} say={(site, page) => t("This form belongs to {site} and stands inside a page of {page}.", { site, page })} /></div>}
      {(card.reason || card.account || card.agentName) && <div className="mt-2"><AgentWords card={card} /></div>}
      {result && <div className="mt-2 text-[12.5px] leading-snug text-fg" role="status" data-login-result={card.status}>{result}</div>}
      {sent?.arrived === false && <div className="mt-2 text-[12.5px] leading-snug text-fg" role="status" data-login-sent="unclear">{t("It is not clear whether your login arrived. Look in the browser before you send it again.")}</div>}
      {sent?.arrived === "no" && !busy && sent.requestId === card.requestId && <div className="mt-2 text-[12.5px] leading-snug text-fg" role="status" data-login-sent="no">{t("Your login did not arrive. Try again.")}</div>}
      {byHand && !humanOnly && may("done") && <div className="mt-2 text-[12.5px] leading-snug text-dim">{t("Press “Done” when you are signed in there.")}</div>}
      {work.error && <div className="mt-2 text-[12.5px] leading-snug text-danger" role="alert">{work.error}</div>}
      {!busy && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          {may("decline") && <button type="button" className={`${BUTTON_BESIDE} mr-auto`} disabled={locked} onClick={decline} data-login-decline>{t("Decline")}</button>}
          {may("anew")
            ? <button type="button" className={BUTTON_BESIDE} disabled={locked} onClick={anew} data-login-anew>{t("Start anew in the browser")}</button>
            : <button type="button" className={BUTTON_BESIDE} onClick={toBrowser} data-login-browser>{unsafe ? t("Show the browser") : t("Finish it in the browser")}</button>}
          {humanOnly || byHand ? [confirmButton, doneButton] : [doneButton, confirmButton]}
        </div>
      )}
      <SaveLogin flow={flow} />
      <Again work={work} />
    </div>
  );
}
