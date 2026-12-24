// The sign of a child chat's reported state on its row in the chat list: one 13 px icon per state, its shape says it without the
// colour. No `title`: the row's own tooltip (ChatTooltip.tsx) carries the text; a screen reader gets word and text as the name.
import { ic } from "@/components/CbKit";
import { REPORT_WORD, type SignReport, type SignState } from "@/lib/chat-report";

const SHAPE: Record<SignState, React.ReactNode> = {
  done: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  blocked: <><circle cx="12" cy="12" r="8.5" /><path d="M8 12h8" /></>,
  question: <><circle cx="12" cy="12" r="8.5" /><path d="M9.8 9.8a2.3 2.3 0 1 1 3.3 2.1c-.8.4-1.1.8-1.1 1.5" /><path d="M12 16.4h.01" /></>,
  error: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.8v4.7" /><path d="M12 16.2h.01" /></>,
};

export const ReportIcon = ({ state }: { state: SignState }) => ic(SHAPE[state], 13);

/** How much of the text the name reads aloud; the whole text stands in the section "Child chats". */
const NAME_MAX = 200;

export function ReportSign({ report, t, className = "" }: { report: SignReport; t: (key: string) => string; className?: string }) {
  const { word, tone } = REPORT_WORD[report.state];
  const text = report.text.length > NAME_MAX ? `${report.text.slice(0, NAME_MAX)} …` : report.text;
  return (
    <span role="img" data-row-report={report.state} aria-label={text ? `${t(word)}: ${text}` : t(word)}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center transition-opacity ${tone} ${className}`}>
      <ReportIcon state={report.state} />
    </span>
  );
}
