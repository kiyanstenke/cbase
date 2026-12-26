// The one stack of open sheets (lib/modal-room.ts), on the real kit `Modal`, the real `Menu` and the real questions: whatever is not the top
// sheet or opened from it is out of reach, also what arrives later; a sheet nobody asked for waits; the focus goes in, stays in, comes back.
//
// Sabotaged, each red here: the list at the end.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { bench } from "./fixtures/component-bench.mjs";
import { noticed } from "./fixtures/vault-ui.mjs";

const ENTRY = `
  import { useRef, useState } from "react";
  import { createPortal } from "react-dom";
  import { Menu, MenuEntry, Modal } from "@/components/CbKit";
  import { PromptProvider, useConfirm, usePrompt } from "@/components/Prompts";
  import { ImageLightbox } from "@/components/ImageLightbox";
  export { flushSync } from "react-dom";
  export { takeFocus } from "@/lib/modal-room";
  const Late = ({ name, set, z, children }) => <Modal onClose={() => set(name, false)} label={name} z={z}><input data-in={name} autoFocus /><button data-close={name} onClick={() => set(name, false)}>close</button>{children}</Modal>;
  function Asks({ n }) {
    const question = useConfirm(), ask = usePrompt(), [said, setSaid] = useState("");
    return <>
      <button data-ask={n} onClick={async () => setSaid(String(await question("sure " + n)))}>ask</button>
      <button data-ask-late={n} onClick={() => { globalThis.answer = async () => setSaid(String(await question("late " + n))); }}>ask later</button>
      <button data-ask-text={n} onClick={async () => setSaid(String(await ask("name " + n, "old")))}>ask for a text</button>
      <i data-said={n}>{said}</i>
    </>;
  }
  /** Draws its own sheet and asks about it before it closes: \`own\` given to the question or not. */
  function Draws({ name, set, own: bound }) {
    const own = useRef(null), question = useConfirm(bound ? own : undefined);
    const close = async () => { if (await question("discard " + name)) set(name, false); };
    return <Modal own={own} onClose={() => void close()} label={name}><input data-in={name} /><button data-close={name} onClick={() => set(name, false)}>close</button>
      <button data-later={name} onClick={() => { globalThis.answer = close; }}>later</button></Modal>;
  }
  function Pop() { const [on, setOn] = useState(false); return <><button data-pop onClick={() => setOn(!on)}>pop</button>{on && createPortal(<div data-popped><div className="cb-pop"><input data-pop-in autoFocus /></div></div>, document.body)}</>; }
  function View() {
    const [on, setOn] = useState({});
    const set = globalThis.set = (name, v = true) => setOn((o) => ({ ...o, [name]: v }));
    const is = (n) => on[n];
    return <>
      <button data-open-a onClick={() => set("a")}>open</button>
      <button data-open-field onClick={() => set("field")}>field</button>
      <button data-open-image onClick={() => set("image")}>image</button>
      <input data-page />
      {!is("gone") && <Menu label="more"><MenuEntry label="open from the menu" onClick={() => set("a")} /></Menu>}
      <button data-goes onClick={() => { set("a"); set("gone"); }}>goes</button>
      <Asks n="page" />
      {is("a") && <Modal onClose={() => set("a", false)} label="a" z="z-[70]"><button data-a1 onClick={() => set("b")}>second</button><input data-a2 /><button data-a3 disabled>off</button><button data-a4 onClick={() => set("a", false)}>close a</button>
        <button data-swap onClick={() => { set("a", false); set("low"); }}>swap</button><Asks n="sheet" /><Pop />
        {is("child") && <Late name="child" set={set} />}
      </Modal>}
      {is("b") && <Modal onClose={() => set("b", false)} label="b"><button data-b1 onClick={() => set("a", false)}>close a below</button><button data-b2 onClick={() => set("b", false)}>close b</button><button data-b3 onClick={() => { set("b", false); set("low"); }}>next</button></Modal>}
      {is("field") && <Modal onClose={() => set("field", false)} label="field"><input data-auto autoFocus /></Modal>}
      {is("draws") && <Draws name="draws" set={set} />}
      {is("knows") && <Draws name="knows" set={set} own />}
      {is("low") && <Late name="low" set={set} z="z-50" />}
      {is("low2") && <Late name="low2" set={set} z="z-50" />}
      {is("outer") && <Modal onClose={() => set("outer", false)} label="outer"><Late name="inner" set={set} /></Modal>}
      {is("image") && <ImageLightbox src="x.png" alt="picture" onClose={() => set("image", false)} />}
    </>;
  }
  export const Page = () => <PromptProvider><View /></PromptProvider>;`;

async function world(work, replace) {
  const b = await bench({ entry: ENTRY, replace });
  try {
    const q = (s) => b.doc.querySelector(s), press = async (s) => { q(s).focus(); b.click(q(s)); await b.settle(); };
    const tab = (shift = false) => !b.key(b.doc.activeElement, "Tab", { shiftKey: shift }); // → whether the sheet took it
    const toasts = b.doc.createElement("div");
    toasts.setAttribute("data-over-modal", ""); b.doc.body.append(toasts);
    b.render(b.h(b.M.Page));
    await b.until(() => q("[data-open-a]"), "the page");
    /** A press counts until the next timer (`pressed`), and `settle` can be over before that. Timers of one length fire in their order: this one
     *  after that of the press, an order and no waiting time. */
    const pressOver = () => { let over = false; setTimeout(() => { over = true; }, 0); return b.until(() => over, "the end of the press"); };
    /** By itself: an answer of the server, a timer. */
    const byItself = async (name) => { await b.settle(); await pressOver(); globalThis.set(name); await b.settle(); };
    /** The server answers what was asked with "ask later", `times` times at once. */
    const answered = async (times = 1) => { await pressOver(); for (let i = 0; i < times; i++) void globalThis.answer(); await b.settle(); };
    await work({ b, q, press, tab, toasts, byItself, answered, root: q("#root"), at: () => b.doc.activeElement, dialog: (l) => q(`[aria-modal="true"][aria-label="${l}"]`) });
  } finally { await b.close(); }
}

const TESTS = {
  "the page behind a sheet is out of reach as long as one sheet stands over it": async ({ b, q, press, root, toasts, dialog }) => {
    await press("[data-open-a]");
    assert.ok(root.hasAttribute("inert"), "the page can still be reached");
    assert.ok(!toasts.hasAttribute("inert"), "what belongs over every sheet is not behind it");
    assert.ok(!dialog("a").hasAttribute("inert"));
    await press("[data-a1]");
    assert.ok(dialog("a").hasAttribute("inert"), "the lower sheet can still be reached");
    assert.ok(!dialog("b").hasAttribute("inert"));
    // The lower one closes first.
    await press("[data-b1]");
    assert.ok(!dialog("a"));
    assert.ok(root.hasAttribute("inert"), "the page came back under an open sheet");
    await press("[data-b2]");
    assert.equal(b.doc.querySelectorAll("[inert]").length, 0, "something stayed out of reach");
  },

  "what comes to the body while a sheet stands is behind it too, and what somebody else made inert stays so": async ({ b, q, press }) => {
    const theirs = b.doc.createElement("div"), late = b.doc.createElement("div");
    theirs.setAttribute("inert", "");
    late.innerHTML = "<input data-late-field>";
    b.doc.body.append(theirs);
    await press("[data-open-a]");
    b.doc.body.append(late);
    q("[data-late-field]").focus();
    assert.ok(q('[aria-label="a"]').contains(b.doc.activeElement), "a field that has just arrived took the focus out of the sheet");
    const quiet = b.doc.createElement("div");
    b.doc.body.append(quiet);
    await b.settle();
    assert.ok(late.hasAttribute("inert") && quiet.hasAttribute("inert"), "it can be reached");
    await press("[data-a4]");
    assert.ok(!late.hasAttribute("inert"));
    assert.ok(theirs.hasAttribute("inert"), "that was not ours to take away");
  },

  "a sheet nobody asked for waits until the one in use is closed, and they come in their order": async ({ b, q, press, byItself, at, dialog }) => {
    await press("[data-open-a]");
    q("[data-a2]").focus();
    await byItself("low");
    await byItself("low2");
    assert.ok(!dialog("low") && !dialog("low2"), "it is drawn over or under the sheet in use");
    assert.ok(at() === q("[data-a2]"), "it took the cursor");
    assert.ok(!dialog("a").hasAttribute("inert"), "the sheet in use is out of reach");
    b.doc.addEventListener("keydown", () => { b.M.flushSync(() => globalThis.set("field")); }, { once: true });
    b.key(at(), "x"); await b.settle();
    assert.ok(!dialog("field"), "a letter typed is no wish for a sheet");
    await press("[data-a4]");
    assert.ok(dialog("low") && !dialog("low2") && !dialog("field"), "not one after the other");
    assert.ok(at() === q('[data-in="low"]'), "it has the focus now");
    await press('[data-close="low"]');
    assert.ok(dialog("low2") && !dialog("field"));
    globalThis.set("field", false); await b.settle();
    await press('[data-close="low2"]');
    assert.ok(!dialog("field"), "it was called off while it waited");
    assert.equal(b.doc.querySelectorAll("[inert]").length, 0);
    await byItself("low");
    assert.ok(dialog("low"), "the one called off holds the page");
  },

  "a sheet asked for in the top one opens at once": async ({ press, byItself, dialog }) => {
    await press("[data-open-a]");
    await press("[data-a1]");
    assert.ok(dialog("b"), "the press opened nothing");
    // The one that follows from the press in `b` belongs to what is under `b`.
    await press("[data-b3]");
    assert.ok(!dialog("b") && dialog("low"), "the next step after a closed sheet waits for nothing");
    await press('[data-close="low"]');
    await byItself("child");
    assert.ok(dialog("child"), "what is drawn in the sheet belongs to it");
  },

  "the layer of a sheet is lifted over the one it was opened from": async ({ b, press, dialog }) => {
    const css = b.doc.createElement("style");
    css.textContent = ".z-\\[70\\] { z-index: 70 } .z-50 { z-index: 50 }";
    b.doc.head.append(css);
    await press("[data-open-a]");
    await press("[data-a1]");
    const z = (l) => Number(b.w.getComputedStyle(dialog(l)).zIndex);
    assert.equal(z("a"), 70);
    assert.ok(z("b") > 70, `the sheet lies under the one it was opened from: ${z("b")}`);
  },

  "a sheet that takes the place of another comes before one that waits": async ({ press, byItself, dialog }) => {
    await press("[data-open-a]");
    await byItself("low2");
    await press("[data-swap]");
    assert.ok(dialog("low") && !dialog("low2"), "the waiting one slipped in between");
    await press('[data-close="low"]');
    assert.ok(dialog("low2"));
  },

  "two sheets that are mounted together, one in the other": async ({ byItself, dialog, press }) => {
    await byItself("outer");
    assert.ok(dialog("outer") && dialog("inner"));
    assert.ok(dialog("outer").hasAttribute("inert") && !dialog("inner").hasAttribute("inert"), "the outer one lies on top");
    await press('[data-close="inner"]');
  },

  "a question asked in a sheet stands over it, one from elsewhere waits": async ({ answered, b, q, press, dialog, at }) => {
    await press("[data-open-a]");
    await press('[data-ask="sheet"]');
    const over = q('[role="alertdialog"]');
    assert.ok(over && !over.hasAttribute("inert") && dialog("a").hasAttribute("inert"), "the question can be reached and the sheet not");
    assert.equal(at().textContent, "OK");
    let taken = null;
    b.w.addEventListener("keydown", (e) => { taken = e.defaultPrevented; }, { once: true });
    b.key(at(), "Escape"); await b.settle();
    assert.equal(taken, true, "what listens on the window (the settings) closes too");
    assert.equal(q('[data-said="sheet"]').textContent, "false");
    assert.ok(dialog("a"), "one press of Escape closed both");
    // After an answer of the server: still from this sheet.
    await press('[data-ask-late="sheet"]');
    await answered();
    assert.ok(q('[role="alertdialog"]'));
    b.click(b.button("OK")); await b.settle();
    assert.equal(q('[data-said="sheet"]').textContent, "true");
    await press('[data-ask-text="sheet"]');
    assert.equal(at().value, "old");
    b.type(at(), "new"); b.click(b.button("OK")); await b.settle();
    assert.equal(q('[data-said="sheet"]').textContent, "new");
    await press("[data-a4]");
    // From the page, and by then a sheet is in use.
    await press('[data-ask-late="page"]');
    await press("[data-open-a]");
    await answered(2);
    assert.ok(!q('[role="alertdialog"]'), "the question lies over a sheet it has nothing to do with");
    await press("[data-a4]");
    assert.equal(b.doc.querySelectorAll('[role="alertdialog"]').length, 1, "one after the other");
    b.click(b.button("Cancel")); await b.settle();
    assert.equal(b.doc.querySelectorAll('[role="alertdialog"]').length, 1, "the second question is lost");
    b.click(b.button("Cancel")); await b.settle();
    assert.ok(!q('[role="alertdialog"]'));
  },

  "a key while nothing has the focus belongs to the sheet, and its question does not come after it": async ({ b, q, byItself, dialog, at }) => {
    await byItself("draws");
    for (const target of [b.doc.body, b.doc.documentElement]) {
      at().blur();
      assert.ok(at() === b.doc.body);
      b.key(target, "Escape"); await b.settle();
      assert.ok(q('[role="alertdialog"]'), "the question waits behind the sheet it is about");
      b.click(b.button("Cancel")); await b.settle();
    }
    b.click(q('[data-close="draws"]')); await b.settle();
    assert.ok(!dialog("draws") && !q('[role="alertdialog"]'), "asked about a sheet that is gone");
  },

  "a component that draws its own sheet asks from that one, also after an answer of the server": async ({ answered, b, q, press, byItself, dialog }) => {
    await byItself("knows");
    await press('[data-later="knows"]');
    await answered();
    assert.ok(q('[role="alertdialog"]') && dialog("knows").hasAttribute("inert"), "it waits for its own sheet");
    b.click(b.button("OK")); await b.settle();
    assert.ok(!dialog("knows") && !q('[role="alertdialog"]'));
  },

  "what the app did not make is left alone: the list of a password manager over a field": async ({ b, q, press, at }) => {
    const [before, after, router] = ["my-manager", "my-manager", "next-route-announcer"].map((x) => { const el = b.doc.createElement(x); el.innerHTML = "<button>fill</button>"; return el; });
    b.doc.body.append(before);
    await press("[data-open-a]");
    b.doc.body.append(after, router); await b.settle();
    assert.deepEqual([before, after, router].map((x) => x.hasAttribute("inert")), [false, false, true]);
    after.firstChild.focus();
    assert.ok(at() === after.firstChild, "taken back into the sheet");
    await press("[data-a4]");
    assert.ok(!q("#root").hasAttribute("inert"));
  },

  "a list opened from the sheet can be used, one that stood there before cannot": async ({ b, q, press, at, dialog }) => {
    const old = b.doc.createElement("div");
    old.className = "cb-pop"; b.doc.body.append(old);
    await press("[data-open-a]");
    assert.ok(old.hasAttribute("inert"), "a list of the page behind");
    await press("[data-pop]");
    assert.ok(!q("[data-popped]").hasAttribute("inert"), "the list of the sheet is out of reach");
    assert.ok(at() === q("[data-pop-in]"), "its field did not get the focus");
    await press("[data-a1]");
    assert.ok(q("[data-popped]").hasAttribute("inert"), "it belongs to the sheet below");
    await press("[data-b2]");
    assert.ok(!q("[data-popped]").hasAttribute("inert") && dialog("a"));
  },

  "a picture over the page is a sheet like the others": async ({ b, q, press, root, at }) => {
    await press("[data-open-image]");
    assert.ok(root.hasAttribute("inert") && q('[aria-label="picture"]').contains(at()));
    b.key(at(), "Escape"); await b.settle();
    assert.ok(!q('[aria-label="picture"]') && at() === q("[data-open-image]"));
  },

  "a menu opened from a sheet, and a sheet opened from a menu": async ({ b, q, press, root, at }) => {
    await press('[aria-label="more"]');
    const entry = q('[role="menuitem"]');
    await b.until(() => at() === q('[role="menu"]') || at() === entry, "the focus in the menu");
    b.click(entry); await b.settle();
    assert.ok(root.hasAttribute("inert"));
    await press("[data-a4]");
    assert.ok(at() === q('[aria-label="more"]'), "the menu is gone: its button has the focus again");
  },

  "the focus goes into the sheet, to a field that wants it, and back to where it came from": async ({ b, q, press, at, dialog }) => {
    await press("[data-open-a]");
    assert.ok(dialog("a").contains(at()), "the focus stayed behind the sheet");
    await press("[data-a1]");
    assert.ok(dialog("b").contains(at()));
    await press("[data-b2]");
    assert.ok(at() === q("[data-a1]"), "the focus is somewhere else");
    await press("[data-a4]");
    assert.ok(at() === q("[data-open-a]"), "the focus is somewhere else");
    await press("[data-open-field]");
    assert.ok(at() === q("[data-auto]"), "the field asked for it itself");
    b.key(q("[data-auto]"), "Escape"); await b.settle();
    assert.ok(at() === q("[data-open-field]"), "the focus is somewhere else");
  },

  // jsdom draws nothing: the rule stands in the style sheet, and the sheet that holds the focus is one it is written for.
  "a sheet that holds the focus itself has no ring around it": async ({ press, at, dialog }) => {
    const css = fs.readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8"), quiet = /([^{}]*)\{\s*outline: none;\s*\}/g;
    const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(quiet)].flatMap((m) => m[1].split(",").map((x) => x.trim())).filter((x) => x.endsWith(":focus-visible"));
    await press("[data-open-a]");
    const sheet = at();
    assert.ok(dialog("a").contains(sheet) && sheet.tabIndex === -1, "the sheet itself has the focus");
    assert.ok(rules.some((x) => sheet.matches(x.replace(/:focus-visible$/, ""))), "the global ring runs around the whole sheet");
  },

  "Tab goes around inside the sheet": async ({ q, press, tab, at, dialog }) => {
    await press("[data-open-a]");
    const last = q('[data-pop]');
    last.focus();
    assert.ok(tab(), "Tab left the sheet at its end");
    assert.ok(at() === q("[data-a1]"), "the focus is somewhere else");
    assert.ok(tab(true), "Shift+Tab left the sheet at its beginning");
    assert.ok(at() === last);
    q("[data-a2]").focus();
    assert.ok(!tab(), "in the middle the browser does it");
    dialog("a").firstElementChild.focus();
    assert.ok(tab(true), "from the sheet itself backwards");
    assert.ok(at() === last, "the focus is somewhere else");
  },

  "a field that takes the focus unasked: not from another field, not out of a sheet, and afterwards after all": async ({ b, q, press, byItself, at }) => {
    const field = b.doc.createElement("textarea"), other = b.doc.createElement("input");
    q("#root").append(field, other);
    const take = () => b.M.takeFocus(field, { yields: true });
    assert.equal(take(), true);
    q("[data-open-a]").focus();
    assert.equal(take(), true, "a button is no field");
    other.focus();
    assert.equal(take(), false, "somebody is typing there");
    assert.equal(b.M.takeFocus(field), true, "asked for by something the person did");
    // The sheet was opened from a button: the focus goes back there.
    await press("[data-open-a]");
    assert.equal(take(), false, "a sheet is open");
    await press("[data-a4]");
    assert.ok(at() === q("[data-open-a]"));
    // It came by itself, nothing had the focus: the field that was refused gets it.
    at().blur();
    await byItself("low");
    assert.equal(take(), false);
    globalThis.set("low", false); await b.settle();
    assert.ok(at() === field, "the field never gets the focus");
    // The field had it for a moment, before a sheet mounted with it took it away; a press since then ends the wish.
    field.blur(); take(); field.blur();
    await byItself("low"); globalThis.set("low", false); await b.settle();
    assert.ok(at() === field);
    take(); b.click(q("[data-page]")); field.blur();
    await byItself("low"); globalThis.set("low", false); await b.settle();
    assert.ok(at() === b.doc.body, "an old wish took the focus");
  },
};
for (const [name, work] of Object.entries(TESTS)) test(name, () => world(work));

const ROOM = "lib/modal-room.ts", PROMPTS = "components/Prompts.tsx";
const cut = (old, with_ = "") => [[old, with_]];
test("sabotages: each wrong room is noticed", async () => {
  for (const [name, file, change, by] of [
    ["nothing is made inert", ROOM, cut('x.setAttribute("inert", "");'), "the page behind a sheet is out of reach as long as one sheet stands over it"],
    ["hosts over every sheet are behind it", ROOM, cut(' || x.hasAttribute("data-over-modal")'), "the page behind a sheet is out of reach as long as one sheet stands over it"],
    ["no eye on what arrives later", ROOM, cut("watcher!.observe(document.body, { childList: true }); "), "what comes to the body while a sheet stands is behind it too, and what somebody else made inert stays so"],
    ["what others made inert is freed", ROOM, cut('else if (!x.hasAttribute("inert")) { ours', "else { ours"), "what comes to the body while a sheet stands is behind it too, and what somebody else made inert stays so"],
    ["the focus may leave with a new node", ROOM, cut("  settle();\n  hold(top);\n"), "what comes to the body while a sheet stands is behind it too, and what somebody else made inert stays so"],
    ["every sheet opens at once", ROOM, cut("  if (!top) return true;", "  return true;"), "a sheet nobody asked for waits until the one in use is closed, and they come in their order"],
    ["a letter counts as a press", ROOM, cut('if (k.key.length === 1 && k.key !== " " && !k.metaKey && !k.ctrlKey) return;'), "a sheet nobody asked for waits until the one in use is closed, and they come in their order"],
    ["a press in the sheet counts for nothing", ROOM, cut("(asked && press === top)", "false"), "a sheet asked for in the top one opens at once"],
    ["the press ends with its sheet", ROOM, cut("  if (press === room) press", "  if (false) press"), "a sheet asked for in the top one opens at once"],
    ["what is drawn in the sheet does not belong to it", ROOM, cut("from === top || "), "a sheet asked for in the top one opens at once"],
    ["nobody calls the waiting ones", ROOM, cut("if (waiting.length) queueMicrotask(next);"), "a sheet nobody asked for waits until the one in use is closed, and they come in their order"],
    ["the waiting ones are called too early", ROOM, cut("queueMicrotask(next)", "next()"), "a sheet that takes the place of another comes before one that waits"],
    ["the last one that waits comes first", ROOM, cut("waiting.find((x)", "[...waiting].reverse().find((x)"), "a sheet nobody asked for waits until the one in use is closed, and they come in their order"],
    ["a waiting sheet that is gone still comes", ROOM, cut("if (w >= 0) waiting.splice(w, 1);"), "a sheet nobody asked for waits until the one in use is closed, and they come in their order"],
    ["the outer sheet on top of the inner", ROOM, cut("inner < 0 ? rooms.length : inner", "rooms.length"), "two sheets that are mounted together, one in the other"],
    ["the layer is not lifted", ROOM, cut("root.style.zIndex = String(under + 1);", ";"), "the layer of a sheet is lifted over the one it was opened from"],
    ["a list of the page behind stays usable", ROOM, cut(" && born.get(x) === top"), "a list opened from the sheet can be used, one that stood there before cannot"],
    ["a list of the sheet is out of reach", ROOM, cut(" || (isPopup(x) && born.get(x) === top)"), "a list opened from the sheet can be used, one that stood there before cannot"],
    ["the sheet does not take the focus", ROOM, cut("else panel?.focus({ preventScroll: true });"), "the focus goes into the sheet, to a field that wants it, and back to where it came from"],
    ["the focus does not come back", ROOM, cut("if (to) to.focus({ preventScroll: true }); else "), "the focus goes into the sheet, to a field that wants it, and back to where it came from"],
    ["the button of a menu is not known", ROOM, cut("...(button ? [button] : []), "), "a menu opened from a sheet, and a sheet opened from a menu"],
    ["Tab is not kept", ROOM, cut("    e.preventDefault();\n    (e.shiftKey ? all.at(-1) : all[0])?.focus();"), "Tab goes around inside the sheet"],
    ["a refused field is forgotten", ROOM, cut("else if (refused && usable(refused.el)) refused.go();"), "a field that takes the focus unasked: not from another field, not out of a sheet, and afterwards after all"],
    ["a wish outlives a press", ROOM, cut("if (!top) { refused = null; return; }", "if (!top) return;"), "a field that takes the focus unasked: not from another field, not out of a sheet, and afterwards after all"],
    ["a wish granted for a moment is forgotten", ROOM, cut("  if (!top) refused = { el, go };\n"), "a field that takes the focus unasked: not from another field, not out of a sheet, and afterwards after all"],
    ["it takes the focus from another field", ROOM, cut("if (yields && at", "if (false && at"), "a field that takes the focus unasked: not from another field, not out of a sheet, and afterwards after all"],
    ["it takes the focus out of a sheet", ROOM, cut("if (top && !inside(el, top)) {", "if (false) {"), "a field that takes the focus unasked: not from another field, not out of a sheet, and afterwards after all"],
    ["a question replaces the one before", PROMPTS, cut("setOpen((l) => [...l, {", "setOpen((l) => [{"), "a question asked in a sheet stands over it, one from elsewhere waits"],
    ["a key without a focus belongs to nobody", ROOM, cut("press = nowhere || (", "press = ("), "a key while nothing has the focus belongs to the sheet, and its question does not come after it"],
    ["the sheet of one's own is not asked for", PROMPTS, cut("own?.current ?? from)", "from)"), "a component that draws its own sheet asks from that one, also after an answer of the server"],
    ["the sheet does not say which it is", "components/CbKit.tsx", cut("if (own) own.current = room;"), "a component that draws its own sheet asks from that one, also after an answer of the server"],
    ["the list of a password manager is dead", ROOM, cut(" || isForeign(x)"), "what the app did not make is left alone: the list of a password manager over a field"],
    ["the app's own element stays usable", ROOM, cut(' && x.tagName !== "NEXT-ROUTE-ANNOUNCER"'), "what the app did not make is left alone: the list of a password manager over a field"],
    ["a question does not know its sheet", PROMPTS, cut("own?.current ?? from)", "own?.current ?? null)"), "a question asked in a sheet stands over it, one from elsewhere waits"],
    ["Escape goes through a question", PROMPTS, cut("e.preventDefault(); cancel.current();", "cancel.current();"), "a question asked in a sheet stands over it, one from elsewhere waits"],
  ]) await noticed(() => world(TESTS[by], { [file]: change }), name);
});

// A picture of a document that is being read: over everything, and Escape closes it and not the window the document stands in.
const READER = `export { default as Reader } from "@/components/viewer/ReaderPane";`;
const picture = async (replace) => {
  const b = await bench({ entry: READER, replace });
  try {
    b.render(b.h(b.M.Reader, { text: "![pic](pic.png)", path: "a.md", imageUrl: (p) => `/x/${p}`, onFile() {} }));
    b.click(await b.until(() => b.doc.querySelector(".md-doc img"), "the picture"));
    const over = await b.until(() => b.doc.querySelector('[aria-modal="true"][aria-label="pic"]'), "the picture over the page");
    assert.ok(b.doc.querySelector("#root").hasAttribute("inert") && over.contains(b.doc.activeElement));
    let outside = 0;
    b.doc.addEventListener("keydown", () => { outside++; });
    b.key(over, "Escape"); await b.settle();
    assert.ok(!b.doc.querySelector('[aria-modal="true"]') && !outside, "the press went on to the window around the document");
  } finally { await b.close(); }
};
test("a picture of a document is a sheet too", () => picture());
test("sabotage: its Escape goes on", () => noticed(() => picture({ "components/viewer/ReaderPane.tsx": [["e.preventDefault(); e.stopPropagation(); onClose();", "onClose();"]] }), "Escape"));

// Every component that draws the sheet it asks about says so. One that does not would work as long as the question follows a press, and wait for its
// own sheet behind an `await`.
test("who draws a sheet and asks about it, asks from it", () => {
  const src = new URL("../src/", import.meta.url), wrong = (text) => text.split(/^(?=export (?:default )?function |function )/m).filter((f) => /^ {4}<Modal/m.test(f) && /= use(?:Confirm|Prompt)\(\)/.test(f)).map((f) => f.slice(0, 60));
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith(".tsx")), all = files.map((f) => fs.readFileSync(new URL(f, src), "utf8"));
  assert.deepEqual(all.flatMap(wrong), []);
  assert.equal(all.join("").split("= useConfirm(own)").length - 1, 5, "the ones this was written for");
  assert.equal(wrong(all.find((x) => x.includes("export function JobDialog")).replace("useConfirm(own)", "useConfirm()")).length, 1, "the check sees nothing");
});
