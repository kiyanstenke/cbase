// Draws the chip and says how large it is. Everything goes in as text.
"use strict";
(() => {
  const { onShow, size, act } = window.cbaseChip, box = document.getElementById("chip");
  let shown = null;
  const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text });
  const button = (n, className, text, what) => { const b = el("button", className, text); b.type = "button"; b.addEventListener("click", () => act(n, what)); return b; };
  onShow(({ n, text, note, actions }) => {
    shown = n;
    const words = note ? [el("p", "note", note)] : [];
    box.className = actions.length ? "asks" : "";
    if (!actions.length) box.replaceChildren(button(n, "go", text, "go"), ...words);
    else {
      const line = el("div", "line", "");
      line.append(...actions.map((a, i) => button(n, i ? "" : "main", a.text, a.id)));
      box.replaceChildren(el("p", "text", text), ...words, line);
    }
    const { width, height } = box.getBoundingClientRect();
    size(n, width, height);
  });
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && shown !== null) act(shown, "dismiss"); });
})();
