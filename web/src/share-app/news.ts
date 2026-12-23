// What an open page of a public file link makes of the gateway's answer to "is there something new?" (server/gateway/public-links.js,
// `?have=<version>`). Without DOM and React — executed in web/test/share-page.test.mjs.
export type Shared = { name: string; path: string; text: string | null; truncated: boolean; tooBig?: boolean; expiresAt: number | null; version: string };

export type Step =
  /** Nothing to redraw. `version`: the file was written again with the same content — ask about that state from now on. */
  | { step: "keep"; version?: string }
  | { step: "draw"; shared: Shared }
  /** The link or its file is gone. */
  | { step: "ended" }
  /** The link needs a (new) password. */
  | { step: "password" };

/** `shown`: what the page shows (null: a message). `playing`: a video or audio in use — its file is not swapped under it. */
export function readNews(status: number, body: (Partial<Shared> & { unchanged?: boolean }) | null, shown: Shared | null, playing: boolean): Step {
  if (status === 401) return { step: "password" };
  if (status === 404) return { step: "ended" };
  if (status !== 200 || !body || body.unchanged || typeof body.version !== "string") return { step: "keep" };
  if (playing) return { step: "keep" };
  const next = body as Shared;
  if (shown && next.text !== null && next.text === shown.text && next.truncated === shown.truncated) return { step: "keep", version: next.version };
  return { step: "draw", shared: next };
}

/** The question itself, for every occasion there is (timer, tab in view, focus): one at a time, none while the tab is hidden, and one that
 *  fails changes nothing. `onStep` hears only of what the page has to show differently. */
export function newsAsker(d: {
  shown: Shared | null;
  visible: () => boolean;
  playing: () => boolean;
  ask: (version: string) => Promise<{ status: number; body: Parameters<typeof readNews>[1] }>;
  onStep: (step: Exclude<Step, { step: "keep" }>) => void;
}): () => Promise<void> {
  let shown = d.shown;
  // "none": the page shows a message. Still a version, so that the question does not wake a sleeping container.
  let version = shown?.version ?? "none";
  let asking = false;
  return async () => {
    if (asking || !d.visible()) return;
    asking = true;
    try {
      const { status, body } = await d.ask(version);
      const news = readNews(status, body, shown, d.playing());
      if (news.step === "keep") { version = news.version ?? version; return; }
      shown = news.step === "draw" ? news.shared : null;
      version = shown?.version ?? "none";
      d.onStep(news);
    } catch { /* no answer: what is shown stays, the next question comes */ } finally { asking = false; }
  };
}
