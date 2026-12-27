// A list that could not be read is not an empty one: "No entries yet. Create the first one" over a full list, a count of 0, a select
// without the stored value. The web client has ONE way to read a list or a value: `useRead` (src/lib/useRead.ts) holds `null` until it was
// read and keeps the reason, `<Unread>` (CbKit) says it with "Try again". Here every read of the client is followed into the state it
// fills (lib/unread-lists-web.mjs through the TypeScript checker). How the pages behave is measured in unread-panes.test.mjs.
//
// What may stay as it is stands below with its reason. A new entry needs one: "it claims nothing", "its own state says it".
// An entry that no longer applies is red.
//
// Run:  node --test web/test/unread-lists.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unreadLists } from "./lib/unread-lists-web.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const OWN_STATE = "a state of its own tells loading, error and loaded apart, and the page says each";
const BESIDE = "kept beside a list that tells its own failure; alone it claims nothing";
const LATER = "asked again by itself, and until then it shows nothing and claims nothing";
const ON_PURPOSE = {
  "app/apps/page.tsx:AppsPage:conflicts": "a warning that is not there claims nothing; asked again every few seconds",
  "app/apps/page.tsx:AppsPage:projects": "its reason is kept in `reasons`, the page says it",
  "app/apps/page.tsx:AppsPage:resources": "without a measurement the state of a stack is \"unknown\"; asked again every 15 s",
  "app/apps/page.tsx:AppsPage:workspacesRead": "its reason is kept in `reasons`, the page says it",
  "app/workspaces/page.tsx:WorkspacesPage:portConflicts": "a warning that is not there claims nothing",
  "components/BrowserNative.tsx:BrowserNative:projects": "only the names for a choice that stands without them",
  "components/CodeArea.tsx:CodeAreaProject:field": OWN_STATE,
  "components/ServiceToasts.tsx:ServiceToasts:toasts": LATER,
  "components/chat/AgendaPanel.tsx:useProofs:byKey": "a mark on a row that is not there claims nothing",
  "components/chat/ChatComposer.tsx:ChatComposer:mentionItems": "suggestions while typing: without any the list stays closed",
  "components/chat/chatArchive.ts:useArchive:meta": "the bar over an archived chat; the chat's own reading says what is wrong",
  "components/chat/chatAround.ts:useAround:openLogins": "asked again with every connection of the chat; without it no card stands above the field, and nothing says there is none",
  "components/chat/chatDynTree.ts:useDynTree:dynTree": OWN_STATE,
  "components/chat/chatGraphRuns.ts:useGraphRuns:graphRuns": OWN_STATE,
  "components/code/Breadcrumbs.tsx:CrumbsSheet:on": BESIDE,
  "components/code/DiffTab.tsx:MultiFileDiff:closed": BESIDE,
  "components/code/DiffTab.tsx:MultiFileDiff:list": "only the commit's head line may be missing; the files say their failure",
  "components/machines/MachineServices.tsx:MachineServiceList:list": LATER,
  "components/machines/MoveChat.tsx:MoveToMachine:chosen": "its reason is kept in `unread`, and the sheet says what goes along without a choice",
  "components/pills/ActiveRunsPill.tsx:ActiveRunsPill:view": LATER,
  "components/pills/AgentBrowsersPill.tsx:AgentBrowsersPill:browsers": LATER,
  "components/pills/ServicesPill.tsx:ServicesPill:all": LATER,
  "components/pills/ServicesPill.tsx:ServicesPill:workspaces": "only the names of the groups",
  "components/projects/CloneForm.tsx:useGitAccesses:list": OWN_STATE,
  "components/projects/LayoutPage.tsx:LayoutPage:info": OWN_STATE,
  "components/projects/LayoutPage.tsx:LayoutPage:node": OWN_STATE,
  "components/projects/LayoutPage.tsx:LayoutPage:truncated": OWN_STATE,
  "components/settings/AgentHooksSettings.tsx:TtsSettings:voices": "asked for by a button that says its failure; without the list the field takes an id",
  "components/settings/BrowserSettings.tsx:BrowserSettings:projects": "only the names, the row stands without them",
  "components/settings/ProviderSettings.tsx:ProviderSettings:data": "the account and the key beside it say \"state unknown\"",
  "components/settings/UsageOverview.tsx:UsageOverview:consumption": OWN_STATE,
  "components/settings/UsageSubscription.tsx:UsageSubscription:known": BESIDE,
  "components/settings/UsageSubscription.tsx:Limits:limits": OWN_STATE,
  "components/workflow/WorkflowEditor.tsx:WorkflowEditor:flow": "a refresh after a test, the workflow stands",
  "lib/gateway.tsx:GatewayGate:info": "without the gateway's answer the app runs as a local one",
};

// ── Each shape on a small sample: found, and the good ones not ──
const file = (rel) => path.join(web, "src", rel);
const SAMPLE = `
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Unread } from "@/components/CbKit";
import { useRead } from "@/lib/useRead";
type Row = { id: string };
export function StartsEmpty() { const [list, setList] = useState<Row[]>([]); const [, setE] = useState(""); useEffect(() => { api<Row[]>("/api/x").then(setList).catch((e) => setE(String(e))); }, []); return <p>{list.length}</p>; }
export function StartsAtZero() { const [n, setN] = useState(0); const [, setE] = useState(""); useEffect(() => { (async () => { try { const l = await api<Row[]>("/api/x"); setN(l.length); } catch (e) { setE(String(e)); } })(); }, []); return <p>{n}</p>; }
export function BecomesEmpty() { const [list, setList] = useState<Row[] | null>(null); useEffect(() => { api<Row[]>("/api/x").catch(() => []).then((l) => setList(l)); }, []); return <p>{list?.length}</p>; }
export function BecomesEmptyInTry() { const [list, setList] = useState<Row[] | null>(null); const load = async () => { try { setList(await api<Row[]>("/api/x")); } catch { setList([]); } }; useEffect(() => { void load(); }, []); return <p>{list?.length}</p>; }
export function Unseen() { const [list, setList] = useState<Row[] | null>(null); useEffect(() => { api<Row[]>("/api/x").then(setList).catch(console.error); }, []); return <p>{list?.length}</p>; }
export function ReasonUnused() { const read = useRead("x", () => api<Row[]>("/api/x")); return <p>{read.value?.length}</p>; }
export function ReasonLeftOut() { const { value } = useRead("x", () => api<Row[]>("/api/x")); return <p>{value?.length}</p>; }
const NO_ROWS: Row[] = [];
export function TakenForEmpty() { const read = useRead("x", () => api<Row[]>("/api/x")); const rows = read.value ?? []; return <div><Unread of={read} />{rows.length === 0 && "none"}</div>; }
export function TakenByName() { const read = useRead("x", () => api<{ rows: Row[] }>("/api/x")); const rows = read.value?.rows ?? NO_ROWS; return <div><Unread of={read} />{rows.length ? rows.map((r) => r.id) : "none"}</div>; }
export function TakenTogether() { const read = useRead("x", () => api<{ rows: Row[]; more: Row[] }>("/api/x")); const { rows, more } = read.value ?? { rows: [], more: [] }; return <div><Unread of={read} />{!rows.length && "none"}{more.length > 0 && "more"}</div>; }
export function CaughtInside() { const read = useRead("x", () => api<Row[]>("/api/x").catch(() => [])); return <div><Unread of={read} />{read.value?.length}</div>; }
export function CaughtInTry() { const read = useRead("x", async () => { try { return await api<Row[]>("/api/x"); } catch { return NO_ROWS; } }); return <div><Unread of={read} />{read.value?.length}</div>; }
export function GoodBeside() { const read = useRead("x", () => api<Row[]>("/api/x")); const rows = read.value ?? [], loaded = read.value !== null; return <div><Unread of={read} />{loaded && rows.length === 0 && "none"}{read.value && <p>{rows.length ? "some" : "none"}</p>}{rows.length > 0 && "some"}</div>; }
export function GoodReturned() { const read = useRead("x", () => api<Row[]>("/api/x")); const rows = read.value ?? NO_ROWS; if (!read.value) return <Unread of={read} />; return <p>{rows.length === 0 && "none"}</p>; }
export function Good() { const read = useRead("x", () => api<Row[]>("/api/x")); return <div><Unread of={read} />{read.value?.length === 0 && "none"}</div>; }
export function GoodByHand() { const [list, setList] = useState<Row[] | null>(null); const [e, setE] = useState(""); useEffect(() => { api<Row[]>("/api/x").then(setList).catch((x) => setE(String(x))); }, []); return <p>{e}{list?.length}</p>; }
export function Writes() { const [ids, setIds] = useState<string[]>([]); const [e, setE] = useState(""); return <button onClick={() => { api("/api/x", { method: "POST" }).then(() => setIds(["a"])).catch((x) => setE(String(x))); }}>{e}{ids.length}</button>; }
`;
const SAMPLE_FOUND = [
  "BecomesEmpty:list failure becomes empty", "BecomesEmpty:list failure unseen", "BecomesEmptyInTry:list failure becomes empty", "BecomesEmptyInTry:list failure unseen",
  "CaughtInTry:read failure becomes empty", "CaughtInside:read failure becomes empty",
  "ReasonLeftOut:- reason unused", "ReasonUnused:read reason unused",
  "StartsAtZero:n starts empty", "StartsEmpty:list starts empty", "TakenByName:rows unread taken for empty", "TakenForEmpty:rows unread taken for empty", "TakenTogether:rows unread taken for empty", "Unseen:list failure unseen",
];
// Real pages put back to how they were: found again.
const back = (rel, ...pairs) => {
  let t = fs.readFileSync(file(rel), "utf8");
  for (const [old, fresh] of pairs) { assert.equal(t.split(old).length, 2, `anchor not exactly once in ${rel}: ${old}`); t = t.replace(old, () => fresh); }
  return { [file(rel)]: t };
};
const PUT_BACK = () => ({
  ...back("components/VarsPane.tsx", ["  const vars = ownRead.value, wsVars = wsRead.value;",
    "  const [vars, setVars] = useState<WorkspaceVar[]>([]), wsVars = wsRead.value;\n  useEffect(() => { api<WorkspaceVar[]>(`${basePath}/vars`).then(setVars).catch(console.error); }, [basePath]);"]),
  ...back("components/NotificationBell.tsx", [`<Unread of={read} name="notifications" className="px-4" />`, ""], ["value?.length === 0 ?", "events.length === 0 ?"]),
  ...back("components/McpServersPane.tsx", ["{read.value && servers.length === 0 && (", "{servers.length === 0 && ("]),
});

const real = unreadLists(web);
const broken = unreadLists(web, { [file("unread-lists-sample.tsx")]: SAMPLE, ...PUT_BACK() });
const places = (found) => [...new Set(found.map((f) => f.at))].sort();

test("every read says that it failed, or stands in the list with a reason", () => {
  assert.ok(real.reads > 150, `only ${real.reads} reads found: the search is broken`);
  assert.deepEqual(real.found.filter((f) => !(f.at in ON_PURPOSE)).map((f) => `${f.at}:${f.line}: ${f.why} (the read: ${f.read})`), []);
  assert.deepEqual(Object.keys(ON_PURPOSE).filter((k) => !places(real.found).includes(k)), [], "these no longer need an exception");
});
test("counter-test: each shape is found, the good ones are not", () => {
  const sample = broken.found.filter((f) => f.at.startsWith("unread-lists-sample.tsx:")).map((f) => `${f.at.split(":").slice(1).join(":")} ${f.why}`);
  assert.deepEqual(sample.sort(), SAMPLE_FOUND);
});
test("counter-test: an unread list put back into the app is found", () => {
  const extra = broken.found.filter((f) => !f.at.startsWith("unread-lists-sample.tsx:") && !(f.at in ON_PURPOSE)).map((f) => `${f.at} ${f.why}`);
  assert.deepEqual(extra.sort(), ["components/McpServersPane.tsx:McpServersPane:servers unread taken for empty", "components/NotificationBell.tsx:NotificationBell:events unread taken for empty", "components/NotificationBell.tsx:NotificationBell:read reason unused", "components/VarsPane.tsx:VarsPane:vars failure unseen", "components/VarsPane.tsx:VarsPane:vars starts empty"]);
});
