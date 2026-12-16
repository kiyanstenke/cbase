// MCP tools of a code map question thread (cbase_instance_http). Offered ONLY to a run with the named set "question"
// (visibility.js lockedForToolset, toolsets.js); the server checks the same (server/questions/http.js, 403). Appended last in the
// catalog so the prefix of every other run stays the same.

import { api, enc, int, needChat, obj, str } from "../lib.js";

// The second copy of HTTP_METHODS from server/questions/contract.js (this process never imports the server tree); bound in
// server/backend/test/questions.test.js.
const HTTP_METHODS = Object.freeze(["GET", "HEAD", "OPTIONS"]);

const questionTools = [
  {
    name: "cbase_instance_http",
    description: "Sends a read-only HTTP request (GET, HEAD or OPTIONS) to a running service of this project, to see what an endpoint really answers."
      + " Only the ports registered for the project's services (cbase_ports_list) in the instance of this thread — not the internet, not other projects."
      + " Headers are free: take a token from cbase_vars_get if the endpoint needs one. 10 s timeout; the body is cut after 64 KB, and the answer says so."
      + " The answer carries status, headers and body.",
    inputSchema: obj({
      method: { type: "string", enum: [...HTTP_METHODS], description: "GET | HEAD | OPTIONS" },
      port: int("a registered port of the project (cbase_ports_list)"),
      path: str("the path with query, starting with / (e.g. /api/health?x=1)"),
      headers: { type: "object", additionalProperties: { type: "string" }, description: "request headers (optional)" },
    }, ["method", "port", "path"]),
    handler: async (a) => {
      return api("POST", `/api/questions/${enc(needChat())}/http`, { method: a.method, port: a.port, path: a.path, headers: a.headers || {} });
    },
  },
];

export { questionTools };
