"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n";
import { canContinue, operationHint, operationProgress, operationTitle, type GitOperation, type GitOperationAction, type Words } from "@/lib/git-operation";

// The open merge, rebase, cherry-pick or revert of a repo, above its commit field: what it is, where it stands, and the ways out. It hangs
// on `operation` of the tree, NOT on files in conflict: with the last staged file the button used to vanish while the rebase was still open.
// An error stays readable below the buttons (the text of a hook or of the signing program has several lines), until the next click.
const button = "flex h-[24px] items-center justify-center rounded-lg px-2.5 text-[12px] font-medium transition-[opacity,background-color] disabled:cursor-default";
const LOOK: Record<GitOperationAction, string> = {
  continue: "min-w-0 flex-1 bg-accent text-white hover:opacity-90",
  skip: "border border-edge text-fg hover:bg-hover",
  abort: "border border-edge text-danger hover:bg-danger/10",
};

export function GitOperationCard({ op, run }: { op: GitOperation; run: (action: GitOperationAction) => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState<GitOperationAction | "">("");
  const [error, setError] = useState("");
  const say = (w: Words) => t(w.key, w.vars);
  const label: Record<GitOperationAction, string> = { continue: t("Continue##git"), skip: t("Skip"), abort: t("Abort##git") };
  const progress = operationProgress(op);
  async function click(action: GitOperationAction) {
    setBusy(action); setError("");
    try { await run(action); } catch (e) { setError(String((e as Error)?.message || e)); } finally { setBusy(""); }
  }
  return (
    <div className="mb-1 mr-1 flex flex-col gap-1 rounded-lg border border-edge bg-panel px-2 py-1.5" data-git-operation={op.kind}>
      <div className="flex items-baseline gap-2">
        <span className="min-w-0 flex-1 break-words text-[12px] font-medium">{say(operationTitle(op))}</span>
        {progress && <span className="shrink-0 text-[11px] tabular-nums text-dim">{say(progress)}</span>}
      </div>
      {op.commit && (
        <div className="truncate text-[11.5px] text-dim" title={`${op.commit.hash} ${op.commit.subject}`}>
          <span className="font-mono text-[11px]">{op.commit.hash}</span> {op.commit.subject}
        </div>
      )}
      <div className="text-[11px] leading-snug text-dim">{say(operationHint(op))}</div>
      <div className="mt-0.5 flex gap-1.5">
        {op.actions.map((a) => (
          <button key={a} type="button" data-git-operation-action={a} onClick={() => void click(a)} className={`${button} ${LOOK[a]}`}
            disabled={!!busy || (a === "continue" && !canContinue(op))}>{busy === a ? "…" : label[a]}</button>
        ))}
      </div>
      {error && <div role="alert" className="cb-scroll max-h-[120px] overflow-y-auto whitespace-pre-wrap break-words text-[10.5px] leading-snug text-danger" data-git-operation-error>{error}</div>}
    </div>
  );
}
