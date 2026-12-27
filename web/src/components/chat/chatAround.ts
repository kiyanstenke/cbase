// What stands AROUND the open chat's history as a hook: the open tool approvals, the sign-ins an agent waits for, the workflow strip, the wait at the usage limit, with
// their buttons. ONE place takes them from the stream (`aroundEvent`): the "connected" carries all of them (server chats/routes.js) and
// REPLACES what stands here, because an event from the time the stream was down never comes; between two "connected" the single events
// move them. A field an older server does not send is unknown, not empty: approvals stay, workflow and wait are asked from their routes.
//
// Every answer belongs to the chat it was asked for: after an await the id is compared with the open chat, an error goes to its chat
// (`addErrorTo`), and `leaveAround` clears everything on a switch, so nothing of the chat being left stands over the next one.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, chooseAccount, type LimitWait, type WorkflowRun } from "@/lib/api";
import { type ApprovalRuling } from "@/components/ApprovalCard";
import { type PermReq } from "@/components/PermissionPrompt";
import { markApprovalDecided, takeLogin } from "@/components/chat/chatBubbles";
import type { Bubble, ChatEvent } from "@/components/chat/chatBubbles";
import { LOGIN_SUBTYPE, openAfter, readLoginCard, type LoginCardData } from "@/lib/login-card";

export type AroundDeps = {
  wsId: string;
  activeId: string | null;
  activeIdRef: { readonly current: string | null };
  setBubbles: React.Dispatch<React.SetStateAction<Bubble[]>>;
  addErrorTo: (id: string | null, text: string) => void;
  /** Fetch the rows the open chat does not have yet (chatCache.ts). */
  catchUp: (id: string) => void;
};

const requestOf = (r: ChatEvent): PermReq => ({
  requestId: String(r.requestId), toolName: String(r.toolName || ""), input: (r.input ?? {}) as Record<string, unknown>,
  toolUseId: r.toolUseId ?? null, suggestedRule: String(r.suggestedRule || ""), inputTruncated: Number(r.inputTruncated) || 0,
  ...(typeof r.machine === "string" ? { machine: r.machine } : {}),
});
const text = (e: unknown) => String((e as Error)?.message || e);

export function useAround({ wsId, activeId, activeIdRef, setBubbles, addErrorTo, catchUp }: AroundDeps) {
  // Open interactive tool approvals: what the SERVER holds open, nothing else. It names them in the "connected", every request and every
  // ruling is an event; the end of a run clears none (a background agent's request outlives the turn). One being decided here is only
  // hidden: if the decision fails, the card is back exactly if the server still holds it.
  const [openReqs, setOpenReqs] = useState<PermReq[]>([]);
  const [deciding, setDeciding] = useState<readonly string[]>([]);
  const permReqs = useMemo(() => openReqs.filter((r) => !deciding.includes(r.requestId)), [openReqs, deciding]);
  // The open sign-ins of the chat, asked with every "connected": their rows may lie before the loaded window, then they stand above the
  // field (ChatStage). An event that comes while the list is on its way is newer than it: asked again.
  const [openLogins, setOpenLogins] = useState<LoginCardData[]>([]);
  const loginEvents = useRef(0);
  const askLogins = useCallback(async (id: string) => {
    for (let before = -1; before !== loginEvents.current && activeIdRef.current === id;) {
      before = loginEvents.current;
      // An older server has no such list, and a failed answer says nothing: what stands here stays.
      const r = await api<{ cards?: unknown }>(`/api/chats/${encodeURIComponent(id)}/logins`).catch(() => null);
      if (!Array.isArray(r?.cards) || activeIdRef.current !== id) return;
      const cards = r.cards.map(readLoginCard).filter((c): c is LoginCardData => !!c?.open);
      if (before === loginEvents.current) setOpenLogins(cards);
    }
  }, [activeIdRef]);
  /** A card an event or an answer brought: into the list and into the history. */
  const takeCard = useCallback((card: LoginCardData) => { loginEvents.current++; setOpenLogins((prev) => openAfter(prev, card)); }, []);
  const takeLoginCard = useCallback((card: LoginCardData) => { takeCard(card); setBubbles((prev) => takeLogin(prev, card)); }, [takeCard, setBubbles]);
  // Workflows: the running one. A graph workflow starts via `/workflow:<shortName>` in an ordinary message; the selectable list
  // is state of the slash picker in the composer.
  const [wfRun, setWfRun] = useState<WorkflowRun | null>(null);
  // Read inside the bubble updates (setBubbles closures), hence a ref: decides whether a user row invalidates an open question
  // card (see closeAsks).
  const wfRunRef = useRef<WorkflowRun | null>(null);
  wfRunRef.current = wfRun;
  // Take over the ANSWER of a call only forward: the HTTP response of the start still carries step 0 and REGULARLY arrives
  // AFTER the first SSE events (measured); without this barrier the strip jumped back to "step 0" and stayed there. What the stream
  // says comes in its order and counts as it is, and so does a refusal (409): it names where the run stands, whatever a clock says.
  const applyWfRun = useCallback((next: WorkflowRun | null) => {
    setWfRun((prev) => (prev && next && prev.id === next.id && next.updatedAt < prev.updatedAt ? prev : next));
  }, []);
  // Run of this chat parked at the usage limit (auto-continue): strip above the history. Forward only, like the workflow.
  const [limitWait, setLimitWait] = useState<LimitWait | null>(null);
  const applyLimitWait = useCallback((next: LimitWait | null) => {
    setLimitWait((prev) => (prev && next && next.updatedAt < prev.updatedAt ? prev : next));
  }, []);
  const [wfBusy, setWfBusy] = useState(false); // skip/abort is running
  // One-second tick ONLY while a workflow runs or waits, for the total runtime in the strip. Deliberately not hung on the run
  // ticker: a workflow also waits between two steps and on a question, and then no turn runs at all.
  const [wfNow, setWfNow] = useState(() => Date.now());
  const wfTicking = wfRun?.status === "running" || wfRun?.status === "waiting";
  useEffect(() => {
    if (!wfTicking) return;
    setWfNow(Date.now());
    const id = setInterval(() => setWfNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [wfTicking, wfRun?.id]);

  /** The chat is being left: nothing of it stands over the next one. */
  function leaveAround() {
    setOpenReqs([]);
    setDeciding([]);
    setOpenLogins([]);
    setWfRun(null);
    setLimitWait(null);
    setWfBusy(false);
  }

  // Only for a server that does not send the two in "connected". A failed fetch says nothing: what stands here stays.
  async function askRoutes(id: string) {
    const here = () => activeIdRef.current === id;
    await Promise.all([
      api<{ run: WorkflowRun | null }>(`/api/chats/${id}/workflow`).then((r) => { if (here()) applyWfRun(r.run); }),
      api<{ wait: LimitWait | null }>(`/api/chats/${id}/auto-continue`).then((r) => { if (here()) applyLimitWait(r.wait); }),
    ].map((p) => p.catch(console.error)));
  }

  function aroundEvent(evt: ChatEvent) {
    if (evt.type !== "harness") return;
    if (evt.subtype === "connected") {
      // A long input comes shortened here; what is already known whole stays whole.
      if (Array.isArray(evt.approvals)) {
        const open: PermReq[] = evt.approvals.map(requestOf);
        setOpenReqs((prev) => open.map((r) => (r.inputTruncated && prev.find((x) => x.requestId === r.requestId && !x.inputTruncated)) || r));
      }
      if (activeIdRef.current) void askLogins(activeIdRef.current);
      if (evt.workflow !== undefined && evt.limitWait !== undefined) { setWfRun(evt.workflow); setLimitWait(evt.limitWait); }
      else if (activeIdRef.current) void askRoutes(activeIdRef.current);
    } else if (evt.subtype === "permission_request") {
      // The agent wants to use a sensitive tool → show an approval card (avoid duplicates via requestId).
      setOpenReqs((prev) => [...prev.filter((r) => r.requestId !== evt.requestId), requestOf(evt)]);
    } else if (evt.subtype === "permission_resolved" || evt.subtype === "approval_ruling") {
      setOpenReqs((prev) => prev.filter((r) => r.requestId !== evt.requestId));
    } else if (evt.subtype === LOGIN_SUBTYPE) {
      const card = readLoginCard(evt.card);
      if (card) takeCard(card);
    } else if (evt.subtype === "workflow_run") {
      setWfRun((evt.run as WorkflowRun) ?? null);
    } else if (evt.subtype === "limit_wait") {
      // Run parked at the usage limit, or free again (null).
      setLimitWait((evt.wait as LimitWait) ?? null);
    }
  }

  // "Try now": the user may knowingly try even if the limit still stands. `anyway` additionally releases the credit gate, for
  // EXACTLY THIS one turn: the global setting stays as it is. The strip itself locks its buttons against double clicks while the
  // call runs.
  async function retryLimitNow(anyway = false) {
    const id = activeId;
    if (!id) return;
    try {
      const r = await api<{ ok: boolean; wait: LimitWait | null }>(`/api/chats/${id}/auto-continue/now`, { method: "POST", body: JSON.stringify({ anyway }) });
      if (activeIdRef.current === id) applyLimitWait(r.wait);
    } catch (e) { addErrorTo(id, text(e)); }
  }
  // Another account of the provider that is at its limit, for the whole workspace. What waits goes on by itself then (server runs/
  // account-switch.js), and the stream takes the strip away.
  async function continueWithAccount(account: string) {
    const id = activeId, wait = limitWait;
    if (!id || !wait) return;
    try { await chooseAccount(wsId, wait.provider, account); } catch (e) { addErrorTo(id, text(e)); }
  }
  async function cancelLimitWait() {
    const id = activeId;
    if (!id) return;
    try {
      await api(`/api/chats/${id}/auto-continue`, { method: "DELETE" });
      if (activeIdRef.current === id) setLimitWait(null);
    } catch (e) { addErrorTo(id, text(e)); }
  }

  // Skip the step or abort the workflow. `seen` says which state the human clicked on: if the run stands elsewhere by now, the server
  // refuses (409) and says where, instead of skipping a step nobody saw (at a waiting review a skip counts as its approval).
  async function workflowAction(action: "skip" | "cancel") {
    const id = activeIdRef.current, run = wfRunRef.current;
    if (!id) return;
    const seen = run ? { id: run.id, step: run.step, status: run.status, pending: run.pending, nodeId: run.nodeId } : undefined;
    setWfBusy(true);
    try {
      const r = await api<{ run: WorkflowRun | null }>(`/api/chats/${id}/workflow/${action}`, { method: "POST", body: JSON.stringify({ seen }) });
      if (activeIdRef.current === id) applyWfRun(r.run);
    } catch (e) {
      const now = (e as { run?: WorkflowRun | null }).run;
      if (now !== undefined && activeIdRef.current === id) setWfRun(now);
      addErrorTo(id, text(e));
    } finally {
      if (activeIdRef.current === id) setWfBusy(false);
    }
  }
  const skipWorkflowStep = () => workflowAction("skip");
  const cancelWorkflow = () => workflowAction("cancel");

  // The whole input of an approval the "connected" brought shortened: its card allows nothing before that.
  async function showRequest(requestId: string) {
    const id = activeIdRef.current;
    if (!id) return;
    try {
      const whole = requestOf(await api<ChatEvent>(`/api/chats/${id}/permission-request/${encodeURIComponent(requestId)}`));
      setOpenReqs((prev) => prev.map((r) => (r.requestId === requestId ? whole : r)));
    } catch (e) { addErrorTo(id, text(e)); }
  }

  // Report the decision on an interactive tool approval to the server (remove the card at once). `extras` carries what the card
  // additionally offers: changed input, a refusal reason for the model and the rule to remember for "do not ask again".
  async function decidePermission(
    requestId: string,
    behavior: "allow" | "deny",
    extras?: { updatedInput?: Record<string, unknown>; message?: string; remember?: string },
  ) {
    const id = activeIdRef.current;
    const decided = (on: boolean) => setDeciding((prev) => (on ? [...prev, requestId] : prev.filter((r) => r !== requestId)));
    decided(true);
    // Optimistic: the history card flips at once; the server sends the real decision right afterwards and overwrites it.
    const mine: ApprovalRuling = {
      behavior, reason: extras?.message ?? "", origin: "user", updatedInput: behavior === "allow" ? (extras?.updatedInput ?? null) : null, at: Date.now(),
      ...(behavior === "allow" && extras?.remember ? { remember: extras.remember } : {}),
    };
    setBubbles((prev) => markApprovalDecided(prev, requestId, mine));
    if (!id) return;
    // Only what was assumed here is taken back: a ruling that came from the server in the meantime stands.
    const undo = () => setBubbles((prev) => (prev.some((b) => b.approval?.ruling === mine) ? markApprovalDecided(prev, requestId, null) : prev));
    try {
      const r = await api<{ ok?: boolean }>(`/api/chats/${id}/permission-decision`, { method: "POST", body: JSON.stringify({ requestId, behavior, ...(extras || {}) }) });
      // `ok: false`: the request was no longer open, this decision reached nobody. What was decided instead stands in the rows.
      if (activeIdRef.current !== id) return;
      setOpenReqs((prev) => prev.filter((x) => x.requestId !== requestId));
      decided(false);
      if (r?.ok === false) { undo(); catchUp(id); }
    } catch (e) {
      // Not said whether it arrived. If the server still holds the request, the card is back with its buttons.
      if (activeIdRef.current === id) { undo(); decided(false); }
      addErrorTo(id, text(e));
    }
  }

  return {
    permReqs, openLogins, takeLoginCard, wfRun, wfRunRef, limitWait, wfBusy, wfNow, wfTicking, aroundEvent, leaveAround,
    retryLimitNow, continueWithAccount, cancelLimitWait, skipWorkflowStep, cancelWorkflow, decidePermission, showRequest,
  };
}
