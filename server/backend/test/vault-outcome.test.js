// What became of a form (server/vault/outcome.js) and which fields are one (field-detector.js chooseForm, sentWith) — facts in, a verdict out, without a browser.
//
//   (1) `rejected` blocks an entry: only when the website answered the submit AND says in so many words that name or password is wrong. A page that only
//       asks for a password says no such thing; trouble, a brake, a captcha, a field left empty, 401 without a word are `unknown`.
//   (2) A page without a form: `in` only with a way to sign out and no open question, `perhaps` when nothing speaks against it, `wrong` when it says so,
//       `second_step` when it speaks of one; a locked account, a password to be changed, an answer of 400 and more are `unknown`, a page still loading is nothing yet.
//   (3) What the address of the sign-in shows afterwards: `in` needs a way to sign out that was not there before, in a language that can be read.
//   (4) What is new on a page, and only its beginning; which languages can be read.
//   (5) Does an address or a body carry the value: as it is, encoded once or twice, in JSON, as base64.
//   (6) The form of a page: names in several languages, what is no sign-in (registration, new password, newsletter, search, a coupon code), two of them;
//       what a one-time code is and what only sounds like one; a code field that is not for everybody.
//   (7) The button: the one that says so, never "Continue with …", "Forgot password", "Show".
//
//   (8) What is an open question: an empty field in sight that could be sent, a choice nobody has made; not a search. Which one is a step before somebody is in.
//   (9) Which way out is evidence: one in sight that is new; one nobody sees only on the same website, if there was none before and nothing offers a way in.
//
//  (10) Sentences of common programs (signin-words.mjs): which ones refuse the password, and which ones give another reason or none.
//
// Sabotages, each red in the test of its number: BESIDE matching nothing, `failed` always or never true, the session no exception in WRONG (10); `about` not asked (every word counts), `little` never or always, TOLD or STAY
// matching nothing, `blocks` with "more" for all (2); `after` ignored, or without the length, the lone field or `notCode`, `covered` never (6); `strictly` left out (8); HARD or TROUBLE matching nothing, "your" back among the words of refusal, `wrong(?! with)` without the look ahead, `attempt` not excepted, WRONG_CODE for
// every kind, `troubled` never, `left` ignored, no question for `answers` (1); `status >= 400` left out, SECOND, CHANGE or HARD matching nothing, LOADING matching nothing, `legible` ignored, `asks`
// ignored, `signOut` not asked after a refusal (2); `before` ignored for the way to sign out, `asks` ignored, SECOND not asked (3); START without an end, `old` empty, `readable` always true (4); no
// decoding, base64 or JSON left out (5); `fresh` always false, has("register") left out, `these[0]` for two, `bareCode` without `second` or beside a password, the only name taken for a code,
// `picture` not asked, `isName` not asked for a code, `optional` matching nothing, `left` without the rest (6); "elsewhere" matching nothing (7); the search not excepted, `filled` or radio not asked, any line of `wantsMore` left out (8); `here`,
// `offers`, OUTSIDE or `tucked` before not asked, `tucked` never (9).
//
// Run:  node --test --test-reporter=tap server/backend/test/vault-outcome.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { chooseForm, openQuestion, sentWith } from "../electron/server/vault/field-detector.js";
import { aboutOf, addressHolds, formAgain, formGone, newTexts, proven, readable, wayOut } from "../electron/server/vault/outcome.js";
import { INSIDES, NO_REFUSALS, REFUSALS, STEPS, TAKEN } from "./signin-words.mjs";

test("(1) the form is there again", () => {
  for (const [texts, answers, status] of [
    [["Wrong user name or password."], [200], "rejected"], [["Invalid credentials"], [200], "rejected"], [["Your password is incorrect"], [303, 200], "rejected"], [["Invalid login credentials"], [400], "rejected"],
    [["The e-mail or password you entered doesn't match our records"], [200], "rejected"], [["Sorry, we couldn't find an account with that name"], [200], "rejected"], [["Please enter the correct username and password."], [200], "rejected"], [["Wrong password. Please try again."], [200], "rejected"], [["Login failed"], [200], "rejected"],
    [["Benutzername oder Passwort ist falsch"], [200], "rejected"], [["Die Anmeldedaten stimmen nicht \u00fcberein"], [200], "rejected"], [["Mot de passe incorrect"], [200], "rejected"],
    [["La contrase\u00f1a es incorrecta"], [200], "rejected"], [["Password errata"], [200], "rejected"], [["Onjuist wachtwoord: het wachtwoord is onjuist"], [200], "rejected"],
    [[], [200], "unknown"], [["Welcome back"], [200], "unknown"], [["Wrong password"], [], "unknown"], [[], [403], "unknown"],
    [["Wrong password. Too many attempts."], [401], "unknown"], [["Your session has expired"], [401], "unknown"], [["Your account has been locked"], [401], "unknown"], [["Twoje konto jest nieaktywne"], [401], "unknown"],
    [["Invalid CSRF token"], [200], "unknown"], [["Enter your password to sign in"], [200], "unknown"], [["Please enter your payroll user name and password."], [200], "unknown"], [["Bitte geben Sie Ihr Passwort ein"], [200], "unknown"],
    [["Something went wrong with your login"], [200], "unknown"], [["That went wrong with your login"], [200], "unknown"], [["The captcha is incorrect, login failed"], [200], "unknown"], [["Login failed. The service is not available."], [200], "unknown"], [["Incorrect login attempts since your last visit: 2"], [200], "unknown"], [["Invalid password"], [429], "unknown"], [["Invalid password"], [503], "unknown"], [["Zu viele Versuche mit falschem Passwort"], [200], "unknown"],
  ]) assert.equal(formAgain({ texts, answers }), status, `${texts} ${answers}`);
  assert.equal(formAgain({ answers: [401] }), "unknown", "401 and not a word");
  for (const [kind, status] of [["code", "rejected"], ["login", "unknown"]]) assert.equal(formAgain({ answers: [200], texts: ["This code is not valid"], kind }), status, kind);
  assert.equal(formAgain({ answers: [200], texts: ["Invalid password or code"], left: true }), "unknown", "a field was left empty");
});

test("(10) what common programs say to a wrong password, and what is no word about it", () => {
  for (const text of REFUSALS) assert.equal(formAgain({ answers: [200], texts: [text] }), "rejected", text);
  for (const text of NO_REFUSALS) assert.equal(formAgain({ answers: [200], texts: [text] }), "unknown", text);
});

// The first line is the heading.
const page = (text, { signOut = false, tucked = false, offers = false, lang = "en", loud = [], links = 12, lines = text.split("\n").filter(Boolean), prose = lines } = {}) => ({ lines, loud, heads: lines.slice(0, 1), prose, links, signOut, tucked, offers, lang });
test("(2) the form is gone", () => {
  const gone = (text, { links, prose, loud, ...more } = {}) => formGone({ answers: [303, 200], status: 200, fresh: newTexts([], [page(text, { loud })]), about: aboutOf([], [page(text, { links, prose })]), says: Boolean(text), way: Boolean(more.signOut), ...more });
  assert.equal(gone("Hello Ada", { signOut: true }), "in");
  assert.equal(gone("Reports\nInvoices"), "perhaps");
  for (const text of ["Login failed\nInvalid username and/or password, please try again", "Anmeldung fehlgeschlagen\nBenutzername oder Passwort falsch. Zur\u00fcck", "Error\nWrong password. Back", "Votre mot de passe est incorrect"]) assert.equal(gone(text), "wrong", text);
  assert.equal(gone("Wrong password", { signOut: true }), "unknown", "one of the two is not so");
  assert.equal(gone("Hello Ada", { signOut: true, asks: "must" }), "unknown", "it wants something");
  assert.equal(gone("Hello Ada", { signOut: true, asks: "more" }), "in", "a telephone in the contacts");
  assert.equal(gone("Hello Ada", { way: true, asks: "more" }), "unknown", "with a way out nobody sees it counts");
  assert.equal(gone("Hello Ada", { signOut: true, asks: "any" }), "in", "a form of the inside");
  for (const asks of ["any", "more", "must"]) assert.equal(gone("Reports", { asks }), "unknown");
  assert.equal(gone("Hello Ada", { way: true }), "in", "out of sight");
  assert.equal(gone("Wrong password", { way: true }), "wrong", "what nobody sees does not speak against a refusal");
  assert.equal(gone("Hello Ada", { signOut: true, way: false }), "perhaps");
  assert.equal(gone("Hello Ada\nIncorrect login attempts since your last visit: 2", { signOut: true }), "in");
  for (const [status, texts] of [
    ["unknown", ["Oops! Something went wrong", "Access denied\nPlease try again", "Bitte erneut versuchen", "You must change your password before you continue", "Bitte legen Sie ein neues Passwort fest", "Accept the terms of use", "Your account has been locked.\nLog out", "Ihr Konto wurde gesperrt", "Too many attempts with a wrong password", "Login failed\nThe service is not available"]],
    ["second_step", ["Choose how to receive your code\nSMS to 12\nE-mail to a@example.com", "Select an authentication method\nSMS\nApp", "Use your passkey to continue", "Approve sign-in request\nOpen your app and tap 42", "Open the authenticator app and enter 42",
      "Sprawd\u017a telefon i zatwierd\u017a logowanie", "Aprueba la solicitud en tu tel\u00e9fono", "Approuvez la demande sur votre t\u00e9l\u00e9phone", "Best\u00e4tigen Sie die Anmeldung auf Ihrem Ger\u00e4t", "Bevestig je aanmelding", "Conferma la richiesta", "Confirme o pedido no seu telefone",
      "Check your phone and approve the request\nCancel", "Verify your e-mail address\nLog out", "Two-factor authentication"]],
  ]) for (const text of texts) for (const signOut of [false, true]) assert.equal(gone(text, { signOut }), status, `${text} ${signOut}`);
  // What the page is about, and what stands on it somewhere.
  for (const links of [2, 12]) for (const signOut of [true, false]) {
    for (const [head, text] of STEPS) assert.equal(gone(`${head}\n${text}`, { signOut, way: true, links }), links === 2 || !/^Harbour/.test(head) ? "second_step" : "unknown", `${head} ${text} ${links} ${signOut}`);
    for (const lines of TAKEN) assert.equal(gone(lines.join("\n"), { signOut, way: true, links: 2 }), "unknown", lines[0]);
  }
  for (const lines of INSIDES) {
    assert.equal(gone(lines.join("\n"), { signOut: true }), "in", lines[1]);
    assert.notEqual(gone(lines.join("\n"), { signOut: true, links: 2 }), "second_step", lines[1]);
    assert.notEqual(gone(lines.join("\n")), "second_step", lines[1]);
  }
  assert.equal(gone("Projects\nA second factor protects your account: two-factor authentication", { signOut: true, loud: ["Verify your phone"] }), "in", "a banner");
  assert.equal(gone("Dashboard\nPlease change your password", { way: true, prose: ["Dashboard"] }), "in", "a link says so");
  assert.equal(gone("Nearly in\nLook at the watch on your wrist", { signOut: true, links: 2 }), "perhaps", "one sentence, and nothing to go on to: the proof has to show it, too");
  assert.equal(gone("Nearly in\nLook at the watch on your wrist", { way: true, links: 2 }), "perhaps");
  assert.equal(gone("Overview", { signOut: true, links: 1 }), "in", "not even a sentence");
  assert.equal(gone("Dashboard\nThe new version is there. Please update now.", { way: true }), "in", "no password is meant");
  assert.equal(gone("Scan this QR code to finish signing in"), "second_step", "it does not load, it waits for somebody");
  for (const text of ["Stay signed in?\nDo this to be asked less often", "Angemeldet bleiben?"]) assert.equal(gone(text), "stay", text);
  assert.equal(gone("Stay signed in?", { asks: "any" }), "unknown", "it wants something, too");
  for (const answers of [[], [403], [303, 500], [401]]) assert.equal(gone("Hello Ada", { answers, signOut: true }), "unknown", `answers ${answers}`);
  for (const status of [403, 404, 500]) assert.equal(gone("Hello Ada", { status, signOut: true }), "unknown", `document ${status}`);
  assert.equal(gone("Hello Ada", { legible: false, signOut: true }), "unknown");
  assert.equal(gone("Hello Ada", { dialogs: ["Your session has expired"], signOut: true }), "unknown", "what a dialog said");
  for (const text of ["", "Loading\u2026", "Please wait while we sign you in", "Bitte warten", "Completing authentication", "Finishing sign-in\u2026", "Anmeldung wird abgeschlossen"]) assert.equal(gone(text), null, text || "nothing to be seen");
});

test("(3) the address of the sign-in, loaded once more", () => {
  const before = [page("Sign in\nUser name Password")];
  const shows = (form, text, more = {}) => proven({ form, status: 200, text, before, ...more });
  const inside = page("Overview\nReports", { signOut: true });
  assert.deepEqual([shows("login", inside), shows("username", inside), shows("no_form", inside)], ["out", "out", "in"]);
  assert.equal(shows("no_form", page("Products\nPricing\nContact\nAbout us")), "unknown", "any public page has links");
  assert.equal(shows("no_form", inside, { before: [page("You are Ada", { signOut: true })] }), "unknown", "that way out was there before");
  assert.deepEqual([shows("no_form", inside, { asks: "must" }), shows("no_form", inside, { asks: "more" }), shows("no_form", { ...inside, signOut: false, tucked: true }, { asks: "more" })], ["unknown", "in", "unknown"]);
  const tucked = page("Overview", { tucked: true });
  assert.deepEqual([shows("no_form", tucked), shows("no_form", tucked, { here: false })], ["in", "unknown"]);
  for (const form of ["code", "ambiguous", "unsupported", "captcha", "foreign_frame"]) assert.equal(shows(form, inside), "unknown", form);
  assert.equal(shows("no_form", inside, { status: 503 }), "unknown");
  assert.equal(shows("no_form", null), "unknown");
  assert.equal(shows("no_form", page("")), "unknown");
  for (const text of ["Approve the request on your phone", "Your account has been locked", "Please change your password", "Wrong password"]) assert.equal(shows("no_form", page(text, { signOut: true })), "unknown", text);
  assert.equal(shows("no_form", { ...inside, lang: "hu" }), "unknown");
});

test("(9) is there a way out that is evidence", () => {
  const SEEN = { signOut: true }, TUCKED = { tucked: true }, OFFERS = { offers: true }, plain = page("Overview");
  for (const [before, now, is, here = true] of [
    [{}, SEEN, true], [{}, SEEN, true, false], [SEEN, SEEN, false], [{}, { ...SEEN, ...OFFERS }, true], [{}, {}, false],
    [{}, TUCKED, true], [{}, TUCKED, false, false], [{}, { ...TUCKED, ...OFFERS }, false], [TUCKED, TUCKED, false], [SEEN, TUCKED, false],
    [TUCKED, SEEN, true], [TUCKED, { ...SEEN, ...OFFERS }, false], [TUCKED, SEEN, true, false],
  ]) assert.equal(wayOut({ before: [page("Sign in", before), null], now: [plain, page("Overview", now), null], here }), is, JSON.stringify([before, now, here]));
  for (const text of ["You are not logged in", "Please sign in to go on", "nicht angemeldet", "bitte anmelden"]) assert.equal(wayOut({ before: [], now: [page(text, TUCKED)] }), false, text);
  assert.equal(wayOut({ before: [], now: [page("Please sign in the visitors", TUCKED)] }), false, "too careful: unknown");
});

test("(4) what is new, and what can be read", () => {
  const notice = "Do not use a wrong password more than 3 times.";
  assert.deepEqual(newTexts([page(`Sign in\n${notice}`, { loud: [notice] })], [page(`Sign in\n${notice}\nHello`, { loud: [notice, "Saved"] }), null]), { start: ["Hello"], loud: ["Saved"] });
  assert.deepEqual(newTexts([null], [null]), { start: [], loud: [] });
  const long = newTexts([], [page(`${"Reports of the week\n".repeat(60)}Access denied for Bob`)]);
  assert.ok(!long.start.includes("Access denied for Bob"), "far down it is a story, not the page");
  assert.equal(newTexts([], [page("x".repeat(5_000))]).start.length, 1, "the first line counts however long it is");
  for (const [text, lang, can] of [["Reports", "en", true], ["Berichte", "de-AT", true], ["Jelent\u00e9sek", "hu", false], ["Reports", "", false], ["Password", "", true], ["Kennwort", "", true], ["\u30ed\u30b0\u30a4\u30f3 password", "", false], ["\u041d\u0435\u0432\u0435\u0440\u043d\u044b\u0439", "en", false]]) assert.equal(readable([page(text, { lang }), null]), can, `${text} ${lang}`);
  assert.equal(readable([page("Password", { lang: "en" }), page("Jelsz\u00f3", { lang: "hu" })]), false);
});

test("(5) the value in an address or a body", () => {
  const value = "a b+c/\u00e9&d";
  for (const at of [encodeURIComponent(value), encodeURIComponent(encodeURIComponent(value)), new URLSearchParams({ p: value }).toString().slice(2), Buffer.from(value).toString("base64url"), encodeURIComponent(Buffer.from(value).toString("base64"))]) {
    assert.equal(addressHolds(`https://x.example/home?p=${at}#x`, value), true, at);
  }
  assert.equal(addressHolds(JSON.stringify({ password: 'a"b\\c' }), 'a"b\\c'), true);
  assert.equal(addressHolds("https://x.example/home?user=ada", value), false);
  assert.equal(addressHolds("https://x.example/100%zz", value), false);
  assert.equal(addressHolds("https://x.example/", ""), false);
});

// Facts as the page gives them, briefly.
const input = (type, words = "", more = {}) => ({ kind: "input", type, form: 0, words, label: "", tokens: [], role: "", max: -1, mode: "", fixed: false, required: false, filled: false, off: false, hidden: null, ...more });
const button = (text, more = {}) => ({ kind: "button", type: "submit", form: 0, text, words: "", label: "", hidden: null, off: false, sends: { method: "post", action: `https://x.example/${text}` }, ...more });
const facts = (fields, { forms = 1, words = "", page = "" } = {}) => ({ page, fields, forms: Array.from({ length: forms }, () => ({ method: "post", action: "https://x.example/f", words })) });
const chosen = (...a) => { const c = chooseForm(facts(...a)); return c.status || `${c.kind} ${c.fields}`; };

test("(6) which form it is", () => {
  const user = input("text", "user"), pass = input("password", "password"), go = button("log in");
  assert.equal(chosen([user, pass, go]), "login username,password");
  assert.equal(chosen([pass, go]), "login password");
  assert.equal(chosen([input("text", "kennung"), pass, button("anmelden")]), "login username,password");
  assert.equal(chosen([input("text", "x1"), pass, go]), "login username,password", "the field before the password");
  assert.equal(chosen([user, pass, input("text", "otp"), go]), "login username,password,code");
  assert.equal(chosen([input("text", "", { tokens: ["one-time-code"] }), button("verify")]), "code code");
  assert.equal(chosen([...Array.from({ length: 6 }, () => input("text", "", { max: 1 })), button("verify")]), "code code");
  assert.equal(chosen([input("email", "email", { tokens: ["username"] }), button("next")]), "username username,password");
  assert.equal(chosen([input("email", "email"), button("continue")], { page: "sign in /login" }), "username username,password");
  for (const [fields, more, status] of [
    [[input("email", "email"), button("subscribe")], { page: "sign in" }, "no_form"], [[input("text", "q", { role: "searchbox" }), button("search")], {}, "no_form"],
    [[input("text", "coupon_code"), button("apply")], {}, "no_form"], [[input("text", "postcode", { label: "zip code" }), button("go")], {}, "no_form"],
    [[{ ...user, hidden: "covered" }, { ...pass, hidden: "covered" }], {}, "no_form"], [[], {}, "no_form"],
    [[user, pass, input("password", "again"), button("save")], {}, "unsupported"], [[user, input("password", "p", { tokens: ["new-password"] }), go], {}, "unsupported"],
    [[user, pass, button("create account")], {}, "unsupported"], [[user, pass, button("registrieren")], { words: "register" }, "unsupported"],
    [[user, pass, input("checkbox", "terms", { required: true }), go], {}, "unsupported"], [[user, pass, input("text", "company", { required: true }), go], {}, "unsupported"],
    [[user, pass, input("text", "captcha"), go], {}, "captcha"],
    [[user, pass, go, { ...user, form: 1 }, { ...pass, form: 1 }, { ...go, form: 1 }], { forms: 2 }, "ambiguous"],
  ]) assert.equal(chosen(fields, more), status, JSON.stringify(fields.map((f) => f.words || f.text)));
  // What only sounds like a one-time code.
  for (const [words, label, at, is] of [["filter", "product code", "dashboard", "no_form"], ["join", "class code", "home", "no_form"], ["article_code", "", "home", "no_form"], ["code", "", "home", "no_form"], ["code", "8-digit customer number", "", "no_form"],
    ["code", "", "two-factor sign-in /login/check", "code code"], ["code", "", "authentication required /authentication/", "no_form"], ["code", "verification code", "", "code code"], ["otp", "", "", "code code"], ["c", "enter the 6-digit security code", "", "code code"]]) assert.equal(chosen([input("text", words, { label }), button("go")], { page: at }), is, `${words} ${label} ${at}`);
  for (const [label, at] of [["authentifizierungscode", "anmelden"], ["verifizierungscode", "anmelden"], ["ihr zwei-faktor-code", "login"], ["tan", "bank"], ["6-digit code", "sign in"], ["code \u00e0 6 chiffres", "connexion"], ["6-stelliger code", "login"], ["code", "v\u00e9rification en deux \u00e9tapes"], ["introduce el c\u00f3digo", "verificaci\u00f3n en dos pasos"], ["c\u00f3digo", "autenticaci\u00f3n"]])
    assert.equal(chosen([input("text", "field1", { label, max: 6 }), button("go")], { page: at }), "code code", `${label} ${at}`);
  // After the password a lone field for a few signs that calls itself a code is one.
  const bare = input("tel", "field1", { label: "code", max: 6 }), late = (f, ...others) => chooseForm(facts([f, ...others, button("go")], { page: "sign in" }), { after: true });
  assert.deepEqual([chosen([bare, button("go")], { page: "sign in" }), late(bare).kind, late(bare).late, late(input("text", "otp")).late], ["no_form", "code", true, false]);
  for (const [f, ...others] of [[{ ...bare, max: -1 }], [{ ...bare, max: 40 }], [{ ...bare, label: "promo code" }], [{ ...bare, label: "number" }], [bare, input("text", "city")]]) assert.equal(late(f, ...others).kind, undefined, `${f.label} ${f.max} ${others.length}`);
  // Something lies over the form, and that is all.
  const under = (f) => ({ ...f, hidden: "covered" });
  assert.deepEqual([chooseForm(facts([under(user), under(pass), go])), chooseForm(facts([under(input("text", "q")), go])), chooseForm(facts([{ ...user, hidden: "hidden" }, { ...pass, hidden: "hidden" }, go]))], [{ status: "no_form", covered: true }, { status: "no_form" }, { status: "no_form" }]);
  assert.equal(chosen([input("text", "customer_code", { label: "customer code" }), pass, go]), "login username,password");
  assert.equal(chosen([input("text", "login", { label: "e-mail or 8-digit customer number" }), pass, go]), "login username,password");
  assert.equal(chosen([input("text", "verification_code", { tokens: ["username"] }), pass, go]), "login username,password", "the field says it is for the name");
  assert.equal(chosen([input("text", "employee_code", { label: "employee code" }), pass, go], { page: "two-step authentication" }), "login username,password", "an employee has a code, too");
  assert.equal(chosen([input("text", "login_code", { label: "access code" }), pass, go]), "login username,password", "the only one for a name");
  assert.equal(chosen([input("text", "x", { tokens: ["one-time-code"] }), pass, go]), "login password,code");
  assert.equal(chosen([user, pass, input("text", "vcode", { label: "verification code", picture: true }), go]), "captcha");
  assert.equal(chosen([user, pass, input("text", "otp", { tokens: ["one-time-code"], picture: true }), go]), "login username,password,code", "it says what it is");
  assert.equal(chooseForm(facts([user, pass, input("text", "tok", { label: "token" }), go])).left, true, "nobody knows what that is for");
  assert.equal(chosen([user, pass, input("text", "tok", { label: "token" }), go], { page: "two-factor sign-in" }), "login username,password", "beside a password the bare word says nothing");
  assert.equal(chooseForm(facts([user, pass, go])).left, false);
  const optional = chooseForm(facts([user, pass, input("text", "otp", { label: "one-time code (only if you have set one up)" }), go]));
  assert.deepEqual([optional.fields, optional.code, optional.left], [["username", "password"], [], true]);
  assert.equal(chooseForm(facts([user, pass, input("text", "otp", { label: "one-time code (optional)", required: true }), go])).left, false);
  for (const no of [{ hidden: "covered" }, { off: true }]) assert.equal(chooseForm(facts([user, { ...pass, ...no }, go])).waits, true, "a password field nobody sees is no login: at most a first step");
  const known = [user, pass, go, { ...user, form: 1 }, { ...pass, form: 1, tokens: ["current-password"] }, { ...go, form: 1 }];
  assert.equal(chooseForm(facts(known, { forms: 2 })).password, 4, "the one that says it is for the password one has");
});

test("(7) which button", () => {
  const user = input("text", "user"), pass = input("password", "password");
  const pressed = (...buttons) => { const f = facts([user, pass, ...buttons]); const c = chooseForm(f); return [f.fields[c.button]?.text ?? null, sentWith(f, c).action]; };
  assert.deepEqual(pressed(button("show password", { type: "button" }), button("continue with google"), button("log in")), ["log in", "https://x.example/log in"]);
  assert.deepEqual(pressed(button("forgot password?"), button("weiter")), ["weiter", "https://x.example/weiter"]);
  assert.deepEqual(pressed(button("sign in with sso"), button("sign in with passkey")), [null, "https://x.example/f"], "none of them: as with the Enter key");
  assert.deepEqual(pressed(), [null, "https://x.example/f"]);
});

test("(8) does the page still want something", () => {
  const go = button("continue"), wants = (fields, more) => openQuestion(facts(fields, more));
  for (const [fields, yes, more] of [
    [[input("text", "answer"), go], true], [[input("password", "pin"), go], true], [[input("tel", "mobile"), go], true], [[input("number", "n"), go], true],
    [[input("text", "", { form: null }), button("go", { form: null })], true], [[input("text", "", { form: null }), go], false],
    [[input("text", "answer", { filled: true }), go], false], [[input("text", "answer", { hidden: "covered" }), go], false], [[input("text", "answer", { fixed: true }), go], false], [[input("text", "answer", { off: true }), go], false],
    [[input("text", "q"), go], false], [[input("text", "x", { label: "shop suche" }), go], false], [[input("text", "x", { role: "searchbox" }), go], false], [[input("text", "x"), go], false, { words: "/search" }],
    [[input("radio", "o"), input("radio", "o"), go], true], [[input("radio", "o"), input("radio", "o", { filled: true }), go], false], [[input("checkbox", "x"), go], false], [[go], false], [[], false],
  ]) assert.equal(Boolean(wants(fields, more)), yes, JSON.stringify(fields));
  // Is it one more step, or the first thing to do inside?
  for (const [field, how] of [
    [input("email", "email", { label: "e-mail of a colleague" }), "any"], [input("text", "title", { label: "new task", near: "today new task add" }), "any"], [input("text", "zip", { label: "zip code" }), "any"], [input("radio", "o", { label: "harbour" }), "any"],
    [input("password", "p"), "must"], [input("text", "b", { max: 1 }), "must"], [input("text", "x", { tokens: ["one-time-code"] }), "must"], [input("text", "x", { label: "what was the name of your first school?" }), "must"],
    [input("text", "n1", { near: "we texted you type the 6-digit number from the message" }), "must"], [input("text", "tan"), "must"], [input("text", "x", { label: "the pin from the letter" }), "must"], [input("text", "x", { label: "code" }), "must"],
    [input("tel", "t"), "more"], [input("text", "answer"), "more"], [input("text", "t", { label: "what needs to be done?" }), "more"], [input("text", "x", { label: "telefonnummer" }), "more"], [input("text", "x", { label: "confirm your name" }), "more"], [input("radio", "o", { label: "sms" }), "more"],
  ]) assert.equal(wants([field, input("text", "title"), go]), how, JSON.stringify(field));
});
