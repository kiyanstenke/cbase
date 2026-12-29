// What a child chat reported, in words and tones: the ONE place for the sign in the chat list, the section "Child chats" of the right
// bar and the card of a delivered report. The English word is the key (German in i18n-de.ts).
import { normReport, type ChatReport, type ChatTreeMember, type ReportState } from "@/lib/api";

export type StateWord = { word: string; tone: string };

export const REPORT_WORD: Record<ReportState, StateWord> = {
  working: { word: "In progress", tone: "text-dim" },
  done: { word: "Done", tone: "text-dim" },
  blocked: { word: "Blocked", tone: "text-warn" },
  question: { word: "Question", tone: "text-accent" },
  error: { word: "Error", tone: "text-danger" },
  stopped: { word: "Stopped", tone: "text-dim" },
};

/** Words that stand only in the card of a report: a child that stopped working without one, and a chat another child has started beside itself. */
const CARD_WORD: Record<string, StateWord> = { silent: { word: "No report", tone: "text-dim" }, started: { word: "New", tone: "text-dim" } };
/** The word for a state that came as text (the card of a report); `null` for none and for one this client does not know. */
export const reportWord = (state: unknown): StateWord | null =>
  typeof state === "string" && Object.hasOwn(CARD_WORD, state) ? CARD_WORD[state] : typeof state === "string" && Object.hasOwn(REPORT_WORD, state) ? REPORT_WORD[state as ReportState] : null;

export type SignState = Exclude<ReportState, "working" | "stopped">;
export type SignReport = ChatReport & { state: SignState };

/** The report a row of the chat list shows: only a child's, never while it works (the working indicator wins), and none for the two
 *  states nobody has to act on or read (`working`, `stopped`). */
export function rowReport(chat: { parentChatId?: string | null; report?: unknown }, running: boolean): SignReport | null {
  if (running || !chat.parentChatId) return null;
  const r = normReport(chat.report);
  return r && r.state !== "working" && r.state !== "stopped" ? (r as SignReport) : null;
}

/** The state of a member in one word: what it is doing now comes first, at rest what it reported last. */
export function memberWord(m: Pick<ChatTreeMember, "state" | "report" | "archived">): StateWord {
  if (m.archived) return { word: "Archived", tone: "text-dim" };
  if (m.state === "running") return { word: "Running", tone: "text-accent" };
  if (m.state === "waiting_for_human") return { word: "Waiting for you", tone: "text-warn" };
  if (m.state === "parked") return { word: "At the limit", tone: "text-dim" };
  return m.report ? REPORT_WORD[m.report.state] : { word: "Idle", tone: "text-dim" };
}
