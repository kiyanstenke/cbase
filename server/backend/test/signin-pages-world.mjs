// More sign-in pages for the table (signin-pages.mjs), built after what common programs, banks and shops show: what says on the page after the password that one is in,
// and what only sounds like it, in both directions. Importing this file adds them to `PAGES`.
import { add, again, form, HALF, OUT, page, post, SESSION } from "./signin-pages.mjs";

// Right: `inside`, to which the address of the sign-in leads from then on, too (`remembered`). Wrong: the form again, with `refusal`.
const plain = (id, name, right, inside, { lang = "en", title = "Harbour Trading", refusal = "<p class=error>Incorrect user name or password.</p>", wrong = "rejected", remembered = true, user, pass, button, on = {}, ...more } = {}) => add(name, `/w/${id}`, right, wrong, {
  html: { [`/w/${id}`]: page(form(`/w/${id}-post`, { user, pass, button }), { lang }), [`/w/${id}-in`]: page(inside, { title, lang }) },
  on: { [`/w/${id}-post`]: post((k) => k.to(`/w/${id}-in`, remembered ? { "set-cookie": `in=${id}; Secure; Path=/` } : HALF), again(`/w/${id}`, refusal)),
    [`/w/${id}`]: (q, _r, k) => (q.headers.cookie?.includes(`in=${id}`) ? k.to(`/w/${id}-in`) : k.html(k.pages[`/w/${id}`])), ...on }, ...more });
const DE = { lang: "de", user: "Benutzername", pass: "Passwort", button: "Anmelden", refusal: "<p class=error>Benutzername oder Passwort ist falsch.</p>" };

// ── A new way out in sight, and nobody is in yet ──
plain("bank-de", "an approval in an app, in German", "second_step", "<header>Harbour Bank <a href=/logout>Abmelden</a></header><h1>Anmeldung mit pushTAN</h1><p>Wir haben einen Auftrag an Ihre S-pushTAN-App gesendet. Öffnen Sie die App und geben Sie die Anmeldung dort frei.</p>", DE);
plain("bank-fr", "the same in French", "second_step", "<header><a href=/logout>Se déconnecter</a></header><h1>Authentification forte</h1><p>Une notification a été envoyée sur votre mobile. Ouvrez l'application et acceptez la connexion.</p>", { lang: "fr", refusal: "<p>Mot de passe incorrect</p>" });
plain("bank-es", "the same in Spanish", "second_step", "<header><a href=/logout>Cerrar sesión</a></header><h1>Autenticación reforzada</h1><p>Hemos enviado una notificación a tu móvil. Acéptala en la app para entrar.</p>", { lang: "es", refusal: "<p>Contraseña incorrecta</p>" });
plain("bank-en", "a picture to scan", "second_step", "<header><a href=/logout>Log off</a></header><h1>Finish on your phone</h1><p>Scan this QR code with the Harbour app.</p><img width=160 height=160>");
const FOOT = `<footer>${["Imprint", "Privacy", "Terms", "Contact", "Help", "Branches"].map((x) => `<a href=/w/${x}>${x}</a>`).join(" ")}</footer>`;
plain("notified", "a notification to respond to, on a page with links at its foot", "second_step", `${OUT}<h1>A notification was sent to your phone</h1><p>Respond to it there.</p>${FOOT}`);
plain("sessions", "in use on another device, which can be signed out", "unknown", "<h1>You are already logged in on another device</h1><p>Your licence covers one device at a time.</p><button>Log out the other device</button> <a href=/w/sessions-give-up>Cancel</a>");
plain("sessions-de", "the same in German", "unknown", "<h1>Sie sind bereits an einem anderen Gerät angemeldet</h1><button>Dort abmelden und hier fortfahren</button> <a href=/w/sessions-give-up>Zurück</a>", DE);
plain("seats", "in use elsewhere, in words nobody expects", "unknown", "<h1>One seat only</h1><button>Sign out everywhere and go on</button>");
plain("sparse", "one sentence in words nobody expects beside the way out, and the address of the sign-in shows its form", "unknown", `${OUT}<h1>Nearly in</h1><p>Look at the watch on your wrist.</p>`, { remembered: false });
// THE OTHER LIMIT: the address of the sign-in leads to that page as well, and nothing on it tells it from the inside of a small program.
plain("sparse-limit", "the same, and the address of the sign-in leads there, too", "signed_in", `${OUT}<h1>Nearly in</h1><p>Look at the watch on your wrist.</p>`);

// ── In, with words that sound like something else ──
plain("wp-update", "WordPress with an update to be made", "signed_in", `<div id=wpadminbar><a href=/w/wp>Harbour Trading</a> <a href=/w/me>Howdy, Ada</a><ul style="display:none"><li><a href="/w/wp-login?action=logout&amp;_wpnonce=1">Log Out</a></li></ul></div><ul><li>Dashboard<li>Posts<li>Media<li>Pages<li>Comments</ul>
  <div class="update-nag notice notice-warning inline"><a href=/w/new>WordPress 6.9.1</a> is available! <a href=/w/update-core>Please update now</a>.</div><h1>Dashboard</h1>`);
plain("django-de", "the administration of Django in German", "signed_in", `<header><div>Django-Verwaltung</div><div id=user-tools>Willkommen, <strong>Ada</strong>. <a href=/w/site>Website anzeigen</a> / <a href=/w/password_change/>Passwort ändern</a> / <form method=post action=/logout style=display:inline><button>Abmelden</button></form></div></header><h1>Website-Verwaltung</h1><a href=/w/users>Benutzer</a>`,
  { ...DE, refusal: "<p class=errornote>Bitte Benutzername und Passwort für einen Staff-Account eingeben. Beide Felder berücksichtigen die Groß-/Kleinschreibung.</p>" });
plain("nag-2fa", "a banner that recommends a second factor", "signed_in", `<header>${OUT}</header><div class=alert>Protect your account by enabling two-factor authentication. <a href=/w/2fa>Set it up</a></div><h1>Projects</h1><a href=/w/harbour>Harbour</a>`);
plain("shopware", "a shop with an order that is confirmed", "signed_in", `<a href=/w/account>Übersicht</a> <a href=/w/profile>Persönliches Profil</a> <a href=/w/order>Bestellungen</a> <a href=/logout>Abmelden</a><h1>Übersicht</h1><h2>Persönliche Daten</h2><p>Ada</p><a href=/w/profile>Profil ändern</a><h2>Letzte Bestellung</h2><p>10023 Status: Bestätigt</p>`,
  { ...DE, refusal: "<div class=alert>Es konnte kein Account mit den angegebenen Zugangsdaten gefunden werden.</div>" });
plain("inbox", "an inbox with a mail about an address to be verified", "signed_in", `<a href=/logout>Log out</a><h1>Inbox</h1><div class=message-row>Newsletter team: Verify your email address</div><div class=message-row>Bob: lunch?</div>`);
plain("todo", "a list of tasks that asks what is to be done", "signed_in", `${OUT}<h1>Today</h1><form action=/w/add method=post><input name=title placeholder="What needs to be done?"><button>Add</button></form>`);
plain("travel", "a journey that asks where to", "signed_in", `${OUT}<h1>Find your next stay</h1><form action=/w/go method=post><input name=ss placeholder="Where are you going?"><button>Go</button></form>`);
plain("contacts", "contacts with a field for a telephone", "signed_in", `${OUT}<h1>Contacts</h1><form action=/w/add method=post><input name=name placeholder=Name><input name=phone type=tel placeholder=Phone><button>Add</button></form>`);
plain("forum", "a forum that asks for a question", "signed_in", `${OUT}<h1>Community</h1><form action=/w/ask method=post><input name=title placeholder="Ask a question"><button>Post</button></form>`);
const CLOSED = "<div style='display:none'><a href=/logout>Sign out</a></div>";
plain("security-nav", "a closed menu, and a page called sign-in and security", "signed_in", `<nav><a href=/w/personal>Personal info</a> <a href=/w/security>Sign-in &amp; security</a> <a href=/w/family>Family</a></nav>${CLOSED}<h1>Your account</h1>`, { remembered: false });
plain("crm", "a closed menu, and accounts for customers to create", "signed_in", `<nav><a href=/w/accounts>Accounts</a> <button>Create account</button></nav>${CLOSED}<h1>Pipeline</h1>`, { remembered: false });
plain("join", "a failure without a word leads to a page where one can register, the menu of everybody in it", "unknown", `<h1>Harbour Trading</h1><a href=/w/users/create-account>Get going</a>${CLOSED}`, { remembered: false });

// ── The page for a one-time code ──
const code = (id, name, body, more = {}) => plain(id, name, "code_needed", body.replace("FORM", `form method=post action=/w/${id}-code`), { remembered: false, code: "signed_in",
  on: { [`/w/${id}-code`]: (_q, _r, k) => k.to("/open", SESSION) }, ...more });
code("code-de", "a code in German", "<h1>Zwei-Faktor-Authentifizierung</h1><FORM><label>Authentifizierungscode <input name=challenge inputmode=numeric maxlength=6></label><button>Weiter</button></form>", { ...DE, title: "Zwei-Faktor-Authentifizierung" });
code("code-de2", "a code in German, by another name", "<h1>Verifizierung</h1><FORM><label>Verifizierungscode <input name=vc inputmode=numeric maxlength=6></label><button>Weiter</button></form>", { ...DE, title: "Anmelden" });
code("code-tan", "a transaction number", "<h1>Anmeldung bestätigen</h1><FORM><label>TAN <input name=field1 inputmode=numeric maxlength=6></label><button>Weiter</button></form>", { ...DE, title: "Harbour Bank" });
code("code-fr", "a code in French", "<h1>Vérification en deux étapes</h1><p>Saisissez le code affiché par votre application.</p><FORM><label>Code à 6 chiffres <input name=saisie inputmode=numeric maxlength=6></label><button>Valider</button></form>", { lang: "fr", title: "Connexion", refusal: "<p>Mot de passe incorrect</p>" });
code("code-es", "a code in Spanish", "<h1>Verificación en dos pasos</h1><FORM><label>Introduce el código <input name=dato inputmode=numeric maxlength=6></label><button>Verificar</button></form>", { lang: "es", title: "Verificación en dos pasos", refusal: "<p>Contraseña incorrecta</p>" });
code("code-bare", "a field for six signs that only says code, after the password", "<h1>Enter code</h1><p>It is displayed on your other device</p><FORM><input type=tel name=field1 maxlength=6 placeholder=Code aria-label=Code autocomplete=off><input type=submit value=Verify></form>", { title: "Sign in to your account" });

// ── Slow programs ──
const later = (ms) => (_q, r) => setTimeout(() => r.writeHead(200).end("{}"), ms);
const LOOK_ON = { lookOn: 20_000 };
plain("shell", "the program is there at once, and what is in it five seconds later", "signed_in", `<header>Harbour</header><nav><a href=/w/reports>Reports</a></nav><main id=m></main><script>fetch("/w/shell-me").then(() => { m.innerHTML = "<h1>Hello</h1><button>Sign out</button>"; })</script>`, { on: { "/w/shell-me": later(5_000) }, remembered: false });
plain("callback", "it says for five seconds that the authentication is being completed", "signed_in", `<h1>Completing authentication</h1><script>setTimeout(() => { document.body.innerHTML = "<h1>Hello</h1><button>Sign out</button>"; }, 5000)</script>`, { remembered: false });
plain("verifying", "it speaks of verification while it waits for its server", "signed_in", `<h1>Two-step verification: checking whether this device is known</h1><script>fetch("/w/verifying-me").then(() => { document.body.innerHTML = "<h1>Hello</h1><button>Sign out</button>"; })</script>`, { on: { "/w/verifying-me": later(5_000) }, remembered: false });
plain("late-in", "what is in it comes long after the proof has shown nothing", "signed_in", `<header>Harbour</header><nav><a href=/w/reports>Reports</a></nav><main id=m></main><script>setTimeout(() => { m.innerHTML = "<h1>Hello</h1><button>Sign out</button>"; }, 9000)</script>`, { times: LOOK_ON, remembered: false });

// ── Whether to stay signed in: the password was taken, and the page or what comes after it is left to the agent ──
const STAY = '<h1>Stay signed in?</h1><p>Do this to reduce the number of times you are asked to sign in.</p><form method=post action=/w/stay-go><label><input type=checkbox name=no> Do not show this again</label><input type=button value=No><input type=submit value=Yes></form>';
plain("stay", "whether to stay signed in", "unknown", STAY, { title: "Sign in to your account", remembered: false, left: "/w/stay-in", times: LOOK_ON });
plain("stay-now", "the same in answer to the password itself, and the address of the sign-in shows the inside", "signed_in", `<h1>Good morning, Ada</h1>${OUT}`, { left: "/w/stay-now-in", on: { "/w/stay-now-post": post((k) => k.html(page(STAY, { title: "Sign in to your account" }), 200, { "set-cookie": "in=stay-now; Secure; Path=/" }), again("/w/stay-now", "<p>Wrong password</p>")) } });

// ── A failure with another reason than the password ──
for (const [id, text, lang] of [["fail-later", "Login failed. Please try again later."], ["fail-server", "Login failed: could not connect to the authentication server."], ["fail-seats", "Login failed. The maximum number of sessions has been reached."],
  ["fail-mail", "Login failed. Please confirm your email address first."], ["fail-token", "Invalid login session. Please reload the page."], ["fail-de", "Anmeldung fehlgeschlagen. Bitte versuchen Sie es später erneut.", "de"]]) {
  add(`it failed, and not for the password: ${text}`, `/w/${id}`, "unknown", "unknown", { html: page(form(`/w/${id}-post`), { lang }), on: { [`/w/${id}-post`]: (_q, _r, k) => again(`/w/${id}`, `<div class=error role=alert>${text}</div>`)(k) } });
}
export { install, LOGIN, PAGES } from "./signin-pages.mjs";
