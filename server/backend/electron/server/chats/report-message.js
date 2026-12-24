// The text of a delivered report (./child-reports.js). Without the data layer: web/test/chat-report-binding.test.mjs builds messages with it
// and reads them as the clients do.
//
// A part: `{ chatId, title, state, text, refs, branch?, dir? }`, `state` one of WAKING (./report-states.js) or SILENT.

import { T } from "../i18n.js";
import { buildMessage } from "../runs/message-marker.js";

/** The word for a child that came to rest without a report; nothing stores it. */
export const SILENT = "silent";

/** An earlier report of the same child below a newer word of it. The state stays the raw word everywhere: agents and clients read it. */
export const before = (r) => T`Reported before (${r.state}): ${r.text}`;
/** Where no state word stands in front, the text of a silent child says itself that there is no report. */
const unreported = (r) => `${T("No report.")} ${r.text}`;

const oneLine = (s) => String(s).replace(/\s+/g, " ").trim();
/** A title in a line: what looks like an address in it is none — the first one of a line leads to the child. */
const titleOf = (s) => oneLine(s).replace(/chat:/gi, "chat ");
function details(p) {
  return [
    ...(p.refs.length ? [`${T("References")}: ${p.refs.join(", ")}`] : []),
    ...(p.branch ? [T`Branch: ${p.branch} (${p.dir}) — merge it if your task needs that.`] : []),
  ];
}
/**
 * One child: its address and the state of its newest word as attributes, that word as the text, older ones below it. Several children: no
 * address and no state, one line per report — `- "<title>" (chat:<id>) — <state>: <text> · <references> · <branch>`; clients read that form.
 */
export function messageOf(parts) {
  const ids = new Set(parts.map((p) => p.chatId));
  if (ids.size === 1) {
    const [newest, ...older] = [...parts].reverse();
    return buildMessage({ from: newest.title, kind: "report", address: `chat:${newest.chatId}`, state: newest.state === SILENT ? "" : newest.state,
      text: [[newest.state === SILENT ? unreported(newest) : newest.text, ...details(newest)].join("\n"), ...older.map((p) => [p.state === SILENT ? unreported(p) : before(p), ...details({ ...p, branch: "" })].join("\n"))].join("\n\n") });
  }
  return buildMessage({ from: T`${ids.size} child chats`, kind: "report", address: "",
    text: parts.map((p) => `- "${titleOf(p.title)}" (chat:${p.chatId}) — ${[`${p.state}: ${oneLine(p.text)}`, ...details(p)].join(" · ")}`).join("\n") });
}
