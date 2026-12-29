// The text of a delivered report (./child-reports.js). Without the data layer: web/test/chat-report-binding.test.mjs builds messages with it
// and reads them as the clients do.
//
// A part: `{ chatId, title, state, text, refs, project?, branch?, dir?, came?, machine?, folder?, away? }`, `project`: its name, if it is not that of the chat it goes to, `away`: the chat it goes to works on a machine itself, `state` one of WAKING (./report-states.js), SILENT or STARTED.

import { T } from "../i18n.js";
import { buildMessage } from "../runs/message-marker.js";
import { reportEntry } from "./report-states.js";

/** The word for a child that came to rest without a report; nothing stores it. */
export const SILENT = "silent";

/** Not a report but the word that a chat has begun beside another one (child-reports.js siblingStarted); nothing stores it. */
export const STARTED = "started";

/** An earlier report of the same child below a newer word of it. The state stays the raw word everywhere: agents and clients read it. */
export const before = (r) => T`Reported before (${r.state}): ${r.text}`;
/** Beside it: what it reported on another entry of the board. Both hold. */
const beside = (r) => T`Also reported (${r.state}): ${r.text}`;
const NEEDS = new Set(["blocked", "question", "error"]);
/** Where no state word stands in front, the text of a silent child says itself that there is no report. */
const unreported = (r) => `${T("No report.")} ${r.text}`;
const earlier = (r) => (r.state === STARTED ? r.text : before(r));

const oneLine = (s) => String(s).replace(/[\s\u0085]+/g, " ").trim();
/** A title in a line: what looks like an address in it is none — the first one of a line leads to the child. */
const titleOf = (s) => oneLine(s).replace(/chat:/gi, "chat ");
function details(p) {
  return [
    ...(p.refs.length ? [`${T("References")}: ${p.refs.join(", ")}`] : []),
    ...(p.project ? [T`Project: ${oneLine(p.project)} — its paths and branches are those of that project.`] : []),
    ...(p.branch ? [p.away ? T`Branch: ${p.branch}, on the server — not in your folder: this chat reaches it when it works on the server.` : T`Branch: ${p.branch} (${p.dir}) — merge it if your task needs that.`] : []),
    ...(p.came ? [p.away ? T`Its work on ${p.machine} stands on the server as: ${p.came} — not in your folder: this chat reaches it when it works on the server.` : T`Its work on ${p.machine} stands here as: ${p.came} — merge it if your task needs that.`] : []),
    ...(p.folder ? [T`It works on ${p.machine} in ${p.folder}: what it changed is there, nothing of it comes here.`] : []),
  ];
}
/** One report among several, in the one form the clients read. ONE line, references included: what begins a line, the server wrote. */
export const reportLine = (p) => oneLine(`- "${titleOf(p.title)}" (chat:${p.chatId}) — ${[`${p.state}: ${p.text}`, ...details(p)].join(" · ")}`);
/**
 * One child: its address and the state of its newest word as attributes, that word as the text, the others below it. Of words on several
 * entries of the board (reportEntry) each holds: one that needs an answer comes first. Several children: no
 * address and no state, one line per report — `- "<title>" (chat:<id>) — <state>: <text> · <references> · <branch>`; clients read that form.
 */
export function messageOf(parts) {
  const ids = new Set(parts.map((p) => p.chatId));
  if (ids.size === 1) {
    const said = [...parts].reverse();
    const holds = said.filter((p, i) => !said.slice(0, i).some((later) => reportEntry(later) === reportEntry(p)));
    const newest = holds.find((p) => NEEDS.has(p.state)) ?? said[0];
    const older = said.filter((p) => p !== newest);
    return buildMessage({ from: newest.title, kind: "report", address: `chat:${newest.chatId}`, state: newest.state === SILENT ? "" : newest.state,
      text: [[newest.state === SILENT ? unreported(newest) : newest.text, ...details(newest)].join("\n"), ...older.map((p) => [p.state === SILENT ? unreported(p) : holds.includes(p) ? beside(p) : earlier(p), ...details({ ...p, project: "", branch: "", came: "" })].join("\n"))].join("\n\n") });
  }
  return buildMessage({ from: T`${ids.size} child chats`, kind: "report", address: "",
    text: parts.map(reportLine).join("\n") });
}
