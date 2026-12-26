// The sign of a notice, the same in the bell (NotificationBell) and in the toast at the top right (ServiceToasts): red for an outage, a warning for
// a deletion that left something behind, the accent for what waits for a person or was set off by a workflow, a green tick only for what is well.

type Notice = { kind: string; resolved?: boolean; left?: boolean };

/** A question, a review or a sign-in that was answered or withdrawn: it stays in the bell and asks for nothing any more. */
export const noticeAnswered = (e: Notice): boolean => (e.kind === "question" || e.kind === "review" || e.kind === "login") && !!e.resolved;

export function NoticeMark({ notice, className }: { notice: Notice; className: string }) {
  const { kind } = notice, answered = noticeAnswered(notice);
  const accent = ["question", "review", "login", "trigger", "workflow"].includes(kind);
  return (
    <span data-notice-mark={answered ? "answered" : notice.left ? "left" : kind} className={`mt-0.5 grid shrink-0 place-items-center rounded-full ${className} ${
      kind === "down" ? "bg-danger/12 text-danger" : notice.left ? "bg-warn/15 text-warn" : answered ? "bg-edge text-dim" : accent ? "bg-accent/15 text-accent" : "bg-ok/15 text-ok"
    }`}>
      {kind === "down" || notice.left ? <AlertIcon /> : answered ? <CheckIcon /> : kind === "review" ? <ReviewIcon /> : kind === "login" ? <KeyIcon />
        : kind === "trigger" || kind === "workflow" ? <BoltIcon /> : kind === "question" ? <AskIcon /> : <CheckIcon />}
    </span>
  );
}

const svg = (children: React.ReactNode, size = 15, strokeWidth = 1.9) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const AlertIcon = () => svg(<><path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></>);
const CheckIcon = () => svg(<path d="M20 6 9 17l-5-5" />);
const AskIcon = () => svg(<><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" /><path d="M12 17h.01" /><circle cx="12" cy="12" r="10" /></>);
// Person with a check mark: the same icon as the review node in the editor and the row in the chat.
const ReviewIcon = () => svg(<><path d="M15 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-4A3.5 3.5 0 0 0 4 18.5V20" /><circle cx="9.5" cy="7.5" r="3.5" /><path d="m15.5 11 2.2 2.2L22 8.9" /></>, 15, 2.1);
const KeyIcon = () => svg(<><circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8.2-8.2" /><path d="m16 7 3 3" /></>, 14, 2.1);
const BoltIcon = () => svg(<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8" />, 14, 2.1);
