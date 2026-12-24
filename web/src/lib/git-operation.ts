// The operation git stopped in the middle of (merge, rebase, cherry-pick, revert): what the server says about it in the tree (`operation` of
// a repo, server git-operation.js), read through an allowlist, and the words the git bar shows for it. A LEAF without imports:
// web/test/git-operation.test.mjs compiles it alone, runs it against the server's fields; web/test/git-bar-ios-binding.test.mjs
// binds the iOS app to it (mobile/CbaseMobile/Models/GitOperation.swift).
//
// The clients decide nothing about git: `actions` says which buttons there are, `state` goes back with the click, and what would be lost is
// the server's question (409 `OPERATION_LOSES` or `OPERATION_MARKERS`, `lossQuestion`). A field missing or a kind nobody knows here: no operation is shown.

export const GIT_OPERATION_KINDS = ["merge", "rebase", "cherry-pick", "revert"] as const;
export const GIT_OPERATION_ACTIONS = ["continue", "skip", "abort", "quit"] as const;
export type GitOperationKind = (typeof GIT_OPERATION_KINDS)[number];
export type GitOperationAction = (typeof GIT_OPERATION_ACTIONS)[number];
export interface GitOperation {
  kind: GitOperationKind;
  /** The fingerprint of this stop — sent back with the action. */
  state: string;
  step: number | null;
  total: number | null;
  /** How many steps follow this one; null = not said. */
  after: number | null;
  branch: string | null;
  onto: string | null;
  commit: { hash: string; subject: string } | null;
  /** The stopped commit is not committed yet; false at "edit", "break" or after a commit by hand. */
  pending: boolean;
  actions: GitOperationAction[];
  /** The branch checked out while the rebase was open — then the only action is "quit". */
  away: string | null;
  /** Files with open conflicts; null = unknown. */
  conflicts: number | null;
}

const count = (x: unknown): number | null => (typeof x === "number" && Number.isInteger(x) && x >= 0 ? x : null);
const word = (x: unknown): string | null => (typeof x === "string" && x !== "" ? x : null);

export function normGitOperation(raw: unknown): GitOperation | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const kind = GIT_OPERATION_KINDS.find((k) => k === o.kind);
  const state = word(o.state);
  if (!kind || !state) return null;
  const c = o.commit && typeof o.commit === "object" ? (o.commit as Record<string, unknown>) : {};
  const hash = word(c.hash);
  const sent = Array.isArray(o.actions) ? o.actions : [];
  return {
    kind, state, step: count(o.step), total: count(o.total), after: count(o.after), branch: word(o.branch), onto: word(o.onto),
    commit: hash ? { hash, subject: word(c.subject) ?? "" } : null,
    pending: o.pending === true,
    actions: GIT_OPERATION_ACTIONS.filter((a) => sent.includes(a)),
    away: word(o.away),
    conflicts: count(o.conflicts),
  };
}

/** The name of the operation in a sentence — a key of the translation table. */
export const operationName = (op: GitOperation): string => ({ merge: "merge##git", rebase: "rebase##git", "cherry-pick": "cherry-pick##git", revert: "revert##git" })[op.kind];
/** The word on the button of an action — a key of the translation table. */
export const actionLabel = (a: GitOperationAction): string => ({ continue: "Continue##git", skip: "Skip", abort: "Abort##git", quit: "End rebase" })[a];
/** A text of the translation table: the English key and its values. */
export type Words = { key: string; vars?: Record<string, string | number> };

export function operationTitle(op: GitOperation): Words {
  if (op.kind === "rebase" && op.branch && op.onto) return { key: "Rebase of {branch} onto {onto}", vars: { branch: op.branch, onto: op.onto } };
  return { key: { merge: "Merge in progress", rebase: "Rebase in progress", "cherry-pick": "Cherry-pick in progress", revert: "Revert in progress" }[op.kind] };
}
/** How far it is: the step of a rebase, what is still to come of a sequence; null = nothing to say. */
export function operationProgress(op: GitOperation): Words | null {
  if (op.step !== null && op.total !== null) return { key: "Step {n} of {m}", vars: { n: op.step, m: op.total } };
  return op.after ? { key: "{n} more to come", vars: { n: op.after } } : null;
}
/** What has to happen now. */
export function operationHint(op: GitOperation): Words {
  if (op.away) return { key: "The branch {branch} was checked out while the rebase was open. Ending the rebase changes no branch and no file.", vars: { branch: op.away } };
  if (op.conflicts === 1) return { key: "One file has conflicts — resolve and stage it, then continue." };
  if (op.conflicts) return { key: "{n} files have conflicts — resolve and stage them, then continue.", vars: { n: op.conflicts } };
  if (op.conflicts === null) return { key: "The open conflicts could not be counted — “Continue” checks them first." };
  if (!op.pending) return { key: "Git stopped here — change what you need to, then continue." };
  return { key: "No open conflicts — continue to finish this step." };
}
/** "Continue" waits until every conflict is resolved; an unknown number does not hold it (the server checks). */
export const canContinue = (op: GitOperation): boolean => op.actions.includes("continue") && !op.conflicts;

/** The server's question before work is lost (409 `OPERATION_LOSES`) or conflict markers are committed (`OPERATION_MARKERS`): title, text and
 *  what confirms it — null for any other error. */
export interface OperationQuestion { title: string; text: string; confirm: string; markers: boolean }
export function lossQuestion(e: unknown): OperationQuestion | null {
  const o = e && typeof e === "object" ? (e as Record<string, unknown>) : {};
  const confirm = word(o.confirm);
  const all = word(o.error);
  const markers = o.code === "OPERATION_MARKERS";
  if ((o.code !== "OPERATION_LOSES" && !markers) || !confirm || !all) return null;
  const [title, ...rest] = all.split("\n");
  return { title, text: rest.join("\n"), confirm, markers };
}
/** The word on the button that says yes to a question — a key of the translation table. "commit" is no action of an operation, but asks too.
 *  Never "Abort": in German that is the word on the button beside it that only closes the question. */
export const yesLabel = (action: GitOperationAction | "commit", q: Pick<OperationQuestion, "markers">): string =>
  (action === "commit" ? "Commit anyway" : action === "abort" ? "Discard work" : action === "continue" && q.markers ? "Continue anyway" : actionLabel(action));
