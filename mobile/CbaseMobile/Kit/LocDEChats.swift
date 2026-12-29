import Foundation

// German translations: chat settings, archive view, composer strip and slash answers.
let LocDEChats: [String: String] = [
    // Settings → Chats
    "Archive chats automatically": "Chats automatisch archivieren",
    "After days without a new message": "Nach Tagen ohne neue Nachricht",
    "Days without a new message": "Tage ohne neue Nachricht",
    "Please enter a whole number from 1 to 365.": "Bitte eine ganze Zahl von 1 bis 365.",
    // Archive view
    "archived automatically": "automatisch archiviert",
    // Composer strip: compacting and goal
    "Compacting the context…": "Kontext wird komprimiert…",
    "Messages are queued and start right after.": "Nachrichten werden eingereiht und laufen danach los.",
    "Pursuing goal": "Ziel wird verfolgt",
    "Goal paused": "Ziel pausiert",
    "Delete goal": "Ziel löschen",
    "Pause goal": "Ziel pausieren",
    "Resume goal": "Ziel fortsetzen",
    "Expand goal": "Ziel aufklappen",
    "Collapse goal": "Ziel zuklappen",
    // Paused goal
    "The goal is paused: the harness does not check it until you resume it from the goal row above the input field. Saving a changed text resumes it as well.": "Das Ziel ist pausiert: der Harness prüft es nicht, bis du es an der Ziel-Zeile über dem Eingabefeld fortsetzt. Speichern mit geändertem Text setzt es ebenfalls fort.",
    "Paused — it is not pursued until you resume it from the goal row.": "Pausiert — es wird nicht verfolgt, bis du es an der Ziel-Zeile fortsetzt.",
    // Save artifacts and folder context
    "Save changes?": "Änderungen speichern?",
    "\"{name}\" has unsaved changes.": "„{name}“ hat ungespeicherte Änderungen.",
    "saved": "gespeichert",
    "The file has changed elsewhere in the meantime. Saving will fail — copy your text and open the file again.": "Die Datei wurde inzwischen woanders geändert. Speichern schlägt fehl — sichere deinen Text und öffne sie neu.",
    // Images from the clipboard
    "Could not read the image from the clipboard.": "Bild aus der Zwischenablage konnte nicht gelesen werden.",
    // Slash command answers
    "Goal cleared.": "Ziel entfernt.",
    "No goal set.": "Kein Ziel gesetzt.",
    "Available: full, auto, plan, ask.": "Verfügbar: voll, auto, plan, fragen.",
    "Current: **{model}**\n\nAvailable:\n{list}": "Aktuell: **{model}**\n\nVerfügbar:\n{list}",
    "Unknown: \"{arg}\". Use /model for the list.": "Unbekannt: „{arg}“. Nutze /model für die Liste.",
    "Replies: {n}\n\nContext now: {used} / {window} ({percent} %)\n\nOutput total: ~{output} tokens\n\nRuntime total: {time}": "Antworten: {n}\n\nKontext aktuell: {used} / {window} ({percent} %)\n\nAusgabe gesamt: ~{output} Tokens\n\nLaufzeit gesamt: {time}",
    "_Runs via your Claude subscription._": "_Läuft über dein Claude-Abo._",
    // Stream
    "Unknown error": "Unbekannter Fehler",
    // Child chats (Chat/ChatTree.swift, the chat lists, deleting and archiving)
    "Collapse child chats": "Unter-Chats einklappen",
    "Expand child chats": "Unter-Chats ausklappen",
    "Delete with child chats": "Mit Unter-Chats löschen",
    "Delete, keep child chats": "Löschen, Unter-Chats behalten",
    "It has child chats: keep them (they move up one level) or delete them too.": "Er hat Unter-Chats: behalten (sie rücken eine Ebene nach oben) oder mitlöschen.",
    "It has 1 child chat: keep it (it moves up one level) or delete it too.": "Er hat 1 Unter-Chat: behalten (er rückt eine Ebene nach oben) oder mitlöschen.",
    "It has {n} child chats: keep them (they move up one level) or delete them too.": "Er hat {n} Unter-Chats: behalten (sie rücken eine Ebene nach oben) oder mitlöschen.",
    "Archive?": "Archivieren?",
    "Its 1 child chat goes to the archive with it.": "Sein Unter-Chat geht mit ins Archiv.",
    "Its {n} child chats go to the archive with it.": "Seine {n} Unter-Chats gehen mit ins Archiv.",
    // What child chats report (Models/ChatTreeModels.swift `ReportWords`, not literal) and the section "Child chats"
    "Child chats": "Unter-Chats",
    "Blocked": "Blockiert",
    "No report": "Keine Meldung",
    "Idle": "Ruht",
    "Archived": "Archiviert",
    "Show more": "Mehr zeigen",
    "Role of this chat": "Rolle dieses Chats",
    "Add role": "Rolle hinzufügen",
    "For example: You only review, you change no code.": "Zum Beispiel: Du prüfst nur, du änderst keinen Code.",
    "The role was not saved: {error}": "Die Rolle wurde nicht gespeichert: {error}",
    "Its chats stand below their parent chats.": "Seine Chats stehen unter ihren übergeordneten Chats.",
    // Putting a chat into a team and taking it out (Chat/ChatTeamSheet.swift)
    "Add to a team…": "In ein Team aufnehmen…",
    "Change the team…": "Team ändern…",
    "Take out of the team": "Aus dem Team nehmen",
    "Add to a team": "In ein Team aufnehmen",
    "Change the team": "Team ändern",
    "The chat goes under another one and reports to it. It keeps its history, model, permissions and project, and brings its child chats.": "Der Chat kommt unter einen anderen und meldet an ihn. Verlauf, Modell, Rechte und Projekt behält er, seine Unter-Chats kommen mit.",
    "Parent chat": "Übergeordneter Chat",
    "There is no other chat it could go under.": "Es gibt keinen anderen Chat, unter den er kommen könnte.",
    "Role (optional)": "Rolle (optional)",
    "Its reports wake the parent chat": "Seine Meldungen wecken den übergeordneten Chat",
    "After each result": "Nach jedem Ergebnis",
    "When all are done": "Wenn alle fertig sind",
    "Its own board rests while it is in a team and is there again afterwards.": "Sein eigenes Board ruht, solange er in einem Team ist, und ist danach wieder da.",
    // Settings → Chats: chats that keep waking each other
    "Notice when chats keep waking each other": "Hinweis bei gegenseitigem Wecken",
    "Automatic wake-ups without progress; 0 turns it off.": "Automatische Weckrufe ohne Fortschritt; 0 schaltet aus.",
    "You get a notification and the agents a reminder to come to an end. Nothing is stopped. The count starts again when you write or a child chat finishes.": "Du bekommst eine Mitteilung, die Agenten die Erinnerung, zum Ende zu kommen. Nichts wird angehalten. Gezählt wird neu, sobald du schreibst oder ein Unter-Chat fertig wird.",
    "Please enter a whole number from 0 to 500.": "Bitte eine ganze Zahl von 0 bis 500.",
]
