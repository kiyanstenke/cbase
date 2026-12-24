// A workspace's time zone: the one a client chose last for it (key `timeZone.<wid>`), else the user's own as a client
// reported it (i18n.js getUiZone), else UTC — the container itself runs in UTC. A leaf that imports only the store, cron.js and i18n.js.
// Readers: outerloop/trigger.js (clock times), outerloop/input.js and communication/retrieval.js (wall time in text),
// toolchain/mcp-config.js (the zone of the MCP tools).
// Writers: whoever creates or changes a schedule with a zone (rememberTimeZone). Deletion: store/workspaces.js
// (every setting ending in `.<wid>` goes with the workspace).

import * as store from "../store.js";
import { zoneValid } from "../cron.js";
import { getUiZone } from "../i18n.js";

export const timeZoneKey = (wid) => `timeZone.${wid}`;
/** A workspace's zone: its own, else the user's, else "UTC". */
export const timeZoneDefault = (wid) => store.getSetting(timeZoneKey(wid), "") || getUiZone() || "UTC";
/** Remembers the zone when it is valid (an invalid one is silently skipped). */
export const rememberTimeZone = (wid, tz) => { if (zoneValid(tz)) store.setSetting(timeZoneKey(wid), tz); };
