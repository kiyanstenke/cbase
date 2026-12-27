// The card of a sign-in an agent waits for: ONE reader for the loader (`buildBubbles`), the coding chat's reducer
// (components/chat/chatBubbles.ts) and the list of the open ones. Sheet: server/backend/electron/server/vault/wire.js; every test case
// comes from its fixture (server/backend/test/fixtures/login-wire/cases.json).
//
// The history row of role `login` (text = the card as JSON) and the event `{ type: "harness", subtype: "login", card }` carry the same
// card. Every change comes as a whole card: the first one with an `id` sets the place, every later one replaces the content. No value of
// a sign-in is ever in it. Counterpart: components/LoginCard.tsx.
//
// A leaf module without imports (reducer.test.mjs compiles chatBubbles.ts with its relative imports without tsconfig).

export const LOGIN_ROLE = "login";
export const LOGIN_SUBTYPE = "login";

export type LoginState = "waiting" | "needs_code" | "signing_in" | "result" | "declined" | "taken_over" | "withdrawn";
/** `anew` stands in place of `done` while the browser is kept locked for a one-time code. */
export type LoginAction = "confirm" | "decline" | "done" | "anew";
export type LoginField = "username" | "password" | "code" | "new-password";
export type LoginCardData = {
  id: string;
  /** What the gateway opens. Changes within a card (the one-time code is a request of its own); null = the card is over. */
  requestId: string | null;
  /** A state or status a newer server invents stays as it is: the card then shows the website and what `actions` offers. */
  state: LoginState | (string & {});
  status: string | null;
  purpose: string;
  fields: LoginField[];
  origin: string; topOrigin: string; site: string;
  /** Both the agent's own words: shown as a quotation, never as something cbase says. */
  reason: string; account: string | null;
  /** What belongs to `status`: how many characters the field takes (`too_long`), the host of a certificate warning; null = none, or nothing of that form. */
  detail: string | null;
  chatId: string; agentId: string | null; agentName: string | null;
  open: boolean; actions: LoginAction[];
  createdAt: number; updatedAt: number; endedAt: number | null;
};

const asObject = (raw: unknown): Record<string, unknown> | null => {
  let o: unknown = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch { return null; } }
  return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
};
const str = (x: unknown): string => (typeof x === "string" ? x : "");
/** Words of an agent, or of a page through it. They stand in a block of their own (components/vault/AgentWords.tsx), a name in one line between quotation marks (`fewWords`); nothing in them may end
 *  the quotation or look like a line of cbase: every white space is one space, invisible letters and those that turn the direction of the text around are gone, quotation
 *  marks become plain ones, ornamental ones and two single ones in a row as well. Cut to a length, which shows. */
const words = (x: unknown, max: number): string => {
  const text = [...str(x).replace(/[\p{Cc}\s]+/gu, " ").replace(/[\p{Cf}\p{Co}\p{Default_Ignorable_Code_Point}\u2800]/gu, "")
    .replace(/["\u201c-\u201f\u2033\u2034\u2036\u2037\u2057\u02ba\u02dd\u02ee\u02f5\u02f6\u05f4\u1cd3\u3003\u00ab\u00bb\u2039\u203a\u275b-\u275e\u2e42\u301d-\u301f\uff02\u{1f676}-\u{1f678}]/gu, "'").replace(/['`\u00b4\u2018-\u201b\u2032\u2035\u02b9\u02bb\u02bc\u055a\u05f3\ua78b\ua78c\uff07]['`\u00b4\u2018-\u201b\u2032\u2035\u02b9\u02bb\u02bc\u055a\u05f3\ua78b\ua78c\uff07]+/gu, "'").replace(/ {2,}/g, " ").trim()];
  return text.length > max ? `${text.slice(0, max - 1).join("")}…` : text.join("");
};
/** The reason of a request, where no card says it: the gateway hands it on as the agent wrote it. */
export const reasonOf = (x: unknown): string => words(x, 500);
/** Words of an agent beside a sentence of cbase, in a line that is cut: too few to say anything in its voice. */
export const fewWords = (text: string): string => {
  const few = text.split(" ").slice(0, 3).join(" "), short = [...few].slice(0, 24).join("");
  return short === text ? `“${text}”` : `“${short.trimEnd()}…”`;
};
/** A website is an origin, exactly as a browser writes it; anything else could be drawn as something it is not. */
const originOf = (x: unknown): string => { try { const u = new URL(str(x)); return /^https?:$/.test(u.protocol) && u.origin === x ? u.origin : ""; } catch { return ""; } };
/** `detail` in the form its status has; anything else is none and is not drawn. */
export const detailOf = (status: unknown, x: unknown): string | null => {
  if (status === "too_long") return typeof x === "string" && /^[1-9]\d{0,5}$/.test(x) && x !== "1" ? x : null;
  return status === "certificate_warning" && typeof x === "string" && x.length <= 260 && originOf(`https://${x}`) ? x : null;
};
const orNull = (x: unknown): string | null => (typeof x === "string" && x ? x : null);
const ms = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const some = <T extends string>(all: readonly T[], x: unknown): T[] => (Array.isArray(x) ? all.filter((a) => x.includes(a)) : []);

/** The card from a history row (JSON text), an event or the list. `null` if it is none: without an id or websites there is nothing to show. */
export function readLoginCard(raw: unknown): LoginCardData | null {
  const c = asObject(raw);
  const origin = originOf(c?.origin), topOrigin = originOf(c?.topOrigin);
  if (!c || !str(c.id) || !origin || !topOrigin) return null;
  const requestId = orNull(c.requestId), open = c.open === true && requestId !== null;
  return {
    id: str(c.id), requestId: open ? requestId : null, state: str(c.state), status: orNull(c.status), purpose: str(c.purpose), fields: some(["username", "password", "code"], c.fields),
    origin, topOrigin, site: new URL(origin).host, reason: reasonOf(c.reason), account: words(c.account, 320) || null, detail: detailOf(c.status, c.detail),
    chatId: str(c.chatId), agentId: orNull(c.agentId), agentName: words(c.agentName, 40) || null, open, actions: open ? some(["confirm", "decline", "done", "anew"], c.actions) : [],
    createdAt: ms(c.createdAt), updatedAt: ms(c.updatedAt), endedAt: typeof c.endedAt === "number" ? c.endedAt : null,
  };
}

/** Of two pictures of the same card the later one. The stream brings them in order; an answer to a request may come behind its event. */
export const laterCard = (a: LoginCardData, b: LoginCardData): LoginCardData => (b.updatedAt >= a.updatedAt ? b : a);

/** Does it wait for a person right now? While a form is being filled in it is open, but there is nothing to do. */
export const loginWaits = (c: LoginCardData | null | undefined): boolean => !!c?.open && c.actions.length > 0;

/** The open cards after another picture of one: over = gone, new = at the end. */
export function openAfter(open: LoginCardData[], card: LoginCardData): LoginCardData[] {
  if (!card.open) return open.some((c) => c.id === card.id) ? open.filter((c) => c.id !== card.id) : open;
  return open.some((c) => c.id === card.id) ? open.map((c) => (c.id === card.id ? laterCard(c, card) : c)) : [...open, card];
}

type LoginBubble = { role: string; login?: LoginCardData };
/** An older page of the history comes before the open one (`loadOlder`): a card whose first row lies in that page has its place there and
 *  leaves the one it had in the window, with the later content. */
export function loginsToOlder<B extends LoginBubble>(page: B[], shown: B[]): { page: B[]; shown: B[] } {
  const here = new Map(page.flatMap((b) => (b.login ? [[b.login.id, b] as const] : [])));
  const moved = new Map(shown.flatMap((b) => (b.login && here.has(b.login.id) ? [[b.login.id, b.login] as const] : [])));
  if (!moved.size) return { page, shown };
  return {
    page: page.map((b) => { const m = b.login && moved.get(b.login.id); return m ? { ...b, login: laterCard(b.login!, m) } : b; }),
    shown: shown.filter((b) => !b.login || !moved.has(b.login.id)),
  };
}
