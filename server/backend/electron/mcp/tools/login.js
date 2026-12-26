// MCP tool: a person signs in for the agent — `cbase_login`. It never sees a password: the server measures the form in the agent's
// own browser, a person approves (or a standing permission does), and the value goes sealed past the agent into the page
// (server/vault/). There is deliberately no argument for a password or a code.
//
// Who sees it: every run except the outer loop (../visibility.js OUTER_LOOP_LOCKED) and named sets, subagents and workflow agents
// included — and only with the marker CBASE_LOGIN, which toolchain/mcp-config.js writes where somebody can answer and fill in
// (server/vault/seam.js loginOffered). The group stands LAST in the catalog (../catalog.js). Description fixed (prompt cache).
import { api, enc, needChat, obj, str } from "../lib.js";

const loginTools = [
  {
    name: "cbase_login",
    description: "Asks a person to sign in on the page that is open in your browser, without you ever seeing the password."
      + " First open the sign-in page, so that the field for the user name, the password or the one-time code is visible; then call this. The website is measured, not taken from you."
      + " The answer is {status, site, note}, never a value: signed_in — go on; declined, taken_over (a person did it by hand) or why it cannot be done."
      + " `waiting` means that a person has to answer, which can take minutes or days: do what the note says, usually end your turn at once: you are woken with the result. Do not ask again, do not poll."
      + " After `declined` do not ask again for this website until the person has written to you."
      + " Never ask for a password or a code in the chat, and never type one yourself that you found somewhere.",
    inputSchema: obj({
      reason: str("one sentence for the person: what you need the sign-in for. Shown as your words. No secrets."),
      url: str("which page it is about, if several are open in your browser (optional)"),
      account: str("which account would fit, e.g. a user name (optional; the person decides)"),
    }, ["reason"]),
    handler: (a) => api("POST", `/api/chats/${enc(needChat())}/login`, {
      reason: a.reason, url: a.url, account: a.account, ...(process.env.CBASE_PROFILE_KEY ? { ofProfile: process.env.CBASE_PROFILE_KEY } : {}),
    }),
  },
];

export { loginTools };
