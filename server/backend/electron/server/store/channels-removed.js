// Channels are gone: a message to another chat goes straight into it (communication/target-chat.js), without a connection
// object. This schema step removes what an older store still carries, at EVERY start and idempotent (a second run finds
// nothing): the three channel tables, the channel cards in the histories (role `channel`), and runs and queue entries a
// channel had woken (run kind `chat:channel`, cause "channel") — they would otherwise resume a turn with a prompt that names
// a reply path that no longer exists. The files the channels carried (`<data>/channel-files`) are removed by server.js.

import { db } from "./db.js";

export function removeChannels() {
  db.exec("DROP TABLE IF EXISTS channel_messages; DROP TABLE IF EXISTS channel_participants; DROP TABLE IF EXISTS channels;");
  db.prepare("DELETE FROM messages WHERE role = 'channel'").run();
  db.prepare("DELETE FROM active_runs WHERE kind = 'chat:channel'").run();
  db.prepare("DELETE FROM pending_resumes WHERE json_valid(payload) AND json_extract(payload, '$.cause') = 'channel'").run();
  db.prepare("DELETE FROM run_inputs WHERE json_valid(json) AND json_extract(json, '$.cause') = 'channel'").run();
}
