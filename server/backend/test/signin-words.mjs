// Sentences of websites after a sign-in, as common programs say them, in their own languages. vault-outcome.test.js asks about each what it means.

/** The website says that name or password is wrong: `rejected`. */
export const REFUSALS = [
  "Unrecognized username or password. Forgot your password?", "Error: The username ada is not registered on this site. If you are unsure of your username, try your email address instead.", "Unknown email address. Check again or try your username.",
  "Fehler: Das Passwort, das du für den Benutzernamen ada eingegeben hast, ist nicht korrekt. Passwort vergessen?", "Fehler: Der Benutzername ada ist auf dieser Website nicht registriert.",
  "Error: La contraseña que has introducido para el nombre de usuario ada no es correcta. ¿Has olvidado tu contraseña?", "Erreur : le mot de passe saisi pour l’identifiant ada est incorrect. Mot de passe oublié ?",
  "These credentials do not match our records.", "Diese Kombination aus Zugangsdaten wurde nicht in unserer Datenbank gefunden.", "Ces identifiants ne correspondent pas à nos enregistrements.", "Estas credenciales no coinciden con nuestros registros.",
  "Fehlerhafte Zugangsdaten.", "Identifiants invalides.", "Credenciales no válidas.",
  "Bitte einen gültigen Benutzernamen und ein Passwort eingeben. Beide Felder berücksichtigen die Groß-/Kleinschreibung.", "Bitte Benutzername und Passwort für einen Staff-Account eingeben. Beide Felder berücksichtigen die Groß-/Kleinschreibung.",
  "Saisissez un nom d’utilisateur et un mot de passe valides.", "Por favor, introduzca un nombre de usuario y clave correctos.",
  "Could not find an account that matches the given credentials.", "Es konnte kein Account mit den angegebenen Zugangsdaten gefunden werden.", "Your authentication information is incorrect. Please try again.",
  "Your account or password is incorrect. If you don't remember your password, reset it now.", "Ihr Konto oder Kennwort ist falsch. Falls Sie Ihr Kennwort nicht mehr wissen, setzen Sie es jetzt zurück.", "We couldn't find an account with that username.",
  "Incorrect username or password.", "Invalid login or password.", "Wrong login or password.", "Falsche Anmeldedaten.", "Ungültiger Benutzername oder Passwort.", "Nom d'utilisateur ou mot de passe invalide.", "Usuario o contraseña incorrectos.",
  "Benutzername und Passwort stimmen nicht überein oder es besteht noch kein Konto!", "Login failed! Your user name or password was entered incorrectly.", "Login fehlgeschlagen. Bitte prüfen Sie Ihre Zugangsdaten.",
  "Le numéro fiscal ou le mot de passe n'est pas correct", "Login failed", "Login failed. Please try again.", "Anmeldung fehlgeschlagen", "Sign in failed. Please check your username and password.",
];

/** Something else is the reason, or none is given: never `rejected`, for the password may be right. */
export const NO_REFUSALS = [
  "Login failed. Please try again later.", "Login failed: could not connect to the authentication server.", "Login failed. Unable to contact the LDAP server.", "Login failed: another user is already logged in.",
  "Login failed. The maximum number of sessions has been reached.", "Login failed. Please confirm your email address first.", "Your account has not been activated yet. Login failed.", "Your login session is invalid. Please start again.",
  "Invalid login session. Please reload the page.", "Invalid login token.", "Invalid login link", "Invalid login request", "Sign in failed. Your organization requires you to use single sign-on.", "Authentication failed: internal server error", "Login failed. Error 1217",
  "Login failed. Ask the help desk.", "Your user account is not valid for this application.", "Login failed. Your password has expired.",
  "Anmeldung fehlgeschlagen. Bitte versuchen Sie es später erneut.", "Anmeldung fehlgeschlagen: Keine Verbindung zum Server.", "Anmeldung fehlgeschlagen. Sie haben keine Berechtigung für diese Anwendung.", "Anmeldung fehlgeschlagen. Ihr Konto wurde noch nicht freigeschaltet.",
  "Unable to sign in", "Anmeldung nicht möglich", "There was a problem with your login.",
];

/** Title or heading, then the text: it wants something more. */
export const STEPS = [
  ["Anmeldung mit pushTAN", "Bitte geben Sie den Auftrag in Ihrer S-pushTAN-App frei."], ["Harbour Bank", "Wir haben einen Auftrag an Ihre App gesendet. Öffnen Sie die App und geben Sie die Anmeldung dort frei."],
  ["Freigabe erforderlich", "Bitte prüfen Sie die Anmeldung und geben Sie sie frei."], ["Authentification forte", "Rendez-vous dans l'application pour continuer."], ["Harbour Bank", "Une notification a été envoyée sur votre mobile."], ["Harbour Bank", "Ouvrez l'application et acceptez la connexion."],
  ["Autenticación reforzada", "Entra en la app para seguir."], ["Harbour Bank", "Hemos enviado una notificación a tu móvil. Acéptala en la app para entrar."], ["Finish on your phone", "Have it ready."], ["Harbour Bank", "Scan this QR code with the Harbour app."],
  ["A notification was sent to your phone", "Respond to it there."], ["Harbour Bank", "Scannen Sie den QR-Code mit Ihrer Banking-App."], ["Add your phone number", "It protects your account from others."],
];
/** The account is in use elsewhere: nobody is in yet. */
export const TAKEN = [["You are already logged in on another device", "Your licence covers one device at a time."], ["Harbour", "Only one session is allowed at a time, please choose."], ["Sie sind bereits an einem anderen Gerät angemeldet", "Ihre Lizenz gilt für eines."]];

/** The inside of a program, with everyday words that sound like a second step or like trouble. */
export const INSIDES = [
  ["Dashboard", "WordPress 6.9.1 is available! Please update now.", "At a Glance"], ["Projects", "Protect your account by enabling two-factor authentication.", "harbour"], ["Bestellungen", "#1001 Bestätigt", "#1002 Offen"],
  ["Your orders", "Delivery is on the way, almost there"], ["Dashboard", "Certificates expired: 2"], ["Pipelines", "Build fehlgeschlagen"], ["Board", "To do", "Blocked", "In review", "Approve"], ["Inbox", "Verify your email address", "Your password has been changed"],
  ["Mon espace", "Documents expirés"], ["Projects", "Your trial expires in 12 days"], ["Finanzübersicht", "TAN-Verfahren", "Karte gesperrt"], ["Inbox", "Newsletter team: Verify your email address", "Bob: lunch?"],
];
