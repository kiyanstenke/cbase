// What a page made of a sent form, from what the browser showed. Pure: facts in, a verdict out. Whoever collects them is fill.js.
//
// The rule behind all of it: `signed_in` and `rejected` need EVIDENCE, and whatever is not recognised is `unknown`. Nobody is misled by that one: a
// person looks. A wrong `signed_in` confirms a wrong password, a wrong `rejected` blocks a right one until somebody acts. WORDS CARRY NO `signed_in`: a
// page can say anything, in words nobody here has thought of. They only ever speak against it.
//
//   · Words count when they are NEW (they did not stand on the sign-in page before, also when it is another document now) and stand where a page says
//     what it is about: at the beginning, or in a warning. Of the page and of the frame the form stood in.
//   · What counts of the traffic is the answer to what the submit sent, with its redirects, and nothing else: not the one of a token that is being
//     renewed. An answer of 400 and more is never a sign-in.
//   · `signed_in`: the page asks for NOTHING MORE (no code, no answer, no other password), and there is a way to sign out that was NOT there on the sign-in page.
//     Here, or in the proof (fill.js `proof`): the address of the sign-in, loaded once more in a tab of its own. New links are no evidence: every public page has them.
//   · Most programs keep that way in a closed menu. One nobody sees counts too, but is worth less, for a public page can have it for everybody: only on the same
//     website, and only if nothing in sight offers a way in. THE LIMIT: a failure without a word that leads to such a page without any way in to see is taken for a success.
//   · `rejected`: the submit was answered without trouble, the form that was sent stands there again or there is none any more, and the website says in
//     so many words that name or password is wrong, or that the sign-in failed. A page that only asks for a password says no such thing. If the
//     form is gone, the proof has to show it again.
//   · Beside a NEW way to sign out words only count when the page is about them: in its title and its first headings, or when there is little else on it. The inside of a
//     program is full of everyday words ("Confirmed", "Verify your address" in an inbox, "Change password" in the menu). What a link or a button says is about
//     where it leads. On a page with little else a way out alone is not enough either: the proof has to show it, too (`perhaps`).
//   · `second_step` calls a person and ends the agent's turn: it needs an INSTRUCTION, or a page that is about it. A word somewhere is `unknown`.
//   · "Login failed" says that it failed, not why: a refusal only if nothing else is said, or if name or password is named with it.
//   · A language nobody here can read is no evidence for anything.

// The words are those of LANGUAGES. A page in one of them with words of its own is still held by the other questions.
const LANGUAGES = new Set(["en", "de", "fr", "es", "it", "pt", "nl", "pl", "sv", "da", "no", "nb", "nn"]);
const any = (...parts) => new RegExp(parts.join("|"));

// A word of refusal close to what was refused. "Something went wrong with your login" is none, nor how many wrong ones there were before.
const WRONG = any(
  "(\\bwrong(?! with)|incorrect|invalid|not (valid|correct|recogni[sz]ed)|doesn.?t match|does not match|do not match|don.?t match|mismatch|\\bbad\\b) ?.{0,30}(user|password|passcode|credential|login|sign.?in|combination|e-?mail)(?!.{0,12}attempt|.{0,3}(session|token|link|request))",
  "(user ?name|user|password|passcode|credentials?|login|combination|e-?mail|account)(?!.{0,3}(session|token|link|request)).{0,40}(\\bwrong(?! with)|incorrect|invalid|not (valid|correct|recogni[sz]ed|match|found|exist)|doesn.?t (match|exist)|does not (match|exist)|do not match|don.?t match|didn.?t match)",
  "(enter|use|check|provide) .{0,12}(correct|valid) .{0,20}(user ?name|password|credentials)", "(couldn.?t|could not|can.?t|cannot) find .{0,20}(account|user)", "no (account|user) (found|with)", "unrecogni[sz]ed (user|e-?mail|password|login)", "unknown (user|e-?mail|account)", "(user|e-?mail|account).{0,40}not registered",
  "authentication information .{0,15}incorrect",
  "(passwor|kennwor|benutzer|nutzer|zugangsdaten|anmeldedaten|kombination|e-?mail).{0,60}(falsch|ung(ue|\\u00fc)ltig|unbekannt|stimm\\w* .{0,12}(nicht|\\u00fcberein)|inkorrekt|nicht (korrekt|richtig|gefunden|g(ue|\\u00fc)ltig))",
  "(falsch|fehlerhaft|ung(ue|\\u00fc)ltig|inkorrekt)\\w* .{0,30}(passwor|kennwor|benutzer|nutzer|zugangsdaten|anmeldedaten)", "kein\\w* (account|konto|benutzer|nutzer) .{0,60}gefunden",
  "(zugangsdaten|anmeldedaten|benutzer|nutzer|konto).{0,50}nicht .{0,40}(gefunden|registriert)", "g(ue|\\u00fc)ltige\\w* .{0,30}(benutzer|passwor|kennwor).{0,40}eingeben", "(benutzername|passwort) .{0,20}f(ue|\\u00fc)r einen staff",
  "(mot de passe|identifiant|utilisateur).{0,40}(incorrect|invalide|erron|ne correspond|n.est pas (correct|valide))", "saisissez .{0,60}valides", "introduzca .{0,60}correct", "(contrase\\u00f1a|usuario|correo|credencial).{0,40}(incorrect|inv\\u00e1lid|err\\u00f3ne|no coincid|no v\\u00e1lid)", "contrase\\u00f1a.{0,80}no es correcta",
  "(password|utente|credenziali).{0,40}(errat|non valid|non corrett|sbagliat)", "(wachtwoord|gebruikersnaam|inloggegevens).{0,40}(onjuist|ongeldig|verkeerd|onbekend)", "(senha|usu\\u00e1rio|utilizador).{0,40}(incorret|inv\\u00e1lid|errad)",
  "(nieprawid\\u0142ow|b\\u0142\\u0119dn|niepoprawn)\\w* .{0,30}(has\\u0142|login|dane)", "(fel|felaktigt|forkert|feil) .{0,30}(l\\u00f6senord|adgangskode|passord|anv\\u00e4ndarnamn|brugernavn|brukernavn)",
);
// That it failed, and not why.
const FAILED = /(login|log.?in|sign.?in|authentication|anmeldung) (has |ist )?(failed|fehlgeschlagen)/g;
const NAMED = any("user ?name|password|credentials|benutzername|passwort|kennwort|zugangsdaten|anmeldedaten");
const NO_REASON = /\b(error|fehler|sorry|please|bitte|try|versuchen|sie|es|again|erneut|noch ?mal|back|zur\u00fcck|weiter|ok|close)\b|[^\p{L}\d]/gu;
// Beside one of these a refusal is none: it was something else, or something more.
const BESIDE = any(
  "\\blater\\b|connect|\\breach|\\bserver|network|\\bsessions?\\b|\\btoken\\b|permission|not (allowed|authori[sz]ed)|activat|\\bconfirm|\\bverif|single.?sign|\\bsso\\b|already (logged|signed)|maximum|maintenance|internal error|\\bapplication\\b",
  "sp(ae|\\u00e4)ter|verbindung|erreich|sitzung|berechtig|aktivier|freigeschaltet|best(ae|\\u00e4)tig|bereits angemeldet|h(oe|\\u00f6)chst|wartung|plus tard|connexion au|autoris|m\\u00e1s tarde|conexi\\u00f3n|permiso",
);
// The same for a one-time code.
const WRONG_CODE = any("(wrong|incorrect|invalid|not (valid|correct)) .{0,30}(code|pin|token)", "(code|pin|token).{0,40}(wrong|incorrect|invalid|not (valid|correct)|did ?n.?t work|did not work)", "(code|pin|token).{0,40}(falsch|ung(ue|\\u00fc)ltig|nicht (korrekt|richtig|g(ue|\\u00fc)ltig))", "(falsch|ung(ue|\\u00fc)ltig)\\w* .{0,20}(code|pin)");
// Whatever is said about a password beside one of these: it was not (only) the password.
const HARD = any(
  "too many|rate.?limit|locked|suspended|disabled|deactivated|blocked|expired|suspicious|unusual|something went wrong|\\ban error\\b|captcha|\\brobot|security (image|check)|csrf|forgery|cookies (are|must)|enable cookies|(at the moment|temporarily|service|currently) .{0,30}(not |un)available|not available",
  "zu viele|gesperrt|deaktiviert|abgelaufen|fehler (ist )?aufgetreten|etwas ist schief|sicherheitsabfrage|(nicht|derzeit) (verf|erreichbar)", "trop de|bloqu|verrouill|expir|demasiados|troppi|scadut|te veel|geblokkeerd|verlopen|muitas|zablokowan|wygas|sp\\u00e4rra|sp\\u00e6rret|sperret",
);
// Something else stands in the way, whatever the form says.
const TROUBLE = any(
  "too many|rate.?limit|try again|temporarily|(account|profile|user|access|login|sign.?in) .{0,25}(locked|suspended|disabled|deactivated|blocked|denied)|\\b(locked|suspended|deactivated)\\b|unusual (activity|sign)|suspicious", "expired|session (has )?(ended|timed)|csrf|forgery|enable (cookies|javascript)|cookies (are|must)",
  "something went wrong|\\ban error\\b|error \\d{3}|access denied|forbidden|not (allowed|authori[sz]ed)|unauthori[sz]ed|(login|sign.?in) (failed|error)|page not found|under maintenance|down for",
  "already (logged|signed) in (on|at|from|elsewhere)|(one|only|another|other) (active )?(session|device) (at a time|is )|(maximum|number) .{0,20}(sessions|devices)|session limit|bereits .{0,40}angemeldet|d\\u00e9j\\u00e0 connect\\u00e9|sesi\\u00f3n (ya )?abierta en otro",
  "zu viele|sp(ae|\\u00e4)ter (erneut|noch)|(erneut|noch ?mal) versuchen|gesperrt|deaktiviert|abgelaufen|ungew(oe|\\u00f6)hnlich|fehler (ist )?aufgetreten|fehlgeschlagen|zugriff verweigert|nicht berechtigt|wartungsarbeiten",
  "trop de|bloqu|verrouill|expir|erreur|r\\u00e9essay|demasiados|int\\u00e9ntalo|troppi|scadut|riprova|errore|te veel|geblokkeerd|verlopen|opnieuw|muitas tentativas|tente novamente|zablokowan|spr\\u00f3buj ponownie|wygas|b\\u0142\\u0105d|sp\\u00e4rra|f\\u00f6rs\\u00f6k igen|sp\\u00e6rret|sperret|pr\\u00f8v igen|pr\\u00f8v igjen",
);
// The question for something more than the password: the words of a page that is about it.
const SECOND = any(
  "two.?(factor|step)|2.?step|\\b(2|m)fa\\b|second (factor|step)|authenticat(or|ion)|security key|pass.?key|\\bverify\\b|verif\\w+ (code|link|e-?mail|required|method|step|app|request)|(confirm|prove) (it.?s|that|your (identity|sign|log|e-?mail|device|phone))|\\bapprove\\b|tap (yes|allow|the)",
  "check your (phone|e-?mail|inbox|device|messages|app)|(choose|select|pick) .{0,30}(method|code|factor|option to)|(want|like|prefer) to .{0,30}(code|verify|confirm)|(send|sent) (you|a|an)\\b|(enter|get|receive|need) .{0,20}code|(open|use) (the|your) .{0,30}(app|device|phone)|one more step|almost (there|done)|(trust|remember|recogni[sz]e) (this|your) (device|browser|computer)|new device|to continue",
  "on your (phone|mobile|device|watch)|\\bqr\\b|(add|enter|provide|update) (a|your) .{0,20}(phone|mobile|recovery)",
  "zwei.?(faktor|stufen|schritt)|zweite\\w* (faktor|schritt)|best(ae|\\u00e4)tig(e\\b|en\\b|ung)|(push|photo|chip|sms).?tan|secure.?go|freigabe|authentifi|authentisier|kundenauth|telefonnummer .{0,20}(angeben|hinterlegen|hinzuf)|posteingang|(code|link|nachricht) .{0,30}(gesendet|geschickt|eingeben|senden|erhalten)|w(ae|\\u00e4)hle\\w* .{0,30}(methode|verfahren)|freigeben|sicherheitsschl|neues ger(ae|\\u00e4)t",
  "autenticaci|autentica\\u00e7|\\bautentica|(tu|su) m\\u00f3vil|v\\u00e9rifi(ez|cation)|confirmez|approuvez|autorisez|validez|(votre|ton) (t\\u00e9l\\u00e9phone|appareil)|code (de|\\u00e0) |verifi(ca|que|caci\\u00f3n|ca\\u00e7\\u00e3o) |aprueb|autoriz(a|ar|ce) |confirm(a|e) (tu|su|que|seu|sua|a)\\b|(tu|su|seu|tuo|jouw?|je|uw) (tel\\u00e9fono|telefone|celular|telem\\u00f3vel|telefono|telefoon|toestel)|c\\u00f3digo de|codice (di|otp)|\\bapprova\\b|conferma (la|il|che|di)|controleer|bevestig|goedkeur",
  "potwierd|zatwierd|(sprawd\\u017a|na|din|p\\u00e5) .{0,8}telefon|weryfik|godk\\u00e4nn|bekr\\u00e4fta|bekr\\u00e6ft|bekreft|godkend|godkjenn|\\bkod(e|en|u)?\\b|tofaktor|tv\\u00e5faktor",
);
// What somebody is told to do now. In running text only this counts: a sentence that begins with it, or that says what has just been sent.
const TOLD = any(
  "(check|look at) your (phone|inbox|device|messages|app|e-?mail)|(open|use|launch) (the|your) .{0,40}(app\\b|device|phone|authenticator|security key|passkey)|approve (the|this|it|your|a)\\b|scan (this|the) .{0,10}(qr|code)|respond to (it|the)|tap (yes|allow|approve)",
  "(notification|request|message|code|prompt|e-?mail|text|link) .{0,20}sent to (you|your|a)\\b|we.{0,8} (sent|texted|e-?mailed) (you|a|an)\\b.{0,40}(code|link|notification|request|message|prompt)|enter .{0,20}\\bcode\\b|(confirm|prove|verify) (it.?s you|that (it|you)|your identity)",
  "please verify your|(choose|select|pick) .{0,30}(method|way to (verify|confirm|sign))",
  "((oe|\\u00f6)ffne|starte|nutze|verwende)n? (sie|die|deine) .{0,40}(app\\b|ger(ae|\\u00e4)t|handy|smartphone)|(pr(ue|\\u00fc)fe|schaue)n? (sie|deine?) .{0,40}(handy|smartphone|app\\b|telefon|posteingang)|(gib|geben sie) .{0,60}(\\bfrei\\b|code|\\btan\\b)|best(ae|\\u00e4)tigen? (sie|die|deine)\\b|scannen sie",
  "(auftrag|benachrichtigung|mitteilung|nachricht|code|anfrage|link) .{0,50}(gesendet|geschickt)|freigabe .{0,20}(erforderlich|ausstehend)",
  "(ouvrez|utilisez|lancez) .{0,40}(appli|appareil|t\\u00e9l\\u00e9phone|mobile)|(notification|demande|code|message|lien) .{0,40}envoy|(acceptez|approuvez|validez|confirmez|autorisez) (la|le|cette|votre)|scannez|saisissez .{0,20}code",
  "(abre|abra|usa|utiliza) .{0,40}(app\\b|aplicaci|dispositivo|m\\u00f3vil|tel\\u00e9fono)|(notificaci|c\\u00f3digo|solicitud|mensaje|enlace).{0,40}enviad|hemos enviado|ac[e\\u00e9]pt(ala|elo|ela|alo)|aprueb(a|e) (la|el)|escanea|(introduce|ingresa) .{0,20}c\\u00f3digo",
  "(sprawd\\u017a|zatwierd\\u017a|godk\\u00e4nn|bekr\\u00e4fta|bekr\\u00e6ft|bekreft|godkend|godkjenn|goedkeur|bevestig|approva|conferma|aprove|confirme) ",
);
const CHANGE = any(
  "(must|have to|need to|required to|before you) .{0,20}(change|update|set|choose|create|reset|accept)|(please|time to) .{0,20}(change|update|set|choose|create|reset|accept) .{0,20}(password|terms|profile|policy|details)|password .{0,20}(must|has to|needs to|expire)|(choose|set|create|enter) (a|your) new password|(updated|changed|new) (terms|privacy)|(accept|agree to) (the|our) ",
  "(passwort|kennwort) .{0,30}((ae|\\u00e4)ndern|erneuern|neu)|neues (passwort|kennwort)|nutzungsbedingungen .{0,20}(zustimmen|ge(ae|\\u00e4)ndert)|nouveau mot de passe|nueva contrase\\u00f1a|nuova password|nieuw wachtwoord|nova senha|nowe has\\u0142o|nytt l\\u00f6senord|ny adgangskode|nytt passord",
);
// A page that is still building itself: short, and nothing but this.
const LOADING = /loading|please wait|one moment|just a (moment|second)|redirect|signing (you )?in|logging (you )?in|wird geladen|l(ae|\u00e4)dt|bitte warten|einen moment|weiter(ge)?leit|chargement|patient|cargando|espere|caricamento|attend|laden|moment|carregando|aguarde|\u0142adowanie|laddar|indl\u00e6ser|laster|(completing|finishing) .{0,12}(authentication|sign|log)|wird (gerade )?abgeschlossen/;
// The question whether to stay signed in comes after the password was taken, and nothing hangs on the answer.
const STAY = /(stay|remain|keep me) (signed|logged) in|angemeldet bleiben|rester connect|mantener la sesi/;
// A word by which a page without a `lang` shows that it speaks one of the languages above.
const READABLE = /password|passwort|kennwort|mot de passe|contrase\u00f1a|wachtwoord|senha|palavra-passe|has\u0142o|l\u00f6senord|adgangskode|passord|sign.?(in|out)|log.?(in|out)|anmelden|abmelden/;

// Said to somebody who is not in.
const OUTSIDE = /not (logged|signed) in|nicht (angemeldet|eingeloggt)|please (log|sign).?(in|on)\b|bitte (melden|loggen) sie|bitte (anmelden|einloggen)/;

const START = 900; // letters: what a page is about stands at its beginning, further down it tells stories
const low = (s) => String(s || "").toLowerCase();
const startOf = (lines) => { let n = 0; return lines.filter((l) => (n += l.length + 1) <= START || n === l.length + 1); };

/** The lines and warnings that are there now and were not before. `texts`: `inPage` "text" of the frames asked, null where none could be. */
export function newTexts(before, after) {
  const old = new Set(before.flatMap((t) => (t ? [...t.lines, ...t.loud] : [])));
  return { start: after.flatMap((t) => (t ? startOf(t.lines).filter((l) => !old.has(l)) : [])), loud: after.flatMap((t) => (t ? t.loud.filter((l) => !old.has(l)) : [])) };
}

/**
 * What is the page about: `heads`, the title and the first headings, and `prose`, its beginning without what links and buttons say; only what is new. `little`: there is
 * hardly more on it than a sentence or two, with next to nothing to go on to.
 */
const FEW = 5, SHORT = 600;
export function aboutOf(before, after) {
  const old = new Set(before.flatMap((t) => (t ? [...t.lines, ...t.loud, ...(t.prose || [])] : []))), there = after.filter(Boolean);
  const prose = there.flatMap((t) => t.prose || []), sum = (f) => there.reduce((n, t) => n + f(t), 0);
  return {
    heads: there.flatMap((t) => (t.heads || []).filter((l) => !old.has(l))), prose: there.flatMap((t) => startOf(t.prose || []).filter((l) => !old.has(l))),
    little: sum((t) => t.links || 0) <= FEW && prose.join(" ").length <= SHORT && prose.some((l) => l.split(" ").length >= 4),
  };
}

/** Can it be read at all: the language it says it is in, and the letters? `texts` with those of the sign-in page. */
export function readable(texts) {
  const there = texts.filter(Boolean);
  const all = low(there.flatMap((t) => t.lines).join(" ")), letters = all.match(/\p{L}/gu) || [];
  if (letters.filter((c) => c > "\u024f").length > letters.length / 4) return false;
  const said = there.map((t) => low(t.lang).split(/[-_]/)[0]).filter(Boolean);
  return said.length ? said.every((l) => LANGUAGES.has(l)) : READABLE.test(all);
}

// Is that a refusal? `kind`: of what was sent.
const refused = (text, kind) => !HARD.test(text) && !BESIDE.test(text) && !CHANGE.test(text) && (WRONG.test(text) || failed(text) || (kind === "code" && WRONG_CODE.test(text)));
const failed = (text) => { const rest = text.replace(FAILED, ""); return rest !== text && (NAMED.test(rest) || !rest.replace(NO_REASON, "")); };
const troubled = (answers) => answers.some((s) => s === 429 || s >= 500);

/**
 * The form that was sent stands there again. `answers`: the statuses the submit was answered with; `texts`: what the page says now and did not before, and
 * what an `alert` said; `kind`: `login`, `username` or `code`; `left`: a field was left empty that the website may have wanted. → `rejected` or `unknown`.
 */
export function formAgain({ answers = [], texts = [], left = false, kind = "login" }) {
  const said = low(texts.join(" \n "));
  return answers.length && !left && !troubled(answers) && refused(said, kind) ? "rejected" : "unknown";
}

/** Does a page without the form say that something else was wrong: too many attempts, locked, expired? On one of the inside only its headings count. `lines`, `loud`, `heads`, `signOut`: `inPage` "text". */
export function amiss({ lines, loud, heads, signOut }) {
  const said = low((signOut ? heads : [...startOf(lines), ...loud]).join(" \n "));
  return HARD.test(said) || TROUBLE.test(said);
}

/**
 * Is there a way to sign out that is evidence? `before`: the texts of the sign-in pages, `now`: those of the page; `here`: it is on the website of the form.
 * One in sight, unless it stood there before; if it stood there unseen (a page that has both menus and switches), the way in must be gone, too.
 */
export function wayOut({ before, now, here = true }) {
  const any = (list, what) => list.some((t) => t?.[what]);
  const outside = any(now, "offers") || OUTSIDE.test(low(now.flatMap((t) => t?.lines || []).join(" \n ")));
  if (any(now, "signOut") && !any(before, "signOut")) return !any(before, "tucked") || !outside;
  return here && !outside && any(now, "tucked") && !any(before, "tucked") && !any(before, "signOut");
}

/**
 * What the words of a page without a form say against a sign-in → "no", "step" (it wants something more), "perhaps" (it may), or "". `seen`: a way to sign out is in sight
 * that counts, `way`: there is one at all.
 */
function against({ fresh, about: { heads: first, prose: running, little }, dialogs = [], seen, way }) {
  const text = (...lists) => low(lists.flat().join(" \n ")), all = text(fresh.start, fresh.loud, dialogs), heads = text(first, dialogs), prose = text(running);
  const counts = seen ? `${heads} \n ${little ? prose : ""}` : way && !little ? `${heads} \n ${prose}` : all;
  if ([WRONG, HARD, TROUBLE, CHANGE].some((words) => words.test(counts))) return "no";
  const told = TOLD.test(way ? prose : all);
  if (SECOND.test(heads) || TOLD.test(heads) || (told && (little || !way))) return "step";
  return told || (!seen && SECOND.test(counts)) ? "perhaps" : "";
}
// Does what the page asks for (field-detector.js `openQuestion`) stand in the way? Beside a way out in sight only what nobody asks who is in.
const blocks = (asks, { seen, way }) => asks === "must" || (asks === "more" && !seen) || (asks !== "" && !way);

/**
 * No form any more. `status`: of the document, 0 if it is the one from before; `fresh`: `newTexts`; `about`: `aboutOf`; `says`: is any text to be seen; `signOut`: a way to
 * sign out is in sight that was not there before; `way`: `wayOut`; `asks`: what the page wants, "", "any", "more" or "must"; `legible`: `readable`. →
 *   `in`       signed in, as far as this page can show it
 *   `stay`     it only asks whether to stay signed in
 *   `perhaps`  nothing speaks against it: the proof decides
 *   `wrong`    it says that name or password is wrong: the proof decides
 *   `second_step`, `unknown`, and `null` while there is nothing to go by yet
 */
export function formGone({ answers = [], status = 0, fresh = { start: [], loud: [] }, about = { heads: [], prose: [], little: false }, says = false, signOut = false, way = false, asks = "", legible = true, dialogs = [] }) {
  if (!says) return null;
  const start = low(fresh.start.join(" \n ")), all = low([...fresh.start, ...fresh.loud, ...dialogs].join(" \n "));
  if (start.length < 80 && !signOut && LOADING.test(start) && !TOLD.test(start)) return null;
  if (!answers.length || !legible || status >= 500 || troubled(answers)) return "unknown";
  if (refused(all)) return signOut ? "unknown" : "wrong";
  if (status >= 400 || answers.some((s) => s >= 400) ) return "unknown";
  if (STAY.test(low(about.heads.join(" \n "))) && !asks) return "stay";
  const seen = signOut && way, words = against({ fresh, about, dialogs, seen, way });
  if (words === "step") return "second_step";
  if (words || blocks(asks, { seen, way })) return "unknown";
  return way && !about.little ? "in" : "perhaps";
}

/**
 * What the address of the sign-in shows when it is loaded once more, without any value. `form`: `scan`'s kind or status; `text`: of the page; `asks`: what it
 * wants; `before`: of the sign-in page as it was; `status`: of the document; `here`: it is on the website of the form. → `out` (the form is there), `in`, or `unknown`.
 */
export function proven({ form, status = 0, text = null, asks = "", before = [], here = true }) {
  if (form === "login" || form === "username") return "out";
  if (form !== "no_form" || status >= 400 || !text?.lines.length) return "unknown";
  const way = wayOut({ before, now: [text], here }), seen = way && Boolean(text.signOut);
  return way && readable([...before, text]) && !blocks(asks, { seen, way }) && !against({ fresh: newTexts(before, [text]), about: aboutOf(before, [text]), seen, way }) ? "in" : "unknown";
}

/** Does an address, or the body of a request, carry the value, in any form it can have there? */
export function addressHolds(address, value) {
  if (!value) return false;
  const all = [String(address)];
  try { all.push(decodeURIComponent(all[0].replace(/\+/g, " "))); } catch { /* not encoded */ }
  const forms = [value, encodeURIComponent(value), new URLSearchParams({ v: value }).toString().slice(2), JSON.stringify(value).slice(1, -1), Buffer.from(value).toString("base64"), Buffer.from(value).toString("base64url")];
  return all.some((a) => forms.some((f) => a.includes(f)));
}
