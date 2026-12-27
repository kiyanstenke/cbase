import Foundation

// The settings of a workspace and its deletion, word for word those of the web (web/test/ios-workspace-settings.test.mjs); no key of the other
// tables.
let LocDEWorkspaces: [String: String] = [
    // ── Settings ──
    "Workspace settings": "Workspace-Einstellungen",
    "Delete workspace": "Workspace löschen",
    // ── What goes, and what holds it up ──
    "This cannot be undone.": "Das lässt sich nicht rückgängig machen.",
    "Deleted for good": "Endgültig gelöscht werden",
    "There is nothing in it yet.": "Es ist noch nichts darin.",
    "{chats}, {n} of them archived": "{chats}, davon {n} archiviert",
    "1 scheduled job": "1 geplanter Auftrag",
    "{n} scheduled jobs": "{n} geplante Aufträge",
    "1 credential": "1 Credential",
    "{n} credentials": "{n} Credentials",
    "1 imported website": "1 importierte Website",
    "{n} imported websites": "{n} importierte Websites",
    "This has to end first": "Das muss zuerst enden",
    "Stopped with it": "Wird dabei beendet",
    "1 terminal": "1 Terminal",
    "{n} terminals": "{n} Terminals",
    "Copies of the stack are cleared away first: {names}. Delete again after that.": "Zuerst werden Kopien des Stacks weggeräumt: {names}. Danach noch einmal löschen.",
    "Type “{name}” to confirm": "Tippe zur Bestätigung „{name}“",
    // ── The files ──
    "Also delete the files on the server": "Auch die Dateien auf dem Server löschen",
    "Otherwise the project code and the volumes of the project containers stay on the server.":
        "Sonst bleiben der Code der Projekte und die Volumes der Projekt-Container auf dem Server.",
    "Otherwise the project code stays on the server.": "Sonst bleibt der Code der Projekte auf dem Server.",
    "Looking for commits and changes that exist only here…": "Commits und Änderungen, die es nur hier gibt, werden gesucht…",
    "These projects lie elsewhere, their files stay: {names}": "Diese Projekte liegen woanders, ihre Dateien bleiben: {names}",
    "Delete with files": "Mit Dateien löschen",
    "could not be checked": "konnte nicht geprüft werden",
    "not everything could be checked": "nicht alles konnte geprüft werden",
    "{names} (not under version control)": "{names} (nicht unter Versionskontrolle)",
    "{names} and {n} more": "{names} und {n} weitere",
    "Beside the projects": "Neben den Projekten",
    "1 commit, no remote": "1 Commit, kein Remote",
    "{n} commits, no remote": "{n} Commits, kein Remote",
    "1 commit not pushed": "1 Commit nicht gepusht",
    "1 changed file": "1 geänderte Datei",
    "{n} changed files": "{n} geänderte Dateien",
    "1 stash": "1 Stash",
    "ignored by git: {names}": "von Git ignoriert: {names}",
    "could not be read: {names}": "nicht lesbar: {names}",
    "Everything git tracks is committed and pushed.": "Alles, was Git verfolgt, ist committet und gepusht.",
    "There is nothing in the folder.": "Im Ordner liegt nichts.",
    "Only here, lost with the files:": "Nur hier vorhanden, mit den Dateien verloren:",
    // ── Afterwards ──
    "The server has not answered yet. If the deletion is still running, this window closes when it is done.":
        "Der Server hat noch nicht geantwortet. Läuft das Löschen noch, schließt sich dieses Fenster, sobald es fertig ist.",
    "This workspace no longer exists": "Diesen Workspace gibt es nicht mehr",
    "The workspace was deleted.": "Der Workspace wurde gelöscht.",
    "The workspace was deleted. Left on the server: {names}": "Der Workspace wurde gelöscht. Auf dem Server übrig: {names}",
]
