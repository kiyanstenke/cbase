// "Adjust" is gone: marked text is no longer rephrased by an app agent. This schema step removes what an older store still
// carries, at EVERY start and idempotent (a second run finds nothing): the remembered instructions (`adjust.prompts`) and the
// model choice of the app agent (`agent_model_adjust`). The consumption the agent booked stays in `usage_events` — the role
// `adjust` remains in the usage contract (account/usage-contract.js) so that history keeps its label.

import { db } from "./db.js";

export function removeAdjust() {
  db.prepare("DELETE FROM app_settings WHERE key IN ('adjust.prompts', 'agent_model_adjust')").run();
}
