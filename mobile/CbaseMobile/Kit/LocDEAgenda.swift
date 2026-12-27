import Foundation

// German translations: agenda per coding chat. The time keys come from Agenda.sinceText (not literal).
let LocDEAgenda: [String: String] = [
    "Agenda": "Agenda",
    "In progress": "In Arbeit",
    "{n} done": "{n} erledigt",
    "{done} of {total} done": "{done} von {total} erledigt",
    "updated {when}": "aktualisiert {when}",
    "{n} min ago": "vor {n} Min.",
    "{n} h ago": "vor {n} Std.",
    "1 day ago": "vor 1 Tag",
    "{n} days ago": "vor {n} Tagen",
    "No agenda yet. The model creates one as soon as it has a plan.": "Noch keine Agenda. Das LLM legt sie an, sobald es einen Plan hat.",
    "This chat keeps no agenda — only coding chats have one.": "Dieser Chat führt keine Agenda — nur Coding-Chats haben eine.",
    "The agenda could not be loaded: {error}": "Die Agenda ließ sich nicht laden: {error}",
    "The agenda keeper is failing here, first {when}: {reason}": "Der Agenda-Pfleger scheitert hier, erstmals {when}: {reason}",
    "The agenda keeper is waiting, stopped {when}: {reason}": "Der Agenda-Pfleger wartet, angehalten {when}: {reason}",
    // Agenda tree: notes and description
    "Show note": "Notiz zeigen",
    "Show description": "Beschreibung zeigen",
    "expanded": "aufgeklappt",
    "collapsed": "zugeklappt",
    // Agenda keeper marking
    "by the agenda keeper": "vom Agenda-Pfleger",
    "Show agenda keeper": "Agenda-Pfleger zeigen",
    "Added by the agenda keeper": "Vom Agenda-Pfleger angelegt",
    "Set by the agenda keeper": "Vom Agenda-Pfleger gesetzt",
    "before: {status}": "vorher: {status}",
    "in progress": "in Arbeit",
    // Later edits (Agenda.swift upkeepAfterwards, not literal)
    "edited by the main agent afterwards": "danach vom Hauptagenten bearbeitet",
    "taken back by the main agent afterwards": "danach vom Hauptagenten zurückgenommen",
    "taken over by the main agent afterwards": "danach vom Hauptagenten übernommen",
    // Navigation: done points hidden, search, archive
    "Hide done": "Erledigte ausblenden",
    "Search the agenda": "Agenda durchsuchen",
    "Searching…": "Suche läuft …",
    "More matches — narrow the search.": "Weitere Treffer — Suche eingrenzen.",
    "The archive could not be searched: {error}": "Das Archiv ließ sich nicht durchsuchen: {error}",
    "Archive ({n})": "Archiv ({n})",
    "The archive could not be loaded: {error}": "Das Archiv ließ sich nicht laden: {error}",
]
