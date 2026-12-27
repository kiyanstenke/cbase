"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Chevron, Hint, Loading, Menu, MenuEntry, Modal, ModalTitle, Overline, Unread, field, ghost, ghostSm, primary, quietDanger } from "@/components/CbKit";
import { PROVIDER, SUBPAGE_LABEL, chooseAccount, deleteWorkspace, loadUnsavedWork, loadWorkspaceDeletion, normUnsavedWork, renameWorkspace, subscribeGlobalEvents, type UnsavedPlace, type UnsavedRepo, type Account, type Provider, type UnsavedWork, type Workspace, type WorkspaceDeletion, type WorkspaceMachine } from "@/lib/api";
import { severalOf, useAccountChoice, useAccounts } from "@/lib/accounts";
import { openCodingChat } from "@/lib/chat-jump";
import { useT } from "@/lib/i18n";
import { showProject } from "@/lib/project-jump";
import { useRead, type Read } from "@/lib/useRead";
import { deletedHere, sayWorkspaceGone } from "@/lib/workspace-gone";

// ── The settings of the open workspace ──────────────────────────────────────
//
// Behind the gear at the bottom of the rail (`SymbolRail` `foot`, app/workspaces/page.tsx): the name, what is in it, which account of a
// provider it works with (only where there are several), and, set apart, its deletion. What has a place of its own (instructions, credentials, context, git access) is not repeated here.
//
// The deletion names what goes with the server's numbers and what holds it up with the way there; the name has to be typed. The files on
// the server go only when that is ticked, and then what exists nowhere else is named first. Both are read again with every change of a chat,
// and nothing is deleted before the newest question is answered; the server compares what was shown once more. `gone`: the workspace is no
// longer in the list — this request got through although its answer was lost, or somebody else deleted it.

type T = ReturnType<typeof useT>;
const one = (n: number | null, single: string, many: string) => (n === 1 ? single : many);
/** A name as it is read on the screen: several blanks are drawn as one. */
const reads = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ");
const sameName = (a: string, b: string) => reads(a) === reads(b);

export function WorkspaceSettings({ workspace, gone, onClose, onRenamed, onDeleted }: {
  workspace: Workspace;
  gone: boolean;
  onClose: () => void;
  onRenamed: (name: string) => void;
  onDeleted: () => void;
}) {
  const t = useT();
  const read = useRead(`workspace-deletion:${workspace.id}`, () => loadWorkspaceDeletion(workspace.id));
  const accounts = useAccounts();
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (gone && !busy) onDeleted(); }, [gone, busy, onDeleted]);
  const close = () => { if (!busy) onClose(); };
  if (deleting) return (
    <Modal onClose={close} width={520} label={t("Delete workspace")}>
      <DeleteWorkspace workspace={workspace} read={read} gone={gone} busy={busy} onBusy={setBusy} onBack={() => setDeleting(false)} onLeave={onClose} onDeleted={onDeleted} />
    </Modal>
  );
  const c = read.value?.counts;
  return (
    <Modal onClose={close} width={440} label={t("Workspace settings")}>
      <ModalTitle>{t("Workspace settings")}</ModalTitle>
      <Name workspace={workspace} onRenamed={onRenamed} />
      <div className="mt-3 min-h-[18px] text-[12px] text-dim" data-workspace-contents>
        {c && [one(c.projects, t("1 project"), t("{n} projects", { n: c.projects ?? "?" })), one(c.chats, t("1 chat"), t("{n} chats", { n: c.chats ?? "?" }))].join(" · ")}
      </div>
      <Unread of={[read, accounts]} name="workspace-contents" />
      <Accounts workspaceId={workspace.id} accounts={accounts} />
      <div className="mt-4 flex items-center justify-between gap-2 border-t border-edge pt-4">
        <button type="button" data-workspace-delete onClick={() => { void read.load(); setDeleting(true); }} className={quietDanger}>{t("Delete workspace")}</button>
        <button type="button" onClick={close} className={ghost}>{t("Close")}</button>
      </div>
    </Modal>
  );
}

/** Which account the work of this workspace uses, one line per provider that has several; without one there is nothing to say. */
function Accounts({ workspaceId, accounts }: { workspaceId: string; accounts: Read<Account[]> }) {
  const t = useT();
  const { choice, read } = useAccountChoice(workspaceId);
  const providers = PROVIDER.filter((p) => severalOf(accounts.value, p).length);
  if (!providers.length || (!choice && !read.reason)) return null;
  return (
    <div className="mt-4" data-workspace-accounts>
      <Overline>{t("Accounts")}</Overline>
      <Unread of={read} name="workspace-accounts" className="px-0" />
      {choice && <div className="divide-y divide-edge border-t border-edge">
        {providers.map((p) => <AccountRow key={p} workspaceId={workspaceId} provider={p} accounts={severalOf(accounts.value, p)} chosen={choice[p]} reread={read.load} />)}
      </div>}
    </div>
  );
}

function AccountRow({ workspaceId, provider, accounts, chosen: stored, reread }: { workspaceId: string; provider: Provider; accounts: Account[]; chosen: string; reread: () => Promise<unknown> }) {
  const t = useT();
  // What was chosen stands at once and until the server says what holds.
  const [way, setWay] = useState<{ to: string } | null>(null);
  const [error, setError] = useState("");
  const chosen = way?.to ?? stored;
  const current = accounts.find((a) => a.id === chosen);
  const out = (a: Account | undefined) => a && !a.connected && <span className="shrink-0 text-[11.5px] text-warn">{t("signed out")}</span>;
  async function choose(id: string) {
    if (way || id === stored) return;
    setWay({ to: id });
    setError("");
    try { await chooseAccount(workspaceId, provider, id); } catch (e) { setError(String((e as Error).message || e)); }
    await reread();
    setWay(null);
  }
  return (
    <div className="py-1.5" data-workspace-account={provider}>
      <div className="flex items-center gap-3">
        <span className="shrink-0 text-[13px]">{SUBPAGE_LABEL[provider]}</span>
        <span className="flex-1" />
        <Menu
          label={t("{provider} account: {name}", { provider: SUBPAGE_LABEL[provider], name: current?.label ?? t("unknown") })}
          width={260} shrinks
          button={{
            className: "flex min-w-0 max-w-full items-center gap-2 rounded-full px-2.5 py-1 text-[12.5px] transition-colors hover:bg-hover aria-expanded:bg-hover",
            data: { "data-account-choice": chosen },
            content: (open) => <><span className="min-w-0 truncate">{current?.label ?? t("unknown")}</span>{out(current)}<span className="shrink-0 text-dim"><Chevron open={open} /></span></>,
          }}
        >
          {accounts.map((a) => <MenuEntry key={a.id} label={a.label} selected={a.id === chosen} disabled={!a.connected || !!way} right={out(a)} data={{ "data-account-option": a.id }} onClick={() => void choose(a.id)} />)}
        </Menu>
      </div>
      {error && <div className="mt-1.5"><Hint tone="danger">{error}</Hint></div>}
    </div>
  );
}

function Name({ workspace, onRenamed }: { workspace: Workspace; onRenamed: (name: string) => void }) {
  const t = useT();
  const [name, setName] = useState(workspace.name);
  const [state, setState] = useState<{ busy: boolean; error: string }>({ busy: false, error: "" });
  const changed = !!name.trim() && name.trim() !== workspace.name;
  // Renamed elsewhere while nothing was typed here: the field follows.
  const before = useRef(workspace.name);
  useEffect(() => {
    const old = before.current;
    before.current = workspace.name;
    setName((now) => (now === old ? workspace.name : now));
  }, [workspace.name]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const next = name.trim();
    if (!changed || state.busy) return;
    setState({ busy: true, error: "" });
    try {
      await renameWorkspace(workspace.id, next);
      setName(next);
      onRenamed(next);
      setState({ busy: false, error: "" });
    } catch (err) {
      setState({ busy: false, error: String((err as Error).message || err) });
    }
  }
  return (
    <form onSubmit={save}>
      <label className="block">
        <Overline>{t("Name")}</Overline>
        <span className="flex gap-2">
          <input data-workspace-name value={name} onChange={(e) => setName(e.target.value)} className={`${field} min-w-0 flex-1`} />
          <button type="submit" disabled={!changed || state.busy} className={`${primary} shrink-0 disabled:opacity-40`}>{t("Save")}</button>
        </span>
      </label>
      {state.error && <div className="mt-2"><Hint tone="danger">{t("Error: {msg}", { msg: state.error })}</Hint></div>}
    </form>
  );
}

/** What goes, one line each; nothing of a kind is no line, a number the server did not send is said as unknown. */
function losses(c: WorkspaceDeletion["counts"], t: T): string[] {
  const line = (n: number | null, single: string, many: string) => (n === 0 ? [] : [one(n, single, many)]);
  return [
    ...line(c.projects, t("1 project"), t("{n} projects", { n: c.projects ?? "?" })),
    ...line(c.chats, t("1 chat"), t("{n} chats", { n: c.chats ?? "?" })).map((s) => (c.archivedChats ? t("{chats}, {n} of them archived", { chats: s, n: c.archivedChats }) : s)),
    ...line(c.scheduledJobs, t("1 scheduled job"), t("{n} scheduled jobs", { n: c.scheduledJobs ?? "?" })),
    ...line(c.workflows, t("1 workflow"), t("{n} workflows", { n: c.workflows ?? "?" })),
    ...line(c.credentials, t("1 credential"), t("{n} credentials", { n: c.credentials ?? "?" })),
    // A server that does not count them has none.
    ...line(c.importedWebsites ?? 0, t("1 imported website"), t("{n} imported websites", { n: c.importedWebsites ?? 0 })),
  ];
}

function DeleteWorkspace({ workspace, read, gone, busy, onBusy, onBack, onLeave, onDeleted }: {
  workspace: Workspace;
  read: ReturnType<typeof useRead<WorkspaceDeletion>>;
  gone: boolean;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onBack: () => void;
  onLeave: () => void;
  onDeleted: () => void;
}) {
  const t = useT();
  const [typed, setTyped] = useState("");
  const [files, setFiles] = useState(false), [trash, setTrash] = useState(false);
  const [error, setError] = useState("");
  const [held, setHeld] = useState(false); // refused because of work: said until that is named above, and not again when it ends
  const d = read.value;
  const named = held && !!d?.running.length;
  useEffect(() => { if (named) { setHeld(false); setError(""); } }, [named]);
  const withFiles = files && !!d?.files.deletable, withCopies = trash && !!d?.machines.some((m) => m.folders.some((x) => x.kind === "copy"));
  const unsaved = useRead(withFiles ? `workspace-unsaved:${workspace.id}` : null, () => loadUnsavedWork(workspace.id));
  const goneNow = useRef(gone);
  goneNow.current = gone;
  // Work begins and ends while the question stands, and commits come with it: what is said here is what holds now. What happens while it
  // is being read counts for one more reading, however much it is.
  const { load } = read, { load: loadFiles } = unsaved, deletes = useRef(false);
  const [checking, setChecking] = useState(false), under = useRef({ way: false, again: false });
  const look = useCallback(async () => {
    const u = under.current;
    if (deletes.current) return;
    u.again = true;
    if (u.way) return;
    u.way = true;
    setChecking(true);
    while (u.again) { u.again = false; await Promise.all([load(), loadFiles()]); }
    u.way = false;
    setChecking(false);
  }, [load, loadFiles]);
  useEffect(() => subscribeGlobalEvents((evt) => { if (evt.type === "run" || evt.type === "chat_updated") void look(); }), [look]);

  const looking = withFiles && unsaved.value === null && !unsaved.reason;
  const ready = !!d && !d.running.length && !looking && !checking && sameName(typed, workspace.name) && !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setError("");
    onBusy(true);
    deletes.current = true;
    deletedHere.add(workspace.id);
    try {
      const { leftBehind, onMachines } = await deleteWorkspace(workspace.id, typed, withFiles ? unsaved.value?.seen ?? null : undefined, withCopies);
      // The event that names it may be missed while the stream reconnects.
      if (leftBehind.length + onMachines.length) sayWorkspaceGone({ workspaceId: workspace.id, name: workspace.name, leftBehind, onMachines });
      onDeleted();
    } catch (err) {
      if (goneNow.current) return onDeleted();
      const f = err as Error & { noAnswer?: boolean; httpStatus?: number; open?: unknown; unsaved?: unknown };
      setHeld(Array.isArray(f.open) && f.open.length > 0);
      // A long deletion outlasts the connection: it goes on, and the list tells when it is done.
      const unanswered = f.noAnswer || (f.httpStatus ?? 0) > 500;
      if (!unanswered) deletedHere.delete(workspace.id);
      setError(unanswered ? t("The server has not answered yet. If the deletion is still running, this window closes when it is done.") : f.message || String(err));
      onBusy(false);
      if (f.unsaved) unsaved.change(normUnsavedWork(f.unsaved)); // something else than was shown: here it is
      deletes.current = false;
      void look();
    }
  }

  if (!d) return (
    <>
      <ModalTitle>{t("Delete “{name}”?", { name: workspace.name })}</ModalTitle>
      {read.reason ? <Unread of={read} name="workspace-deletion" /> : <Loading />}
      <div className="mt-4 flex justify-end"><button type="button" onClick={onBack} className={ghost}>{t("Cancel")}</button></div>
    </>
  );
  const lines = losses(d.counts, t);
  const f = d.files;
  return (
    <form onSubmit={submit} className="space-y-3.5">
      <ModalTitle hint={t("This cannot be undone.")}>{t("Delete “{name}”?", { name: workspace.name })}</ModalTitle>
      <div className="text-[13px]" data-workspace-losses>
        {lines.length ? <><Overline>{t("Deleted for good")}</Overline><ul className="space-y-0.5">{lines.map((s) => <li key={s}>{s}</li>)}</ul></> : <span className="text-dim">{t("There is nothing in it yet.")}</span>}
      </div>

      {d.running.length > 0 && (
        <div className="rounded-xl bg-warn/10 px-3 py-2.5 text-[12.5px]" data-workspace-running>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-medium text-warn">{t("This has to end first")}</span>
            <button type="button" onClick={() => void read.again()} className={ghostSm}>{t("Check again")}</button>
          </div>
          <ul className="space-y-1.5">
            {d.running.map((r, i) => (
              <li key={`${r.chatId}:${r.projectId}:${r.reason}:${i}`} className="min-w-0">
                <button
                  type="button"
                  disabled={!r.chatId && !r.projectId}
                  data-running={r.chatId ?? r.projectId ?? ""}
                  onClick={() => {
                    onLeave();
                    if (r.chatId) openCodingChat(r.chatId, workspace.id);
                    else if (r.projectId) showProject({ workspaceId: workspace.id, projectId: r.projectId, subitem: "instances" }, {});
                  }}
                  className="max-w-full truncate text-left font-medium enabled:underline enabled:decoration-dim/50 enabled:underline-offset-2 enabled:hover:decoration-current"
                >
                  {(r.chatId ? r.chatTitle || t("New chat") : r.projectName) || t("Workspace")}
                </button>
                <div className="text-[12px] text-dim [overflow-wrap:anywhere]">{r.chatId && r.projectName ? `${r.projectName} · ` : ""}{r.text}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.stops.length + d.terminals > 0 && (
        <div className="text-[13px]" data-workspace-stops>
          <Overline>{t("Stopped with it")}</Overline>
          <ul className="space-y-0.5 [overflow-wrap:anywhere]">
            {d.stops.map((s, i) => <li key={`${s.chatId}:${s.reason}:${i}`}>{s.chatTitle || t("New chat")}<span className="text-dim">{" · "}{s.text}</span></li>)}
            {d.terminals > 0 && <li>{one(d.terminals, t("1 terminal"), t("{n} terminals", { n: d.terminals }))}</li>}
          </ul>
        </div>
      )}
      {d.copies.length > 0 && (
        <Hint tone="warn">{t("Copies of the stack are cleared away first: {names}. Delete again after that.", { names: d.copies.map((k) => `${k.projectName} · ${k.name}`).join(", ") })}</Hint>
      )}

      {d.machines.length > 0 && <OnMachines machines={d.machines} trash={withCopies} onTrash={setTrash} busy={busy} />}

      {(f.exists || f.containers || !f.deletable) && (
        <div data-workspace-files>
          <label className={`flex items-start gap-2 text-[13px] ${f.deletable ? "cursor-pointer" : "text-dim"}`}>
            <input type="checkbox" checked={withFiles} disabled={!f.deletable || busy} onChange={(e) => setFiles(e.target.checked)} className="mt-[3px] h-3.5 w-3.5 shrink-0 accent-accent" />
            <span>{t("Also delete the files on the server")}</span>
          </label>
          <div className="mt-1 space-y-2 pl-[22px] text-[12px] leading-relaxed text-dim [overflow-wrap:anywhere]">
            {!withFiles && (
              <p>
                {f.deletable ? (f.containers ? t("Otherwise the project code and the volumes of the project containers stay on the server.") : t("Otherwise the project code stays on the server.")) : f.reason}
                {f.exists && f.path && <span className="block font-mono text-[11px]">{f.path}</span>}
              </p>
            )}
            {withFiles && (looking ? <p>{t("Looking for commits and changes that exist only here…")}</p> : <Unread of={unsaved} name="workspace-unsaved" className="px-0!" />)}
            {withFiles && unsaved.value && <OnlyHere work={unsaved.value} workspace={workspace.name} />}
            {withFiles && f.outside.length > 0 && <p>{t("These projects lie elsewhere, their files stay: {names}", { names: f.outside.map((p) => p.name).join(", ") })}</p>}
          </div>
        </div>
      )}

      <label className="block">
        {/* No overline: capitals would show another name than the one to type. */}
        <span className="mb-1.5 block text-[12.5px] text-dim [overflow-wrap:anywhere]">{t("Type “{name}” to confirm", { name: workspace.name })}</span>
        <input data-workspace-confirm value={typed} onChange={(e) => setTyped(e.target.value)} disabled={busy} autoComplete="off" spellCheck={false} className={`${field} w-full`} />
      </label>
      {error && <div data-workspace-refused><Hint tone="danger">{error}</Hint></div>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onBack} disabled={busy} className={`${ghost} disabled:opacity-40`}>{t("Cancel")}</button>
        <button type="submit" disabled={!ready} data-workspace-delete-now className={`${primary} bg-danger! disabled:opacity-40`}>
          {busy ? t("Deleting…") : checking && withFiles ? t("Checking…") : withFiles ? t("Delete with files") : t("Delete workspace")}
        </button>
      </div>
    </form>
  );
}

/** What the workspace has on the connected machines: it stays there, and nobody here can bring it back afterwards. The copies cbase made go to the trash
 *  there if that is ticked, never a folder of the person; what that means is said at the tick before it is set. */
function OnMachines({ machines, trash, onTrash, busy }: { machines: WorkspaceMachine[]; trash: boolean; onTrash: (on: boolean) => void; busy: boolean }) {
  const t = useT();
  const copies = machines.flatMap((m) => m.folders.filter((x) => x.kind === "copy").map((x) => ({ ...x, on: m })));
  const named = (some: typeof copies) => [...new Set(some.map((x) => `${x.projectName || t("Workspace")} (${x.on.name})`))].join(", ");
  const unfetched = copies.filter((x) => x.unfetched), data = [...new Set(copies.flatMap((x) => x.data))].join(", "), away = [...new Set(copies.filter((x) => !x.on.connected).map((x) => x.on.name))].join(", ");
  const holding = machines.filter((m) => m.folders.length), allowed = machines.filter((m) => m.allowed).map((m) => m.name).join(", ");
  return (
    <div className="text-[13px]" data-workspace-machines>
      {holding.length > 0 && <Overline>{trash ? t("On your machines") : t("Stays on your machines")}</Overline>}
      {holding.map((m) => (
        <div key={m.id} className="mb-1.5">
          <div>{m.name}{!m.connected && <span className="text-dim">{" · "}{t("not connected")}</span>}</div>
          <ul className="space-y-0.5 text-[12px] text-dim [overflow-wrap:anywhere]">
            {m.folders.map((x, i) => (
              <li key={`${x.root}:${i}`}>
                {x.kind === "folder" ? t("Your own folder") : x.projectName || t("Workspace")}
                {": "}{x.root ? <span className="font-mono text-[11px]">{x.root}</span> : t("a copy that is not finished")}
                {x.unfetched && <span className="text-warn">{" · "}{t("with work that is not on the server")}</span>}
                {x.data.length > 0 && <span>{" · "}{t("with databases in Docker: {names}", { names: x.data.join(", ") })}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-[12px] leading-relaxed text-dim">
        {holding.length > 0 && (trash ? t("Your own folders stay as they are. cbase can no longer open or fetch anything there afterwards.") : t("Nothing is deleted there. cbase can no longer open these folders or fetch from them afterwards."))}
        {holding.length > 0 && allowed && " "}
        {allowed && t("The permission to work for this workspace ends on: {names}", { names: allowed })}
      </p>
      {copies.length > 0 && (
        <div className="mt-2" data-workspace-trash>
          <label className="flex cursor-pointer items-start gap-2">
            <input type="checkbox" checked={trash} disabled={busy} onChange={(e) => onTrash(e.target.checked)} className="mt-[3px] h-3.5 w-3.5 shrink-0 accent-accent" />
            <span>{t("Move the copies on your machines to the trash there")}</span>
          </label>
          <div className="mt-1 space-y-1 pl-[22px] text-[12px] leading-relaxed text-dim [overflow-wrap:anywhere]">
            {unfetched.length > 0 && <p className="text-warn">{t("With work in them that is not on the server: {names}", { names: named(unfetched) })}</p>}
            {data && <p className="text-warn">{t("Their databases in Docker are deleted, they do not go to the trash: {names}", { names: data })}</p>}
            {away && <p>{t("Not connected, it happens at the next contact: {names}", { names: away })}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/** What exists nowhere else, per repo, and what lies beside the repos. What could not be read is said, never left out; that nothing is lost is
 *  said only where a repo was read, and only of what git tracks: dependencies and build output it ignores are not named. */
function OnlyHere({ work, workspace }: { work: UnsavedWork; workspace: string }) {
  const t = useT();
  const rows: { key: string; name: string; text: string }[] = [];
  const few = (names: string[]) => (names.length > 5 ? t("{names} and {n} more", { names: names.slice(0, 5).join(", "), n: names.length - 5 }) : names.join(", "));
  const ofRepo = (key: string, name: string, r: UnsavedRepo) => {
    const text = [
      r.commits ? (r.remote === false ? one(r.commits, t("1 commit, no remote"), t("{n} commits, no remote", { n: r.commits })) : one(r.commits, t("1 commit not pushed"), t("{n} commits not pushed", { n: r.commits }))) : "",
      r.changes ? one(r.changes, t("1 changed file"), t("{n} changed files", { n: r.changes })) : "",
      r.stashes ? one(r.stashes, t("1 stash"), t("{n} stashes", { n: r.stashes })) : "",
      r.ignored?.length ? t("ignored by git: {names}", { names: few(r.ignored) }) : "",
      r.commits === null || r.changes === null || r.stashes === null || r.ignored === null ? t("not everything could be checked") : "",
    ].filter(Boolean).join(", ");
    if (text) rows.push({ key: `${key}:${r.path}`, name, text });
  };
  const ofLoose = (key: string, name: string, p: UnsavedPlace) => {
    if (p.unreadable || p.loose === null || p.closed === null) return void rows.push({ key, name, text: p.unreadable ? t("could not be checked") : t("not everything could be checked") });
    const text = [
      p.loose.length ? t("{names} (not under version control)", { names: few(p.loose) }) : "",
      p.closed.length ? t("could not be read: {names}", { names: few(p.closed) }) : "",
    ].filter(Boolean).join(", ");
    if (text) rows.push({ key, name, text });
  };
  for (const p of work.projects) {
    if (p.missing) continue;
    for (const r of p.repos) ofRepo(p.projectId, r.path ? `${p.projectName} · ${r.path}` : p.projectName, r);
    ofLoose(p.projectId, p.projectName, p);
  }
  for (const r of work.beside.repos) ofRepo("", r.path || workspace, r);
  ofLoose("", t("Beside the projects"), work.beside);
  if (!rows.length) {
    const read = [work.beside, ...work.projects].some((p) => p.repos.length);
    return <p data-only-here="none">{read ? t("Everything git tracks is committed and pushed.") : t("There is nothing in the folder.")}</p>;
  }
  return (
    <div className="rounded-xl bg-danger/10 px-3 py-2 text-danger" data-only-here="some">
      <div className="font-medium">{t("Only here, lost with the files:")}</div>
      <ul className="mt-0.5 space-y-0.5">
        {rows.map((r) => <li key={r.key}><span className="font-medium">{r.name}</span>{": "}{r.text}</li>)}
      </ul>
    </div>
  );
}
