"use client";

// One connected machine: its state, its name and places, what may work on it, what is there, the folders of the chats, the phones, the log, and the
// two ways to end it. What restricts goes from here at once. What extends is only wished for here (AllowMachine.tsx); the page then says where
// it is confirmed, and never calls it allowed before the machine has.
import { useState } from "react";
import { BackButton, Hint, Modal, ModalTitle, Spinner, Toggle, Unread, field, ghost, ghostSm, quietDangerSm, select } from "@/components/CbKit";
import { AuthLoginConsole } from "@/components/AuthLoginConsole";
import { AllowMachine, putGrant } from "@/components/machines/AllowMachine";
import { RemoveMachine, StopMachine, TakeAway } from "@/components/machines/MachineEnds";
import { Command, StateWord, Stayed } from "@/components/machines/parts";
import { useConfirm } from "@/components/Prompts";
import { Group, Row } from "@/components/settings/SettingsKit";
import { api, errorFields, type Workspace } from "@/lib/api";
import { MAX_CHATS, cancelSetup, changeMachine, measureMachine, removeApprover, removeCopy, setupOnMachine, signInPath, takeTrustBack, type GrantWish, type MachineChange, type MachineCopy, type OwnMachine, type PlaceMachine, type SignIn } from "@/lib/api/machines";
import { dateLocale, useT } from "@/lib/i18n";
import { chatsWithout, confirmText, grantTree, grantsWith, momentText, permissionText, platformText, refusalText, signInEnds, startAgainText, type GrantNode, type GrantState } from "@/lib/machines";
import { copiesNow, machineChanged, readCopies, readMachinesAgain } from "@/lib/machines-store";
import { fmtBytes } from "@/lib/services-status";
import { shellMachine, shellMachineCan } from "@/lib/shell-bridge";
import { told } from "@/lib/told";
import { useRead } from "@/lib/useRead";

type Sheet = { kind: "allow"; wish: GrantWish } | { kind: "take"; wish: GrantWish; chats: { id: string; title: string }[] | null; reason: string } | { kind: "stop" | "remove" | "phone" };

export function MachineDetail({ machine, here, copies, copiesReason = "", isThis, onBack }: { machine: OwnMachine; here: PlaceMachine | null; copies: MachineCopy[] | null; copiesReason?: string; isThis: boolean; onBack: () => void }) {
  const t = useT();
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const known = machine.approvers.filter((a) => a.known);
  const phone = known.length > 0;
  const name = machine.name;
  const when = (ms: number) => momentText(ms, Date.now(), dateLocale());
  /** A click that changes something at the gateway: its refusal stands on top of the page. */
  const atGateway = <A extends unknown[]>(work: (...args: A) => Promise<unknown>) => async (...args: A): Promise<boolean> => {
    setError("");
    try { await work(...args); return true; } catch (e) { setError(refusalText(e, t)); return false; }
  };
  /** A change of name or places; what somebody else changed meanwhile stands first, then the same change once more. */
  const change = atGateway(async (part: Omit<MachineChange, "rev">) => {
    const go = (rev: number) => changeMachine(machine.id, { rev, ...part });
    try { machineChanged(await go(machine.rev)); } catch (e) {
      const now = (e as { machine?: OwnMachine }).machine;
      if (errorFields(e).code !== "REV" || !now) throw e;
      machineChanged(await go(now.rev));
    }
  });
  const onShell = (action: "start" | "phone") => told(async () => { setError(""); await shellMachine(window, action); await readMachinesAgain(); }, setError);
  return (
    <div className="space-y-5" data-machine={machine.id}>
      <div className="flex min-w-0 items-center gap-3">
        <BackButton label={t("Your machines")} onClick={onBack} />
        <span className="ml-auto"><StateWord machine={machine} /></span>
      </div>
      {error && <Hint tone="danger">{error}</Hint>}
      {machine.state === "stopped" && (
        <Hint tone="warn">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2" data-machine-stopped>
            <span className="min-w-0 flex-1 basis-60">
              {t("Everything on {name} is stopped.", { name })}{" "}
              {!machine.stopId ? t("{name} has not heard of it yet.", { name }) : machine.startApproved ? confirmText({ name, phone, approved: true }, t) : `${startAgainText({ name, phone }, t)}.`}
            </span>
            {isThis && shellMachineCan(window, "start") && <button type="button" className={ghostSm} onClick={() => void onShell("start")()} data-machine-start>{t("Start again …")}</button>}
          </span>
        </Hint>
      )}
      <Group>
        <NameRow key={name} name={name} onName={(v) => change({ name: v })} />
        <Row title={t("Chats at the same time")} hint={here ? t("{used} of {max} in use", { used: here.slots.used, max: machine.maxChats }) : undefined}>
          <select className={select} value={machine.maxChats} onChange={(e) => void change({ maxChats: Number(e.target.value) })} aria-label={t("Chats at the same time")} data-machine-places>
            {Array.from({ length: MAX_CHATS }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Row>
        <Row title={t("System")}><span className="min-w-0 text-right text-[12.5px] text-dim">{platformText(machine.platform)}{machine.version && ` · ${t("Service {version}", { version: machine.version })}`}</span></Row>
        {here && here.can.length > 0 && !here.can.includes("hardware-key") && (
          <Row title={t("Its key")} hint={t("Lies in a file on {name}. Whoever copies the folder of the service can appear as this machine.", { name })}><span data-machine-key-copyable className="text-[12.5px] text-warn">{t("can be copied")}</span></Row>
        )}
        {!machine.connected && <Row title={t("Last seen")}><span className="text-[12.5px] text-dim">{when(machine.lastSeenAt)}</span></Row>}
      </Group>
      <Grants machine={machine} onSheet={setSheet} />
      {here && <Checks machine={machine} here={here} isThis={isThis} />}
      <Unread of={{ value: copies, reason: copiesReason, again: () => void readCopies() }} name="machine-copies" className="px-0" />
      <Copies copies={copies} name={name} />
      <Group title={t("iPhones that may confirm")}>
        {machine.approvers.map((a) => (
          <Row key={a.id} title={a.name} hint={a.known ? undefined : t("{name} has not taken it up yet.", { name })}>
            <button type="button" className={quietDangerSm} data-machine-approver={a.id}
              onClick={() => void atGateway(async () => { await removeApprover(machine.id, a.id); await readMachinesAgain(); })()}>{t("Remove")}</button>
          </Row>
        ))}
        <Row title={<span className="text-dim">{machine.approvers.length ? t("Another iPhone") : t("None yet.")}</span>}>
          <button type="button" className={ghostSm} onClick={() => (isThis && shellMachineCan(window, "phone") ? void onShell("phone")() : setSheet({ kind: "phone" }))} data-machine-phone>{t("Add iPhone …")}</button>
        </Row>
      </Group>
      <Group title={t("Log")}>
        <Row title={machine.log ? t("{n} entries", { n: machine.log.count.toLocaleString(dateLocale()) }) : t("Nothing yet")} hint={machine.log ? t("Last heard of {time}", { time: when(machine.log.at) }) : undefined}
          info={t("What ran there stands in a log on {name} itself. The server only knows its length and last line, so it notices when somebody changes it: tamper-evident, not tamper-proof. Read it there with: cbase-machine log", { name })}>
          {machine.log?.brokenAt && <span className="text-[12px] text-danger" data-machine-log-broken>{t("changed or cut, noticed {time}", { time: when(machine.log.brokenAt) })}</span>}
        </Row>
      </Group>
      <Group>
        <Row title={t("Stop everything on {name}", { name })} hint={startAgainText({ name, phone }, t)} folds>
          <button type="button" className={quietDangerSm} onClick={() => setSheet({ kind: "stop" })} data-machine-stop>{t("Stop##halt")}</button>
        </Row>
        <Row title={t("Remove {name}", { name })} hint={t("Its chats go on on the server.")} folds>
          <button type="button" className={quietDangerSm} onClick={() => setSheet({ kind: "remove" })} data-machine-remove>{t("Remove …")}</button>
        </Row>
      </Group>
      {sheet?.kind === "allow" && <AllowMachine machine={machine} wishes={[sheet.wish]} onClose={() => setSheet(null)} />}
      {sheet?.kind === "take" && <TakeAway machine={machine} wish={sheet.wish} chats={sheet.chats} reason={sheet.reason} onClose={() => setSheet(null)} />}
      {sheet?.kind === "stop" && <StopMachine machine={machine} onClose={() => setSheet(null)} />}
      {sheet?.kind === "remove" && <RemoveMachine machine={machine} onClose={() => setSheet(null)} onGone={onBack} />}
      {sheet?.kind === "phone" && (
        <Modal onClose={() => setSheet(null)} width={440} label={t("Add iPhone …")} z="z-[70]">
          <ModalTitle hint={t("Then scan the code it shows with the cbase app on the iPhone. The code never goes through the server.")}>{t("Run this on {name}", { name })}</ModalTitle>
          <Command text="cbase-machine phone" />
          <div className="mt-5 flex justify-end"><button type="button" className={ghost} onClick={() => setSheet(null)}>{t("Close")}</button></div>
        </Modal>
      )}
    </div>
  );
}

function NameRow({ name, onName }: { name: string; onName: (name: string) => Promise<boolean> }) {
  const t = useT();
  const [text, setText] = useState(name);
  const save = async () => {
    const v = text.trim();
    if (!v || v === name) { setText(name); return; }
    if (!(await onName(v))) setText(name);
  };
  return (
    <Row title={t("Name")}>
      <input value={text} maxLength={40} onChange={(e) => setText(e.target.value)} onBlur={() => void save()} aria-label={t("Name")}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} className={`${field} w-[min(220px,45vw)] text-right`} data-machine-name />
    </Row>
  );
}

// ── Permissions ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

function Grants({ machine, onSheet }: { machine: OwnMachine; onSheet: (s: Sheet) => void }) {
  const t = useT();
  const read = useRead<Workspace[]>("machine-workspaces", () => api<Workspace[]>("/api/workspaces"));
  const [error, setError] = useState("");
  const { tree, rest } = grantTree(read.value ?? [], machine.grants);
  const known = { name: machine.name, phone: machine.approvers.some((a) => a.known) };
  const say = (s: GrantState) => (s === "off" ? "" : s === "on" ? t("confirmed") : confirmText({ ...known, approved: s === "approved" }, t));
  const flip = (n: GrantNode) => {
    const wish = { kind: n.kind, ref: n.ref, name: n.name };
    if (n.state === "off") { onSheet({ kind: "allow", wish }); return; }
    void (async () => {
      setError("");
      // Only what the machine has confirmed can cover a chat; who works there is asked for this question.
      if (n.state === "on") {
        const { copies, reason } = await copiesNow(machine.id);
        const chats = copies && chatsWithout(copies, machine.id, machine.grants, grantsWith(machine.grants, wish, false));
        if (!chats || chats.length) { onSheet({ kind: "take", wish, chats, reason }); return; }
      }
      try { await putGrant(machine, wish, false); } catch (e) { setError(refusalText(e, t)); }
    })();
  };
  const row = (n: GrantNode, { covered = false, below = false } = {}) => (
    <div key={`${n.kind} ${n.ref}`} className={`flex min-w-0 items-center gap-3 py-2 pr-3.5 ${below ? "pl-8" : "pl-3.5"}`} data-machine-grant={`${n.kind}:${n.ref}`} data-machine-grant-state={n.state}>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[13px] ${below ? "" : "font-medium"}`}>{n.name}</span>
        {!covered && say(n.state) && <span className={`block text-[11.5px] leading-snug ${n.state === "on" ? "text-dim" : "text-warn"}`}>{say(n.state)}</span>}
      </span>
      {covered ? <span className="shrink-0 text-[11.5px] text-dim">{t("with its workspace")}</span>
        : <Toggle on={n.state !== "off"} onClick={() => flip(n)} title={n.state === "off" ? t("Allow {project} on {name}", { project: n.name, name: machine.name }) : t("No longer allow {project} on {name}", { project: n.name, name: machine.name })} />}
    </div>
  );
  return (
    <Group title={t("What may work there")} hint={t("Runs without asking, as you: it can read and change what you can.")}>
      {error && <Row title={<span className="text-danger">{error}</span>} />}
      <Unread of={read} name="machine-workspaces" className="px-3.5" />
      {read.value && tree.map((w) => (
        <div key={w.ref} className="divide-y divide-edge/60">
          {row(w)}
          {w.projects.map((p) => row(p, { covered: p.covered, below: true }))}
        </div>
      ))}
      {read.value && rest.map((n) => row({ ...n, name: t("{name} (no longer there)", { name: n.name }) }))}
    </Group>
  );
}

// ── What is there ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const CLIS = [["claude", "Claude Code"], ["codex", "Codex"]] as const;

function Checks({ machine, here, isThis }: { machine: OwnMachine; here: PlaceMachine; isThis: boolean }) {
  const t = useT();
  const [error, setError] = useState("");
  const [measuring, setMeasuring] = useState(false);
  const [signing, setSigning] = useState<(typeof CLIS)[number][0] | null>(null);
  const c = here.checks;
  const measure = async () => {
    setMeasuring(true);
    await told(async () => { setError(""); await measureMachine(machine.id); await readMachinesAgain(); }, setError)();
    setMeasuring(false);
  };
  const setup = (what: "claude" | "codex" | "lsp") => told(async () => { setError(""); await setupOnMachine(machine.id, { what }); await readMachinesAgain(); }, setError);
  const may = machine.connected && machine.state === "ok";
  const setupButton = (what: "claude" | "codex" | "lsp", bytes: number | null | undefined) => (here.setup?.state === "running" && here.setup.what === what
    ? <span className="flex items-center gap-2 text-[12px] text-dim" data-machine-setup-running={what}><Spinner />{t("Being loaded …")}<button type="button" className={ghostSm} onClick={() => void told(async () => { setError(""); await cancelSetup(machine.id); await readMachinesAgain(); }, setError)()} data-machine-setup-cancel>{t("Cancel")}</button></span>
    : <button type="button" className={ghostSm} disabled={!may || here.setup?.state === "running"} onClick={() => void setup(what)()} data-machine-setup={what}>{bytes ? t("Load ({size})", { size: fmtBytes(bytes) }) : t("Load##setup")}</button>);
  const end = (s: SignIn) => (s.endsAt ? new Date(s.endsAt).toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" }) : "");
  const failed = here.setup?.state === "failed" ? here.setup : null;
  const missing = (c?.tools ?? []).filter((x) => !x.found).map((x) => x.name);
  return (
    <Group title={t("What is there")}>
      {error && <Row title={<span className="text-danger">{error}</span>} />}
      {failed && <Row title={<span className="text-danger" data-machine-setup-failed>{t("{what} could not be loaded: {error}", { what: failed.what === "lsp" ? t("Language servers") : CLIS.find(([id]) => id === failed.what)![1], error: failed.error })}</span>} />}
      {CLIS.map(([id, label]) => {
        const s = c?.cli?.[id];
        if (!s) return null;
        const word = !s.version ? t("not loaded yet") : s.signedIn ? [s.account || t("signed in"), end(s) && t("until {date}", { date: end(s) })].filter(Boolean).join(" · ") : s.signedIn === false ? t("not signed in there") : t("nobody could be asked");
        const soon = Boolean(s.version) && signInEnds(s, Date.now()) !== null;
        return (
          <Row key={id} title={label} hint={soon ? <span className="text-warn" data-machine-signin-ends={id}>{word}. {t("Sign in again before that, or no turn begins there any more.")}</span> : word}>
            <span data-machine-cli={id}>{!s.version ? setupButton(id, s.bytes) : (!s.signedIn || soon) && <button type="button" className={ghostSm} disabled={!may} onClick={() => setSigning(id)} data-machine-signin={id}>{t("Sign in")}</button>}</span>
          </Row>
        );
      })}
      {signing && (
        <div className="p-3.5" data-machine-signin-open>
          <AuthLoginConsole key={signing} connectPath={signInPath(machine.id)} connectBody={{ provider: signing, ...(isThis ? {} : { remote: true }) }} title={signing === "claude" ? "Claude sign-in" : "Codex sign-in"} elsewhere onExit={() => { setSigning(null); void measure(); }} />
          <div className="mt-2 flex justify-end"><button type="button" className={ghostSm} onClick={() => setSigning(null)}>{t("Cancel")}</button></div>
        </div>
      )}
      {c?.cli?.lsp && <Row title={t("Language servers")} hint={c.cli.lsp.installed ? t("for the editor") : t("not loaded yet")}>{!c.cli.lsp.installed && setupButton("lsp", c.cli.lsp.download ?? c.cli.lsp.bytes)}</Row>}
      {c && <Row title="Docker" hint={!c.docker ? t("not found. Services in containers cannot run there.") : c.docker.running ? t("runs##docker") : t("installed, but not running")} />}
      {missing.length > 0 && <Row title={t("Not found")} hint={missing.join(", ")} />}
      {(c?.permissions ?? []).filter((p) => p.state !== "ok").map((p) => (
        <Row key={p.id} title={permissionText(p.id, t)} hint={p.state === "denied" ? t("The system refuses it to cbase.") : t("The system has not been asked yet.")} />
      ))}
      <Row title={c?.disk ? t("{size} free", { size: fmtBytes(c.disk.freeBytes) }) : t("Not measured yet.")}>
        <button type="button" className={ghostSm} disabled={!may || measuring} onClick={() => void measure()} data-machine-check>{measuring ? <Spinner /> : t("Check again")}</button>
      </Row>
    </Group>
  );
}

// ── Folders of the chats ────────────────────────────────────────────────────────────────────────────────────────────────────

function Copies({ copies, name }: { copies: MachineCopy[] | null; name: string }) {
  const t = useT();
  const question = useConfirm();
  const [error, setError] = useState("");
  if (!copies?.length) return null;
  const remove = told(async (c: MachineCopy) => {
    setError("");
    if (c.kind === "copy" && !(await question(t("Its folder on {name} goes to the trash there.", { name }), { title: t("Remove this copy?"), ok: t("Remove"), danger: true }))) return;
    try { await removeCopy(c.id, { force: false }); } catch (e) {
      const f = errorFields(e);
      if (f.code !== "NOT_FETCHED") throw e;
      if (!(await question(`${f.text} ${t("Without it, that work is only in the trash on {name}.", { name })}`, { title: t("Remove it anyway?"), ok: t("Remove"), danger: true }))) return;
      await removeCopy(c.id, { force: true });
    }
    await readMachinesAgain();
  }, setError);
  const distrust = told(async (c: MachineCopy) => { setError(""); await takeTrustBack(c.id); await readMachinesAgain(); }, setError);
  return (
    <Group title={t("Folders of chats")}>
      {error && <Row title={<span className="text-danger">{error}</span>} />}
      {copies.map((c) => (
        <Row key={c.id} folds title={<><span className="block font-mono text-[12px] [overflow-wrap:anywhere]">{c.root}</span><Stayed title={t("Did not go along")} notes={c.notes} name={name} /><Stayed title={t("Did not come back")} notes={c.missed} name={name} /></>}
          hint={[c.chats.map((x) => x.title || t("New chat")).join(", ") || t("no chat works there"), c.size ? fmtBytes(c.size) : "", c.kind === "copy" ? (c.fetchedAt ? t("fetched {time}", { time: momentText(c.fetchedAt, Date.now(), dateLocale()) }) : t("not fetched yet")) : ""].filter(Boolean).join(" · ")}>
          {c.trust === "yes" && <button type="button" className={ghostSm} title={t("Language servers no longer run in it until you trust it again.")} onClick={() => void distrust(c)} data-machine-copy-distrust={c.id}>{t("Stop trusting")}</button>}
          {c.chats.length === 0 && <button type="button" className={quietDangerSm} onClick={() => void remove(c)} data-machine-copy-remove={c.id}>{c.kind === "copy" ? t("Remove …") : t("Forget")}</button>}
        </Row>
      ))}
    </Group>
  );
}
