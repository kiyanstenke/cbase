// The data of the code map's questions (spec "Fragen zur Codekarte"): the threads of the project, the open thread's turns (read again
// every QUESTION_POLL_MS while its answer is coming), the marks per function (FK13), the user's model choice (FK8) and the warm-up on
// focus (FK14). Paths and shapes: lib/api/questions.ts; the pure rules: lib/codemap-questions.ts.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  QUESTION_LIST_POLL_MS, QUESTION_POLL_MS, QUESTION_PREFS_DEFAULT, QUESTION_SEARCH_PAUSE_MS, QUESTION_WARM_GAP_MS, questionsAsk, questionsCreate, questionsDelete, questionsList, questionsMarks,
  questionsPatch, questionsPrefsGet, questionsPrefsPut, questionsStop, questionsTurns, questionsWarm,
  type QuestionChip, type QuestionPatch, type QuestionPrefs, type QuestionThread, type QuestionTurn,
} from "@/lib/api";
import { warmDue } from "@/lib/codemap-questions";
import { useRead } from "@/lib/useRead";
import { useProviders } from "@/lib/accounts";
import type { ProviderMeta } from "@/components/ProviderModel";

/** A provider of `/api/providers` with what the effort choice reads (lib/effort.ts `EffortCatalog`). */
export type QuestionProvider = ProviderMeta & { defaultModel?: string; defaultEffort?: string; caps?: { effort?: boolean }; models: { id: string; label: string; efforts?: string[] }[] };

const NO_PROVIDERS: QuestionProvider[] = [], NO_THREADS: QuestionThread[] = [];

export function useQuestions(workspaceId: string | null, projectId: string | null, instance: string | null, active: boolean) {
  // Prefs and the model list: once the column is used.
  const used = useRef(false);
  if (active) used.current = true;
  const prefsRead = useRead(used.current ? "prefs" : null, questionsPrefsGet), setPrefsRaw = prefsRead.change;
  const prefs = prefsRead.value ?? QUESTION_PREFS_DEFAULT;
  const providersRead = useProviders<{ active?: string; providers?: QuestionProvider[] }>(workspaceId, used.current);
  const providers = providersRead.value?.providers ?? NO_PROVIDERS, globalProvider = providersRead.value?.active ?? "";
  const [marks, setMarks] = useState<ReadonlyMap<string, number>>(new Map());
  // null = not read: no "0" and no empty sentence then.
  const [threadsRead, setThreads] = useState<QuestionThread[] | null>(null);
  const threads = threadsRead ?? NO_THREADS;
  const [threadsReason, setThreadsReason] = useState("");
  const listRead = useRef(false);
  const [listQuery, setListQuery] = useState<{ archived: boolean; q: string; fn: string | null }>({ archived: false, q: "", fn: null });
  const [openId, setOpenId] = useState<string | null>(null);
  const [opened, setOpened] = useState<QuestionThread | null>(null);
  const [turns, setTurns] = useState<QuestionTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0); // reload list and marks
  const [poll, setPoll] = useState(0); // read the open thread's turns again
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  // The marks on the map: once per project, again after every finished answer, archive or delete.
  useEffect(() => {
    if (!projectId) return;
    let off = false;
    questionsMarks(projectId).then((m) => { if (!off) setMarks(m); }).catch(() => { /* no marks is no error to show */ });
    return () => { off = true; };
  }, [projectId, tick]);


  // The thread list for the query (archive, search, function filter).
  useEffect(() => {
    if (!projectId || !active) return;
    let off = false;
    // A search waits until the typing pauses: every reload settles the threads and computes digests on the server.
    const timer = setTimeout(() => {
      questionsList(projectId, { archived: listQuery.archived, q: listQuery.q, fn: listQuery.fn ?? undefined })
        .then((l) => { if (!off) { listRead.current = true; setThreads(l); setThreadsReason(""); setError(null); } })
        .catch((e) => { if (off) return; if (listRead.current) fail(e); else setThreadsReason(String((e as Error)?.message || e)); });
    }, listQuery.q ? QUESTION_SEARCH_PAUSE_MS : 0);
    return () => { off = true; clearTimeout(timer); };
  }, [projectId, active, listQuery, tick]);
  // A thread that answers in the background (not the open one, that one is polled below): read the list again until it is
  // done, so its pulse, answer count and stale mark do not stand still.
  useEffect(() => {
    if (!active || !threads.some((x) => x.running && x.id !== openId)) return;
    const timer = setTimeout(refresh, QUESTION_LIST_POLL_MS);
    return () => clearTimeout(timer);
  }, [active, threads, openId, refresh]);
  useEffect(() => { const t = threads.find((x) => x.id === openId); if (t) setOpened(t); }, [threads, openId]);

  // The open thread's turns; while the last one runs, again after QUESTION_POLL_MS (the contract's polling fallback).
  useEffect(() => {
    if (!openId) { setTurns([]); return; }
    let off = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      questionsTurns(openId).then((list) => {
        if (off) return;
        setTurns(list);
        const last = list[list.length - 1];
        // One that waits at a limit (its note says until when) goes on in minutes or hours: asked for less often.
        if (last?.status === "running") timer = setTimeout(read, last.note ? QUESTION_LIST_POLL_MS : QUESTION_POLL_MS);
        else refresh();
      }).catch((e) => {
        if (off) return;
        fail(e);
        // One failed read (a network blip) must not leave the answer standing at "Answering…": try again, more slowly.
        timer = setTimeout(read, QUESTION_POLL_MS * 4);
      });
    };
    read();
    return () => { off = true; if (timer) clearTimeout(timer); };
  }, [openId, poll, refresh]);

  const open = useCallback((id: string | null) => {
    setOpenId(id);
    setOpened(id ? threads.find((x) => x.id === id) ?? null : null);
    setError(null);
  }, [threads]);

  /** Ask: a follow-up in the open thread, else (or with `fresh`, the collapsed field) a new thread bound to the map's instance (FK9). */
  const ask = useCallback(async (text: string, context: QuestionChip[], fresh = false): Promise<boolean> => {
    if (!projectId || !text.trim()) return false;
    setError(null);
    const pending: QuestionTurn = { question: text, context, answer: "", at: new Date().toISOString(), status: "running", note: "" };
    try {
      if (openId && !fresh) {
        await questionsAsk(openId, { text, context });
        setTurns((l) => [...l, pending]);
        setPoll((n) => n + 1);
      } else {
        // Choices that were not read are not sent: the server takes the stored ones.
        const thread = await questionsCreate(projectId, { text, context, instance, ...prefsRead.value });
        setOpened(thread);
        setOpenId(thread.id);
        setTurns([pending]);
        refresh();
      }
      return true;
    } catch (e) { fail(e); return false; }
  }, [projectId, openId, instance, prefsRead.value, refresh]);

  const stop = useCallback(async () => {
    if (!openId) return;
    try { await questionsStop(openId); setPoll((n) => n + 1); } catch (e) { fail(e); }
  }, [openId]);

  const patch = useCallback(async (id: string, p: QuestionPatch) => {
    try {
      const t = await questionsPatch(id, p);
      if (t && id === openId) setOpened(t);
      if (p.archived !== undefined && id === openId) { setOpenId(null); setOpened(null); }
      refresh();
    } catch (e) { fail(e); }
  }, [openId, refresh]);

  const remove = useCallback(async (id: string) => {
    try {
      await questionsDelete(id);
      if (id === openId) { setOpenId(null); setOpened(null); }
      refresh();
    } catch (e) { fail(e); }
  }, [openId, refresh]);

  /** FK8: the choice for new threads, kept per user on the server; in an open thread it changes that thread only. */
  const choose = useCallback(async (p: QuestionPrefs) => {
    if (openId) { await patch(openId, { provider: p.provider, model: p.model, effort: p.effort }); return; }
    setPrefsRaw(p);
    try { setPrefsRaw(await questionsPrefsPut(p)); } catch (e) { fail(e); }
  }, [openId, patch, setPrefsRaw]);

  // FK14: warm the agent on focus, at most once a minute for the same project, instance and model.
  const lastWarm = useRef<{ key: string; at: number } | null>(null);
  const warm = useCallback(() => {
    if (!projectId || openId) return;
    const key = `${projectId}|${instance ?? ""}|${prefs.provider}|${prefs.model}|${prefs.effort}`;
    const now = Date.now();
    if (!warmDue(lastWarm.current, key, now, QUESTION_WARM_GAP_MS)) return;
    lastWarm.current = { key, at: now };
    questionsWarm(projectId, { instance, ...prefs }).catch(() => { /* warming is a speed-up, never an error */ });
  }, [projectId, openId, instance, prefs]);

  return {
    prefs, providers, globalProvider, marks, threads, reads: { choice: [prefsRead, providersRead], threads: { value: threadsRead, reason: threadsReason, again: refresh } }, listQuery, setListQuery, openId, opened, turns, error, setError,
    open, ask, stop, patch, remove, choose, warm,
  };
}
export type QuestionsState = ReturnType<typeof useQuestions>;
