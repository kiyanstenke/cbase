// Asking the gateway to open a protected link (server/gateway/public-links.js `unlock`). Without DOM and React — executed in
// web/test/share-page.test.mjs.
type Answer = { status: number; retryAfter?: number };
export type Unlocked = "open" | "wrong" | "failed" | { waitSeconds: number };

/** The gateway checks one password at a time and refuses whoever comes meanwhile for a second. That is nobody's mistake: up to TRIES
 *  times the same password is sent again after the wait it names. A longer wait is the brake on guesses, and is said. */
const TRIES = 6;
const SHORT = 2;

export async function unlock(send: () => Promise<Answer>, pause: (seconds: number) => Promise<void>): Promise<Unlocked> {
  for (let tried = 1; ; tried++) {
    const { status, retryAfter } = await send();
    // 404: the link has ended meanwhile — loaded again, the page says so.
    if ((status >= 200 && status < 300) || status === 404) return "open";
    if (status === 401) return "wrong";
    if (status !== 429) return "failed";
    const waitSeconds = Number(retryAfter) || 60;
    if (waitSeconds > SHORT || tried >= TRIES) return { waitSeconds };
    await pause(waitSeconds);
  }
}
