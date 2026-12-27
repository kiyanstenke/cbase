// MCP tools: variables, workspace context, LSP and the code map (cbase_vars_*, workspace_context_*, lsp, lsp_edit, codemap).
// One contiguous slice of the tool array, in source order: cbase-mcp.js spreads the groups back together into TOOLS; the order
// is part of the prompt prefix (cache), guard: server/backend/test/mcp-catalog.test.js.

import { PROJECT_ID_FIELD, api, enc, int, listOrText, needWorkspace, obj, pidFor, qs, scopeWorkspace, str, varsBase } from "../lib.js";
import { CREDENTIALS_AREA, SECRETS_RULE } from "../credentials-set.js";

// The actions of the agents' language service: the second copy of `AGENT_READ`/`AGENT_CHANGE` from server/lsp/contract.js (this
// process never imports the server tree, import-direction.test.js (j)); bound via tools/list in test/mcp-schema.test.js.
const LSP_READ = Object.freeze(["diagnostics", "definition", "type_definition", "implementations", "references", "call_hierarchy", "hover", "outline", "completions", "workspace_symbols", "code_actions"]);
const LSP_CHANGE = Object.freeze(["rename", "format", "code_action"]);
const LSP_KINDS = Object.freeze(["quickfix", "refactor", "source"]);
// The questions of the code map: the second copy of `QUERY_ACTIONS`/`DEPTH_MAX` from server/codemap/query.js (bound via tools/list
// in test/codemap-query.test.js).
const CODEMAP_ACTIONS = Object.freeze(["search", "callers", "callees", "entries", "file", "notes"]);
const CODEMAP_DEPTH_MAX = 5;
// A run on a connected machine of the human names its chat: the paths are those of that machine, in the folder the chat works in.
const folderThere = () => (process.env.CBASE_MACHINE === "1" ? { chatId: process.env.CBASE_CHAT_ID } : {});

const workspaceTools = [
  {
    name: "cbase_vars_list",
    description: `Lists credentials, variables, links and free-text accesses with key, kind, description and access (true/false), but NEVER values. kind is secret|variable|link|freeText; freeText is a multi-line block holding a whole access (host, port, user, password …); the description says what it is for. ${CREDENTIALS_AREA} Always use it first when tokens/URLs/config values/database accesses are needed: that shows what exists and what you may access. access=false means locked → ask the user.`,
    inputSchema: obj({}),
    handler: async () => api("GET", `${await varsBase()}/vars?mcp=1`),
  },
  {
    name: "cbase_vars_get",
    description: `Get the value of an entry (credential/variable/link/free text) by key, only for entries with access=true (otherwise an error). With kind=freeText a multi-line block arrives, as the user entered it: read it and take what you need (it follows no fixed schema). The scope is that of cbase_vars_list: ${CREDENTIALS_AREA} ${SECRETS_RULE}`,
    inputSchema: obj({ key: str("key from cbase_vars_list") }, ["key"]),
    handler: async (a) => api("GET", `${await varsBase()}/vars/by-key/${enc(a.key)}?mcp=1`),
  },
  {
    name: "cbase_workspace_context_search",
    description: "Search the free workspace context archive (context dumpster): facts/snippets thrown in by the user, LLM-sorted. Put your question in `search` (meaning search, sorted by relevance); `q` is only for exact strings. By default only status=active; outdated entries (status deprecated) via status:'all'. Entries carry OKF-light fields (slug, status, owners, links).",
    inputSchema: obj({
      search: str("MEANING search: question or topic in your own words. Also finds entries that do not contain your words. The normal case."),
      q: str("EXACT substring search: only for a concretely known string (slug, name, path)."),
      limit: int("Maximum number of hits for search (default 20)"),
      category: str("Category"), status: str("active (default) | deprecated | all"),
    }),
    handler: async (a) => api("GET", `/api/workspaces/${await needWorkspace()}/context${qs({ search: a.search, q: a.q, limit: a.limit, category: a.category, status: a.status || "active" })}`),
  },
  {
    name: "cbase_workspace_context_update",
    description: "Updates a workspace context entry (OKF light): set outdated entries to status:'deprecated' instead of deleting, maintain owners, links or content. id from cbase_workspace_context_search. Also the right way for project entries ADOPTED from the workspace (origin:'workspace', negative id → use abs(id) here).",
    inputSchema: obj({
      id: int("Entry ID (from cbase_workspace_context_search; for adopted entries abs(id))"),
      title: str("Title"), body: str("Content; a body over 6,000 characters that grows compared to the stored one is rejected"), summary: str("Summary"), category: str("Category (free)"),
      tags: { type: "array", items: { type: "string" } },
      status: str("active | deprecated | superseded"), owners: { type: "array", items: { type: "string" } },
      links: { type: "object", additionalProperties: true, description: "{related|depends_on|supersedes|conflicts_with: [slug,…]}; slugs of other workspace entries" },
      confidence: str("high | medium | low"),
    }, ["id"]),
    alsoReads: { tags: listOrText, owners: listOrText }, // cbase_workspace_context_search hands them out as one text; "" clears the field
    // `ofAgent` as with cbase_context_update (projects/context-form.js): the length limit applies to the agent, not to the human.
    handler: async (a) => api("PUT", `/api/workspaces/${await needWorkspace()}/context/${enc(Math.abs(a.id))}`, {
      title: a.title, body: a.body, summary: a.summary, category: a.category, tags: a.tags,
      status: a.status, owners: a.owners, links: a.links, confidence: a.confidence,
      ofAgent: true,
    }),
  },
  {
    name: "cbase_workspace_context_add",
    description: "Store knowledge at WORKSPACE level: an LLM sorts the text into category/title/summary. This is the right place for everything that does NOT hang on one project but applies to all: quirks of the tool and container environment, conventions of the workspace (ports, branch rules, release cadence), responsibilities, accesses. Rule of thumb: if you would write down the same insight again in the next project, it belongs here and not in cbase_context_create. Also for context thrown in by the user without a project reference. No project routing.",
    inputSchema: obj({ text: str("Text to throw in (required)"), source: str("Source (optional)"), workspaceId: str("Workspace ID (optional; otherwise from the working directory)") }, ["text"]),
    handler: async (a) => {
      const ws = await scopeWorkspace();
      if (ws && a.workspaceId && a.workspaceId !== ws) throw new Error("You can throw workspace context in only into this chat's workspace.");
      return api("POST", `/api/workspaces/${enc(a.workspaceId || ws || (await needWorkspace()))}/context`, { text: a.text, source: a.source, route: "workspace" });
    },
  },
  {
    // The agents' language service: the language server of the project's instance, the same as in the editor, in EVERY harness
    // (Claude, Codex, third party), the counterpart of Claude Code's `LSP` tool. READING; what changes is in cbase_lsp_edit. The
    // actions are the list `AGENT_READ` from server/lsp/contract.js (bound in test/mcp-schema.test.js; this process never imports
    // the server tree).
    name: "cbase_lsp",
    description: "Asks the project's language server about a file (TypeScript/JavaScript, Python, YAML, JSON) without changing anything. diagnostics: errors and warnings of the file, faster and more precise than a full build. definition, type_definition, implementations, references: places of the symbol at line/column. hover: type and docs at line/column. outline: structure of the file. completions: suggestions at line/column. call_hierarchy: callers (direction incoming) or callees (outgoing) of the function at line/column. workspace_symbols: symbols of the project by query. code_actions: quick fixes and refactorings at line/column (with endLine/endColumn for a selection), numbered; carry them out with cbase_lsp_edit, action code_action, the same position and the same index. Lines and columns are 1-based, paths absolute; external: true means outside the project (read-only). Renaming, formatting and carrying out code actions: cbase_lsp_edit.",
    inputSchema: obj({
      file: str("Absolute path of the file (for workspace_symbols: a file of the project in the language searched for)"),
      action: { type: "string", enum: [...LSP_READ], description: "Default: diagnostics" },
      line: int("Line, 1-based (all actions except diagnostics, outline, workspace_symbols)"),
      column: int("Column, 1-based"),
      endLine: int("code_actions only: end of the selection, line (1-based)"),
      endColumn: int("code_actions only: end of the selection, column (1-based)"),
      query: str("workspace_symbols only: part of the symbol name"),
      direction: { type: "string", enum: ["incoming", "outgoing"], description: "call_hierarchy only: incoming = who calls the function (default), outgoing = what it calls" },
      kinds: { type: "array", items: { type: "string", enum: [...LSP_KINDS] }, description: "code_actions only: only these kinds" },
    }, ["file"]),
    handler: (a) => {
      const action = a.action || "diagnostics";
      if (!LSP_READ.includes(action)) throw new Error(`cbase_lsp only reads (${LSP_READ.join(", ")}); ${action} belongs to cbase_lsp_edit if it changes something.`);
      return api("POST", "/api/lsp", {
        ...folderThere(), file: a.file, action, line: a.line, column: a.column, endLine: a.endLine, endColumn: a.endColumn,
        query: a.query, direction: a.direction, kinds: a.kinds,
      });
    },
  },
  {
    // The writing counterpart: B writes to disk, all or nothing (lsp/limit.js); the actions are `AGENT_CHANGE`.
    name: "cbase_lsp_edit",
    description: "Changes code through the project's language server and writes the result directly into the files. rename: renames the symbol at line/column to newName across the whole project. format: formats the file with the project's formatter (Prettier, ruff or black), otherwise with the language server's. code_action: applies the code action with index from cbase_lsp code_actions: the same file, the same position, the same kinds. All or nothing: if a change reaches beyond the project or a file cannot be written, nothing is written. The answer names the changed files (changed) and, for rename, files that also contain the old name: alsoContains (the server has seen them: a comment, a string, another symbol) and unchecked (it has not, look yourself; searchIncomplete: there may be more). An open editor with unsaved changes to the same file notices on saving that it has changed.",
    inputSchema: obj({
      file: str("Absolute path of the file"),
      action: { type: "string", enum: [...LSP_CHANGE], description: "rename | format | code_action" },
      line: int("Line, 1-based (rename, code_action)"),
      column: int("Column, 1-based (rename, code_action)"),
      endLine: int("code_action only: end of the selection as with code_actions"),
      endColumn: int("code_action only: end of the selection as with code_actions"),
      newName: str("rename only: the new name (an identifier)"),
      index: int("code_action only: the number from cbase_lsp code_actions (from 1)"),
      kinds: { type: "array", items: { type: "string", enum: [...LSP_KINDS] }, description: "code_action only: the same kinds as with code_actions" },
    }, ["file", "action"]),
    handler: (a) => {
      if (!LSP_CHANGE.includes(a.action)) throw new Error(`cbase_lsp_edit knows ${LSP_CHANGE.join(", ")}; reading goes through cbase_lsp.`);
      return api("POST", "/api/lsp", {
        ...folderThere(), file: a.file, action: a.action, line: a.line, column: a.column, endLine: a.endLine, endColumn: a.endColumn,
        newName: a.newName, index: a.index, kinds: a.kinds,
      });
    },
  },
  {
    // The code map's index (server/codemap/query.js) of the project in the instance of THIS chat: the route
    // `POST /api/projects/<id>/lsp/codemap/query?chat=<chat>` — with a token the token's instance (devtools/routes.js targetInstance).
    // Reads the stored index only: never starts indexing (codemap/index.js codemapQuery). The answer is text (`__content`).
    name: "cbase_codemap",
    description: "Answers questions about the project's call graph from the code map index — faster and more complete than grepping for a name."
      + " search: functions and files by name (file:line, number of callers and callees). callers / callees: who calls a function and what it calls, direct or transitive (depth)."
      + " entries: which routes, programs, pages, hooks, tools or schedulers reach a function, each with one call chain. file: the functions of one file with their counts."
      + " notes: the notes people wrote on a function (or all of the project); every answer marks functions that have notes. Notes are read-only here."
      + " Edges are calls, callbacks and HTTP bridges (a client call matched to a server route). Read-only; it never starts indexing:"
      + " the index is built while the code map is open in the app, and the first line of every answer says how fresh it is."
      + " If the index is missing, use cbase_lsp (call_hierarchy, references) instead. Lines are 1-based, paths relative to the project.",
    inputSchema: obj({
      action: { type: "string", enum: [...CODEMAP_ACTIONS], description: "search | callers | callees | entries | file | notes" },
      query: str("search only: part of a function name, an id or a file path"),
      function: str("callers, callees, entries, notes: the function id as the answers print it (<file>#<container.>name) or a bare name"),
      file: str("file: the file (relative path or its tail); callers/callees/entries: narrows a bare function name to this file"),
      depth: { type: "integer", minimum: 1, maximum: CODEMAP_DEPTH_MAX, description: `callers, callees: levels to follow, 1 (default, direct) to ${CODEMAP_DEPTH_MAX}` },
      limit: { type: "integer", minimum: 1, maximum: 80, description: "search only: at most this many hits per kind (default 20)" },
      tests: { type: "boolean", description: "Include test files (default false)" },
      projectId: str(PROJECT_ID_FIELD),
    }, ["action"]),
    handler: async (a) => {
      if (!CODEMAP_ACTIONS.includes(a.action)) throw new Error(`cbase_codemap knows ${CODEMAP_ACTIONS.join(", ")}.`);
      const projectId = await pidFor(a);
      const r = await api("POST", `/api/projects/${enc(projectId)}/lsp/codemap/query${qs({ chat: process.env.CBASE_CHAT_ID })}`, {
        action: a.action, query: a.query, function: a.function, file: a.file, depth: a.depth, limit: a.limit, tests: a.tests,
      });
      return { __content: [{ type: "text", text: String(r?.text ?? "") }] };
    },
  },
];

export { CODEMAP_ACTIONS, CODEMAP_DEPTH_MAX, LSP_CHANGE, LSP_READ, workspaceTools };
