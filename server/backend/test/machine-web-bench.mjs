// The real web interface in front of the real parts of machine-whole-bench.mjs: its chat pane and "Your machines", mounted together (component-bench.mjs of
// the web), every request and every event stream goes to the gateway with the cookie of the person. Not a .test.js.
//
//   withPage(a, { projects }, run)    run(p); a: of withAll. p: { b, q, see(sel), gone(sel), press(sel), says(text), text(), go(chat), send(text), menu() }
// Waiting is for what the page shows, as long as it takes: another process answers, so no number of turns of the page says that nothing comes any more.
import http from "node:http";
import { bench, endBundler } from "../../../web/test/fixtures/component-bench.mjs";
import { waitForTruthy } from "./agent-harness.mjs";

const ENTRY = `export { ChatPane } from "@/components/chat/ChatPane";
export { MachinesSettings } from "@/components/settings/MachinesSettings";
export { PromptProvider } from "@/components/Prompts";
export { GatewayContext } from "@/lib/gateway-user";`;

/** The `EventSource` of a browser: named events, and after an end the connection again, from the last id. */
function sourceOf(base, cookie, open) {
  return class {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
    #listeners = {}; #last = ""; #req = null; #again = null;
    constructor(address) { this.url = String(address); this.readyState = 0; open.add(this); this.#connect(); }
    addEventListener(k, f) { (this.#listeners[k] ??= []).push(f); }
    removeEventListener(k, f) { this.#listeners[k] = (this.#listeners[k] ?? []).filter((x) => x !== f); }
    close() { this.readyState = 2; open.delete(this); clearTimeout(this.#again); this.#req?.destroy(); }
    #tell(k, e) { for (const f of this.#listeners[k] ?? []) f(e); this[`on${k}`]?.(e); }
    #lost() {
      if (this.readyState === 2 || this.#again) return;
      this.readyState = 0;
      this.#tell("error", {});
      this.#again = setTimeout(() => { this.#again = null; this.#connect(); }, 50);
    }
    #connect() {
      if (this.readyState === 2) return;
      this.#req = http.get(new URL(this.url, base), { headers: { cookie, accept: "text/event-stream", ...(this.#last ? { "last-event-id": this.#last } : {}) }, agent: false }, (res) => {
        if (res.statusCode !== 200) { res.resume(); this.#lost(); return; }
        this.readyState = 1;
        this.#tell("open", {});
        let rest = "";
        res.setEncoding("utf8").on("data", (d) => {
          const blocks = (rest + d).split("\n\n");
          rest = blocks.pop();
          for (const block of blocks) {
            const of = (k) => block.split("\n").filter((l) => l.startsWith(`${k}:`)).map((l) => l.slice(k.length + 1).replace(/^ /, ""));
            if (of("id").length) [this.#last] = of("id");
            if (of("data").length) this.#tell(of("event")[0] || "message", { data: of("data").join("\n"), lastEventId: this.#last });
          }
        }).on("close", () => this.#lost());
      }).on("error", () => this.#lost());
    }
  };
}

export async function withPage(a, { projects, replace }, run) {
  const real = globalThis.fetch;
  const cookie = `cbase_gw=${a.gw.users.createSession(a.gw.ada.id)}`;
  const b = await bench({ entry: ENTRY, replace });
  const ofPage = globalThis.fetch, open = new Set();
  globalThis.fetch = (address, o) => (String(address).startsWith("/") ? ofPage : real)(address, o); // the test asks with whole addresses
  globalThis.EventSource = b.w.EventSource = sourceOf(a.gw.base, cookie, open);
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
    b.on(method, /^\/.*/, ([address], body) => real(`${a.gw.base}${address}`, { method, headers: { cookie, connection: "close", ...(body === undefined || body === null ? {} : { "content-type": "application/json" }) },
      ...(body === undefined || body === null ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) }));
  }
  const q = (sel) => b.doc.querySelector(sel);
  const see = (sel) => waitForTruthy(() => q(sel), `${sel} on the page`);
  const p = {
    b, q, see, gone: (sel) => waitForTruthy(() => !q(sel), `${sel} is gone`), text: () => b.doc.body.textContent,
    says: (text) => waitForTruthy(() => (text.test ? text.test(p.text()) : p.text().includes(text)), `"${text}" on the page`),
    press: async (sel) => { await waitForTruthy(() => q(sel) && !q(sel).disabled, `${sel} can be pressed`); b.click(q(sel)); },
    go: async ({ id }) => {
      const { title } = (await a.as("GET", `/api/chats/${id}`)).json;
      b.click(await waitForTruthy(() => [...b.doc.querySelectorAll("span.block")].find((x) => x.textContent === title && !x.closest("[role=tab]")), `${title} in the list`));
      await waitForTruthy(() => [...open].some((s) => s.readyState === 1 && s.url.includes(id)), `${title} is open`);
      await b.settle();
    },
    send: async (words) => {
      const field = await see("form textarea");
      b.type(field, words);
      await waitForTruthy(() => q("form textarea").value === words, "typed");
      q("form textarea").closest("form").dispatchEvent(new b.w.Event("submit", { bubbles: true, cancelable: true }));
      await waitForTruthy(() => q("form textarea").value === "", "sent");
    },
    menu: async () => b.click(await see("[data-chat-instance]")),
  };
  const { GatewayContext, PromptProvider, ChatPane, MachinesSettings } = b.M;
  const { id, name, path, createdAt } = a.ctx.ws;
  b.render(b.h(GatewayContext.Provider, { value: { user: { username: "ada", role: "user" }, logout() {}, info: {} } },
    b.h(PromptProvider, null, b.h(MachinesSettings, {}), b.h(ChatPane, { workspace: { id, name, path, createdAt, projects } }))));
  try { await run(p); } finally {
    for (const s of [...open]) s.close();
    await b.close();
    await endBundler(); // agent-harness.mjs ends every process below this one
    globalThis.fetch = real;
  }
}
