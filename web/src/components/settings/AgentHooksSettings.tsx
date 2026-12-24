"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { RemoveButton, field, ghost, primary, select } from "@/components/CbKit";
import { Group } from "@/components/settings/SettingsKit";

// Settings page "Hooks": Claude-Code-style hooks for the own harness (loop engine, i.e. third-party providers such as Nebius). Each
// hook runs a shell command on an agent event; the command gets the event as JSON on stdin. PreToolUse can block a tool (exit code
// 2 or stdout {"decision":"block","reason":…}), Post/UserPrompt can supply extra context (stdout {"additionalContext":…} or raw
// text). Takes effect on the next run.
//
// Built from the kit blocks: ONE surface per list with hairlines instead of a card per row; what a hook receives and answers is in
// the docs, not on the page.

interface Hook { event: string; matcher: string; command: string; }

/** Reads a block's stored value once. Every PUT of this page REPLACES what is stored with what the fields show, and before loading they
 *  show defaults nobody chose (an empty list, the default voice): until `loaded`, a block's fields and buttons are disabled. A failed
 *  read names the reason and offers another try — it is not an empty value. */
function useStored<T>(path: string, take: (d: T) => void) {
  const t = useT();
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const load = () => {
    setError("");
    api<T>(path).then((d) => { take(d); setLoaded(true); }).catch((e) => setError(String((e as Error).message)));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  const failed = !loaded && error ? (
    <div role="alert" className="flex items-center gap-2 px-3.5 py-2.5 text-[12px] text-danger">
      <span className="min-w-0 flex-1">{error}</span>
      <button type="button" onClick={load} className={`${ghost} shrink-0`}>{t("Try again")}</button>
    </div>
  ) : null;
  return { loaded, failed };
}

const sameHook = (a: Hook, b: Hook) => a.event === b.event && a.matcher === b.matcher && a.command === b.command;
/** The stored list with the changes made here on the older one (`base`): what this page added or edited stays, what it removed goes. */
function withOwnChanges(stored: Hook[], base: Hook[], own: Hook[]): Hook[] {
  const gone = base.filter((h) => !own.some((o) => sameHook(o, h)));
  const added = own.filter((h) => ![...base, ...stored].some((x) => sameHook(x, h)));
  return [...stored.filter((h) => !gone.some((g) => sameHook(g, h))), ...added];
}

export function AgentHooksSettings() {
  const t = useT();
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [events, setEvents] = useState<string[]>(["PreToolUse", "PostToolUse", "UserPromptSubmit"]);
  const [status, setStatus] = useState("");
  // "Save" stands there only once there is something to save.
  const [changed, setChanged] = useState(false);

  const [base, setBase] = useState<Hook[]>([]); // the stored list these changes are made on
  const { loaded, failed } = useStored<{ hooks: Hook[]; events: string[] }>("/api/agent-hooks", (d) => { setHooks(d.hooks || []); setBase(d.hooks || []); if (d.events?.length) setEvents(d.events); });

  const update = (i: number, patch: Partial<Hook>) => { setChanged(true); setHooks((hs) => hs.map((h, k) => (k === i ? { ...h, ...patch } : h))); };
  const add = () => { setChanged(true); setHooks((hs) => [...hs, { event: events[0], matcher: "*", command: "" }]); };
  const remove = (i: number) => { setChanged(true); setHooks((hs) => hs.filter((_, k) => k !== i)); };

  // The PUT replaces the list and names the one the changes were made on, as with the standing permissions below: hooks saved
  // elsewhere in the meantime are a 409. They are shown together with the changes made here, and the human saves again.
  async function save() {
    setStatus(t("Saving…"));
    const clean = hooks.filter((h) => h.command.trim());
    try {
      const r = await api<{ hooks: Hook[] }>("/api/agent-hooks", { method: "PUT", body: JSON.stringify({ hooks: clean, base }) });
      setHooks(r.hooks || []);
      setBase(r.hooks || []);
      setChanged(false);
      setStatus(t("Saved."));
    } catch (e) {
      const conflict = e as { code?: string; hooks?: Hook[] };
      if (conflict.code === "CHANGED" && Array.isArray(conflict.hooks)) {
        setHooks(withOwnChanges(conflict.hooks, base, hooks));
        setBase(conflict.hooks);
      }
      setStatus(String((e as Error).message));
    }
  }

  return (
    <div>
      <Group
        title={t("Hooks")}
        hint={t("Shell commands on agent events. Only for third-party models.")}
      >
        {failed}
        {hooks.map((h, i) => (
          <div key={i} className="flex flex-col gap-2 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <select
                value={h.event}
                onChange={(e) => update(i, { event: e.target.value })}
                className={`${select} shrink-0 cursor-pointer`}
              >
                {events.map((ev) => <option key={ev} value={ev}>{ev}</option>)}
              </select>
              <input
                value={h.matcher}
                onChange={(e) => update(i, { matcher: e.target.value })}
                placeholder={t("Tool pattern (regex) or *")}
                className={`${field} w-[180px] shrink-0 font-mono text-[12px]`}
              />
              <span className="ml-auto"><RemoveButton label={t("Remove")} onClick={() => remove(i)} /></span>
            </div>
            <input
              value={h.command}
              onChange={(e) => update(i, { command: e.target.value })}
              placeholder={t("Shell command")}
              className={`${field} w-full font-mono text-[12px]`}
            />
          </div>
        ))}
        <div className="flex items-center gap-2 px-3.5 py-2.5">
          <button type="button" onClick={add} disabled={!loaded} className={`${ghost} disabled:opacity-50`}>{t("+ Hook")}</button>
          {changed && <button type="button" onClick={save} className={primary}>{t("Save")}</button>}
          {status && <span className="text-[12px] text-dim">{status}</span>}
        </div>
      </Group>

      <PermissionRulesSettings />
      <WebSearchSettings />
      <TtsSettings />
    </div>
  );
}

// Read aloud under every message. Without a key the device's system voice speaks — so the button works without setup;
// ElevenLabs is the better voice, not the condition.
function TtsSettings() {
  const t = useT();
  const [apiKey, setApiKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [voiceId, setVoiceId] = useState("");
  const [savedVoice, setSavedVoice] = useState("");
  const [voices, setVoices] = useState<{ id: string; name: string }[]>([]);
  const [status, setStatus] = useState("");

  const { loaded, failed } = useStored<{ hasKey: boolean; voiceId: string }>("/api/tts/config", (d) => { setHasKey(d.hasKey); setVoiceId(d.voiceId || ""); setSavedVoice(d.voiceId || ""); });

  async function save() {
    setStatus(t("Saving…"));
    try {
      const r = await api<{ hasKey: boolean }>("/api/tts/config", {
        method: "PUT",
        body: JSON.stringify({ apiKey: apiKey || undefined, voiceId }),
      });
      setHasKey(r.hasKey);
      setApiKey(""); setSavedVoice(voiceId);
      setStatus(t("Saved."));
    } catch (e) { setStatus(String((e as Error).message)); }
  }

  async function loadVoices() {
    setStatus(t("Loading…"));
    try {
      const r = await api<{ voices: { id: string; name: string }[] }>("/api/tts/voices");
      setVoices(r.voices || []);
      setStatus("");
    } catch (e) { setStatus(String((e as Error).message)); }
  }

  async function removeKey() {
    setStatus(t("Saving…"));
    try {
      const r = await api<{ hasKey: boolean }>("/api/tts/config", { method: "PUT", body: JSON.stringify({ apiKey: null }) });
      setHasKey(r.hasKey);
      setVoices([]);
      setStatus(t("Saved."));
    } catch (e) { setStatus(String((e as Error).message)); }
  }

  const changed = !!apiKey || voiceId !== savedVoice;
  return (
    <Group
      title={t("Read aloud (ElevenLabs)")}
      hint={t("Without a key, the system voice reads.")}
    >
      {failed}
      <fieldset disabled={!loaded} className="flex min-w-0 flex-col gap-2 px-3.5 py-2.5 disabled:opacity-50">
        <input
          type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off"
          placeholder={hasKey ? `•••••••• (${t("leave empty to keep")})` : t("ElevenLabs key")}
          className={`${field} w-full`}
        />
        {voices.length > 0 ? (
          <select value={voiceId} onChange={(e) => setVoiceId(e.target.value)} aria-label={t("Voice")} className={`${select} w-fit`}>
            {voices.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        ) : (
          <input
            value={voiceId} onChange={(e) => setVoiceId(e.target.value)}
            placeholder={t("Voice")} className={`${field} w-full`}
          />
        )}
        {(changed || hasKey || status) && <div className="flex flex-wrap items-center gap-2">
        {changed && <button type="button" onClick={save} className={primary}>{t("Save")}</button>}
        {hasKey && (
          <>
            <button type="button" onClick={() => { loadVoices().catch(console.error); }} className={ghost}>{t("Load voices")}</button>
            <button type="button" onClick={() => { removeKey().catch(console.error); }} className={ghost}>{t("Remove key")}</button>
            <span className="text-[12px] text-dim">{t("Key stored")}</span>
          </>
        )}
        {status && <span className="text-[12px] text-dim">{status}</span>}
        </div>}
      </fieldset>
    </Group>
  );
}

// Web search of the own harness. Without a key the WebSearch tool runs via DuckDuckGo scraping — that works, but depends on a
// foreign page's HTML. With a real API it is stable.
function WebSearchSettings() {
  const t = useT();
  const [provider, setProvider] = useState("duckduckgo");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [hasKeys, setHasKeys] = useState<Record<string, boolean>>({}); // every provider has its own key
  const [providers, setProviders] = useState<string[]>(["duckduckgo", "brave", "tavily", "searxng"]);
  const [status, setStatus] = useState("");
  const [saved, setSaved] = useState({ provider: "duckduckgo", baseUrl: "" });

  const { loaded, failed } = useStored<{ provider: string; baseUrl: string; hasKeys: Record<string, boolean>; providers: string[] }>("/api/web-search", (d) => {
    setProvider(d.provider); setBaseUrl(d.baseUrl || ""); setHasKeys(d.hasKeys || {}); setSaved({ provider: d.provider, baseUrl: d.baseUrl || "" });
    if (d.providers?.length) setProviders(d.providers);
  });

  async function save() {
    setStatus(t("Saving…"));
    try {
      const r = await api<{ hasKeys: Record<string, boolean> }>("/api/web-search", { method: "PUT", body: JSON.stringify({ provider, baseUrl, apiKey: apiKey || undefined }) });
      setHasKeys(r.hasKeys || {}); setApiKey(""); setSaved({ provider, baseUrl });
      setStatus(t("Saved."));
    } catch (e) { setStatus(String((e as Error).message)); }
  }

  const LABEL: Record<string, string> = {
    duckduckgo: "DuckDuckGo (no key, best effort)", brave: "Brave Search API", tavily: "Tavily", searxng: "SearxNG (self-hosted)",
  };

  const changed = !!apiKey || provider !== saved.provider || baseUrl !== saved.baseUrl;
  return (
    <Group
      title={t("Web search")}
      hint={t("Only for third-party models.")}
    >
      {failed}
      <fieldset disabled={!loaded} className="flex min-w-0 flex-col gap-2 px-3.5 py-2.5 disabled:opacity-50">
        <select value={provider} onChange={(e) => { setProvider(e.target.value); setApiKey(""); }} aria-label={t("Web search")} className={`${select} w-fit`}>
          {providers.map((p) => <option key={p} value={p}>{t(LABEL[p] || p)}</option>)}
        </select>
        {provider === "searxng" && (
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://searx.example.org" className={`${field} w-full font-mono`} />
        )}
        {provider !== "duckduckgo" && provider !== "searxng" && (
          <input
            type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off"
            placeholder={hasKeys[provider] ? `•••••••• (${t("leave empty to keep")})` : t("API key")}
            className={`${field} w-full`}
          />
        )}
        {(changed || status) && <div className="flex items-center gap-2">
        {changed && <button type="button" onClick={save} className={primary}>{t("Save")}</button>}
        {status && <span className="text-[12px] text-dim">{status}</span>}
        </div>}
      </fieldset>
    </Group>
  );
}

// Permanent tool approvals. They arise in everyday use through "Always allow" on the approval card; here they can be read, added
// to and removed again. Notation as in Claude Code's settings.json — an entry copied from there works unchanged.
function PermissionRulesSettings() {
  const t = useT();
  const [rules, setRules] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const { loaded, failed } = useStored<{ rules: string[] }>("/api/permission-rules", (d) => setRules(d.rules || []));

  // The PUT replaces the list, so it names the one the change was made on (`base`): a rule added meanwhile by "Always allow" on a card
  // is a 409 with the current list — it is shown, and the human repeats the change on it.
  async function put(next: string[]): Promise<boolean> {
    setStatus(t("Saving…"));
    setSaving(true);
    try {
      const r = await api<{ rules: string[] }>("/api/permission-rules", { method: "PUT", body: JSON.stringify({ rules: next, base: rules }) });
      setRules(r.rules || []);
      setStatus(t("Saved."));
      return true;
    } catch (e) {
      const conflict = e as { code?: string; rules?: string[] };
      if (conflict.code === "CHANGED" && Array.isArray(conflict.rules)) setRules(conflict.rules);
      setStatus(String((e as Error).message));
      return false;
    } finally { setSaving(false); }
  }
  const locked = !loaded || saving;
  async function add() {
    const rule = draft.trim();
    if (locked || !rule) return;
    if (await put([...rules, rule])) setDraft("");
  }

  return (
    <Group
      title={t("Standing permissions")}
      hint={t("These tool calls run without asking.")}
    >
      {failed}
      {/* The rules as rows with hairlines — the surface belongs to the group, not to the rule. */}
      {rules.map((r) => (
        <div key={r} className="flex items-center gap-2 px-3.5 py-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{r}</span>
          <RemoveButton label={t("Remove")} disabled={locked} onClick={() => { void put(rules.filter((x) => x !== r)); }} />
        </div>
      ))}
      {loaded && !rules.length && (
        <p className="px-3.5 py-2.5 text-[12.5px] text-dim">{t("None yet.")}</p>
      )}

      <div className="flex items-center gap-2 px-3.5 py-2.5">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void add(); }}
          disabled={!loaded}
          placeholder="Bash(npm run test:*)"
          className={`${field} min-w-0 flex-1 font-mono text-[12px]`}
        />
        <button
          type="button"
          disabled={locked || !draft.trim()}
          onClick={() => { void add(); }}
          className={`${ghost} shrink-0 disabled:opacity-50`}
        >
          {t("Add")}
        </button>
        {status && <span className="shrink-0 text-[12px] text-dim">{status}</span>}
      </div>
    </Group>
  );
}
