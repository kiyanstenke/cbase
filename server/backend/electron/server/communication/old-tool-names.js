// The rename table of agent communication — a leaf WITHOUT imports. The ONLY file under server/backend/electron/server/
// and server/backend/electron/mcp/ in which the seven old tool names may stand as strings (name guard
// server/backend/test/communication-old-names.test.js, the exception is named there, narrowed to the seven keys of
// TOOL_REPLACEMENT): the migration (./migration-tool-names.js) must know what it replaces.

/** Old → new, in the order of the old catalog. One name can point to several new ones (channel_send ⇒ agent_send + agents_list). */
export const TOOL_REPLACEMENT = Object.freeze({
  cbase_runs_overview: Object.freeze(["cbase_agents_list"]),
  cbase_chat_list: Object.freeze(["cbase_agents_list"]),
  cbase_chat_read: Object.freeze(["cbase_agents_list"]),
  cbase_channel_read: Object.freeze(["cbase_agents_list"]),
  cbase_channel_status: Object.freeze(["cbase_agents_list"]),
  cbase_channel_send: Object.freeze(["cbase_agent_send", "cbase_agents_list"]),
  cbase_channel_create: Object.freeze(["cbase_chat_assign"]),
});
