"use client";
// Around a surface that draws a file's text (the live Markdown editor, the code tab): if the drawing throws, React would take the whole page
// away with it. Here the text stands instead, as it is written, under one sentence that says so. Another file, or another text of this
// one, is drawn anew.
import { Component, type ReactNode } from "react";
import { useT } from "@/lib/i18n";

function Source({ text }: { text: string }) {
  const t = useT();
  return (
    <div className="cb-scroll h-full min-h-0 overflow-auto px-4 py-3" data-source-instead>
      <p role="alert" className="mb-3 text-[12.5px] leading-normal text-warn">{t("This file could not be drawn, so here is its source.")}</p>
      <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-fg">{text}</pre>
    </div>
  );
}

type Props = { of: string; text: string; /** The surface is not in front: nothing is shown instead of it. */ hidden?: boolean; children: ReactNode };
type State = { failed: boolean; of: string; text: string };
export class SourceBoundary extends Component<Props, State> {
  state: State = { failed: false, of: this.props.of, text: this.props.text };
  static getDerivedStateFromError(): Partial<State> { return { failed: true }; }
  static getDerivedStateFromProps(p: Props, s: State): State | null {
    return p.of === s.of && p.text === s.text ? null : { failed: false, of: p.of, text: p.text };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.hidden ? null : <Source text={this.props.text} />;
  }
}
