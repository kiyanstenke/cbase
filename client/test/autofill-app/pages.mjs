// The pages of autofill-app/main.mjs, by address.
const field = 'style="width:200px;height:30px"';
const name = `<input name="u" autocomplete="username" ${field}>`, password = `<input name="p" type="password" ${field}>`, send = "<button>Sign in</button>";
const form = (inside, more = 'method="post" action="/go"') => `<form ${more} style="padding:40px;display:flex;flex-direction:column;gap:12px;align-items:flex-start">${inside}</form>`;
export const PAGES = {
  "/login": form(name + password + send),
  "/abroad": form(name + password + send, 'method="post" action="https://evil.example.net/go"'),
  "/get": form(name + password + send, 'method="get" action="/go"'),
  "/signup": form(`${name}${password}<input name="again" type="password" ${field}><button>Create account</button>`),
  "/search": '<form action="/find" style="padding:40px"><input name="q" type="search"><button>Search</button></form>',
  "/faint": form(name.replace("height:30px", "height:30px;opacity:.1") + password.replace("height:30px", "height:30px;opacity:.1") + send),
  "/framed": '<iframe src="/login" style="width:600px;height:300px"></iframe>',
  // As soon as the name is in, another field stands in the place of the password.
  "/swaps": `${form(name + password + send)}<script>document.querySelector("[name=u]").addEventListener("input", () => { const old = document.querySelector("[name=p]"); old.replaceWith(old.cloneNode()); });</script>`,
  "/step": form(`${name}<button>Next</button>`, 'method="post" action="/go" name="login"'),
  "/boxes": form(`<p>Enter your one-time code</p><div>${[1, 2, 3, 4, 5, 6].map((i) => `<input name="d${i}" maxlength="1" inputmode="numeric" style="width:30px;height:30px">`).join("")}</div><button>Verify</button>`),
  "/short": form(name + password.replace("type=", 'maxlength="6" type=') + send),
  "/shadow": `<div id="host" style="width:260px;height:44px"></div><script>const root = document.getElementById("host").attachShadow({ mode: "open" }); const f = document.createElement("form"); f.method = "post"; f.action = "/go";
    for (const [type, name] of [["password", "p"], ["text", "username"]]) { const i = document.createElement("input"); Object.assign(i, { type, name }); i.style.cssText = "width:200px;height:20px;display:block"; f.prepend(i); }
    const b = document.createElement("button"); b.textContent = "Sign in"; f.append(b); root.append(f);</script>`,
  // Forms a person types into and sends: with a page after it, back at the same form, answered with an error, by a script in the same document, and one that empties its field as soon as its button is touched.
  "/two": form(`${name}<button>Next</button>`, 'method="post" action="/second" name="login"'),
  "/second": form(`${password}${send}`),
  "/fails": form(name + password + send, 'method="post" action="/fails"'),
  "/denied": form(name + password + send, 'method="post" action="/denied-by-status"'),
  "/script": `${form(name + password + send)}<script>document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); e.target.remove(); });</script>`,
  "/clears": `${form(name + password + send)}<script>document.querySelector("button").addEventListener("pointerdown", () => { document.querySelector("[name=p]").value = ""; }, true);</script>`,
  "/clear-text": `${form(`${name}${password}<button type="button" id="eye">Show</button>${send}`)}<script>document.getElementById("eye").addEventListener("click", () => { document.querySelector("[name=p]").type = "text"; });</script>`,
  // While the website checks: the form drawn anew with everything switched off, the form out of sight, or a spinner in its place. `refuse()` is its answer.
  "/disables": `${form(name + password + send)}<script>onsubmit = (e) => { e.preventDefault(); const now = e.target.cloneNode(true); for (const x of now.querySelectorAll("input, button")) x.disabled = true; e.target.replaceWith(now); };</script>`,
  "/hides": `${form(name + password + send)}<script>onsubmit = (e) => { e.preventDefault(); e.target.style.display = "none"; };</script>`,
  "/spinner": `${form(name + password + send)}<p id="says"></p><script>const f = document.querySelector("form"), says = document.getElementById("says"); f.onsubmit = (e) => { e.preventDefault(); f.remove(); says.textContent = "One moment"; }; const refuse = () => { says.textContent = "Wrong password"; says.before(f); };</script>`,
  // The second field wants to be typed into by hand.
  "/by-hand": `${form(`${name}${password}<input name="again" type="password" ${field}><button>Create account</button>`)}<script>document.querySelector("[name=again]").addEventListener("input", (e) => { e.target.value = ""; });</script>`,
  "/change": form(`<label>Current password <input name="old" type="password" autocomplete="current-password" ${field}></label><label>New password <input name="p" type="password" autocomplete="new-password" ${field}></label><label>Repeat it <input name="again" type="password" autocomplete="new-password" ${field}></label><button>Change password</button>`),
  "/lowest": `<div style="height:525px"></div>${form(name + password + send).replace("padding:40px", "padding:0")}<div style="height:900px"></div>`,
};
