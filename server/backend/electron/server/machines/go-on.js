// A turn that ended because something was gone — the process with the service, or the connection to the provider: what is written stays, and
// the session goes on with one sentence. NEVER the old order: half of it may be done. At most MAX_RESUME_ATTEMPTS times in a row; a turn that
// comes to its end counts anew. Asked at the end of every run on a machine (runs/do-run.js) and by a restart that finds no process any more
// (adopt.js).
//
// ONE EXCEPTION: a message the CLI never took up is not in the session. One sentence about going on would answer the message before, and the
// new one would never reach the model. So it is given once more, with a word in front in case it was begun after all.
import { MAX_RESUME_ATTEMPTS } from "../runs/state.js";

export const GO_ON = "The connection or the machine was gone. Check the current state first, then go on.";
export const ONCE_MORE = "The connection or the machine was gone before this message was confirmed. If you have begun with it already, check the current state first, then go on.";

/** What went into the middle of the lost turn (run.js picksUp): nobody can say whether its CLI read it before it was gone, so it is said again, as that. */
export const alsoGiven = (picked) => (picked.length ? `\n\n[While you worked, this reached the chat as well. You may have read it already.]\n\n${picked.map((p) => p.prompt).join("\n\n")}` : "");

/** What was gone when `process` ended with the result `res` of its connector: "machine" | "provider" | null. A process ended on the machine
 *  itself ("stopped") is not lost: somebody there wanted it so. */
export const lossOf = (process, res) => (process?.end?.ended === "lost" ? "machine" : res.connectionLost ? "provider" : null);

/** How a lost turn goes on, or null (often enough): { text, session, attempts, again, anew }. `given`: what this turn was given; `began`: its CLI
 *  took that up. Without a session the model never had anything: then it is given the order as it was. `again`: the message goes out once more.
 *  `anew`: the words if the CLI does not know the session either and the turn begins without one (runs/do-run.js). */
export function goingOn({ session, order, given = order, began, attempts }) {
  if (attempts >= MAX_RESUME_ATTEMPTS) return null;
  const known = (words) => words.startsWith(GO_ON) || words.startsWith(ONCE_MORE);
  const onceMore = (words) => (known(words) ? words : `${ONCE_MORE}\n\n${words}`);
  const text = !session ? order : began ? GO_ON : onceMore(given);
  return { text, session: session || null, attempts: attempts + 1, again: !session || !began, anew: began || known(given) ? onceMore(order) : order };
}
