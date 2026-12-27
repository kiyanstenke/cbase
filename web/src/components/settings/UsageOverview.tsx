"use client";

import { useEffect, useState } from "react";
import {
  api, furtherAccount, loadClaudeLimits, loadOpenRouterCredit, loadConsumption, usagePath, EQUIVALENT_HINT, OPENROUTER_ID,
  type Account, type SubscriptionProvider, type Provider, type ClaudeLimits, type LimitWait, type UsageSubpage, type UsageConsumption, type OpenRouterCredit,
} from "@/lib/api";
import { severalOf, useAccounts } from "@/lib/accounts";
import { dateLocale, useT } from "@/lib/i18n";
import { AnthropicMark, OpenAIMark } from "@/components/ProviderMarks";
import { Overline } from "@/components/CbKit";
import { Group, Row } from "@/components/settings/SettingsKit";
import { SubscriptionCard, claudeWindow, codexWindow, usd, beforeText, type CodexState } from "@/components/settings/UsageKit";
import { claudeEmptySentence, codexEmptySentence, statusValue, incompleteSet, type State as State } from "@/lib/usage-status";

// Settings → Usage → Overview: the answer to "how much do I have left, and what did it cost" at a glance — the rings of
// Claude and Codex (window + reset), the API equivalent of the last 30 days per subscription provider, the OpenRouter
// cost of the same 30 days with credit, and the number of runs waiting at the limit. Every row leads into its
// subpage; the numbers behind it stand there, here only the one per provider.
//
// Each source loads on its own (`Promise.allSettled`): if one route fails, the other numbers stay, and the failed one
// says "—" instead of an invented zero. `null` means "still loading", `"error"` "not retrievable" (lib/usage-status.ts —
// also the sentences when no window is there, and the reason of an incomplete equivalent).

export function UsageOverview({ onGo }: { onGo: (u: UsageSubpage) => void }) {
  const t = useT();
  const loc = dateLocale();
  const all = useAccounts().value;
  const [consumption, setConsumption] = useState<Partial<Record<Provider, State<UsageConsumption>>>>({});
  // Per account; with one there is one entry, under its own id.
  const [credit, setCredit] = useState<Record<string, State<OpenRouterCredit>>>({});
  const [waiting, setWaiting] = useState<State<number>>(null);

  useEffect(() => {
    let cancelled = false;
    const set = <T,>(f: (v: State<T>) => void) => (v: State<T>) => { if (!cancelled) f(v); };
    for (const a of ["claude", "codex", "openrouter"] as const) {
      loadConsumption(a, "30d")
        .then((v) => { if (!cancelled) setConsumption((old) => ({ ...old, [a]: v })); })
        .catch(() => { if (!cancelled) setConsumption((old) => ({ ...old, [a]: "error" })); });
    }
    api<{ waiting?: LimitWait[] }>("/api/auto-continue")
      .then((d) => set(setWaiting)(Array.isArray(d.waiting) ? d.waiting.length : "error"))
      .catch(() => set(setWaiting)("error"));
    return () => { cancelled = true; };
  }, []);

  const keys = severalOf(all, OPENROUTER_ID).filter((a) => a.connected), pots = keys.map((a) => a.id).join(" ") || OPENROUTER_ID;
  useEffect(() => {
    let cancelled = false;
    for (const id of pots.split(" ")) {
      const set = (g: State<OpenRouterCredit>) => { if (!cancelled) setCredit((old) => ({ ...old, [id]: g })); };
      loadOpenRouterCredit(furtherAccount(id)).then(set).catch(() => set("error"));
    }
    return () => { cancelled = true; };
  }, [pots]);
  const rest = (id: string) => { const g = statusValue(credit[id] ?? null); return g?.known ? usd(g.restUsd, loc) : null; };
  const creditHint = keys.length > 1
    ? keys.map((a) => `${a.label}: ${rest(a.id) ?? "—"}`).join(" · ")
    : rest(pots) !== null ? t("Credits: {rest} left", { rest: rest(pots)! }) : credit[pots] ? t("Credits unavailable") : undefined;

  const amount = (a: Provider) => {
    const v = consumption[a];
    if (v === undefined || v === null) return t("Loading…");
    if (v === "error") return "—";
    return a === "openrouter" ? usd(v.sums?.costUsd, loc) : usd(v.sums?.equivalentUsd, loc);
  };
  const incomplete = (a: Provider) => {
    const set = incompleteSet(statusValue(consumption[a] ?? null));
    return set ? t(set) : undefined;
  };
  const open = (u: UsageSubpage) => (
    <button
      type="button" onClick={() => onGo(u)} title={t("Details")} aria-label={t("Details")} data-usage-go={u}
      className="grid h-7 w-7 place-items-center rounded-full text-dim transition-colors hover:bg-hover hover:text-fg"
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
    </button>
  );

  return (
    <div>
      <section>
        <Overline>{t("Plan quotas")}</Overline>
        <div className="grid grid-cols-1 gap-3 @md/kit:grid-cols-2">
          {(["claude", "codex"] as const).flatMap((p) => {
            const several = severalOf(all, p);
            return several.length ? several.map((a) => <PlanCard key={a.id} provider={p} account={a} onOpen={() => onGo(p)} />) : [<PlanCard key={p} provider={p} onOpen={() => onGo(p)} />];
          })}
        </div>
      </section>

      <div className="mt-5">
        <Group title={t("Last 30 days")} hint={t(EQUIVALENT_HINT)}>
          <Row title={t("Claude — API equivalent")} hint={incomplete("claude")}>
            <span className="text-[13px] font-semibold tabular-nums" data-usage-sum="claude">{amount("claude")}</span>
            {open("claude")}
          </Row>
          <Row title={t("Codex — API equivalent")} hint={incomplete("codex")}>
            <span className="text-[13px] font-semibold tabular-nums" data-usage-sum="codex">{amount("codex")}</span>
            {open("codex")}
          </Row>
          <Row
            title={t("OpenRouter — cost")}
            hint={creditHint}
          >
            <span className="text-[13px] font-semibold tabular-nums" data-usage-sum="openrouter">{amount("openrouter")}</span>
            {open("openrouter")}
          </Row>
        </Group>
      </div>

      <div className="mt-5">
        <Group title={t("At the limit")}>
          <Row title={t("Waiting runs")}>
            <span className="text-[13px] font-semibold tabular-nums" data-usage-waiting>{waiting === null ? "…" : waiting === "error" ? "—" : waiting}</span>
            {open("limit")}
          </Row>
        </Group>
      </div>
    </div>
  );
}

/** What is left of a subscription; `account` where the provider has several. */
function PlanCard({ provider, account, onOpen }: { provider: SubscriptionProvider; account?: Account; onOpen: () => void }) {
  const t = useT();
  const which = furtherAccount(account?.id), connected = account?.connected ?? true, claude = provider === "claude";
  const [limits, setLimits] = useState<State<ClaudeLimits>>(null);
  const [codex, setCodex] = useState<State<CodexState>>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let cancelled = false;
    const set = <V,>(f: (v: State<V>) => void) => (v: State<V>) => { if (!cancelled) f(v); };
    if (claude) loadClaudeLimits(which).then(set(setLimits)).catch(() => set(setLimits)("error"));
    else api<CodexState>(usagePath("/api/usage/codex", which)).then(set(setCodex)).catch(() => set(setCodex)("error"));
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => { cancelled = true; clearInterval(clock); };
  }, [claude, which, connected]);
  const lim = statusValue(limits);
  return (
    <SubscriptionCard
      marker={claude ? <AnthropicMark size={18} /> : <OpenAIMark size={17} />}
      name={account?.label ?? (claude ? "Claude" : "Codex")}
      window={!connected ? [] : claude ? claudeWindow(lim, t) : codexWindow(statusValue(codex), t)}
      empty={!connected ? t("Not signed in") : claude ? t(claudeEmptySentence(limits)) : t(codexEmptySentence(codex))}
      bottom={connected && lim?.measuredAt ? <div className="mt-2 text-[11px] text-dim">{t("measured {before}", { before: beforeText(lim.measuredAt, now, t) })}</div> : null}
      onOpen={onOpen}
    />
  );
}
