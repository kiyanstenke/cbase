// The menus macOS expects of every app, with their labels. Electron's roles bring the function, the shortcut and an ENGLISH label, whatever the
// language of the app or of macOS (measured with Electron 44: `Menu.buildFromTemplate([{ role: "editMenu" }])` under -AppleLanguages "(de)"),
// so each entry says its own; the words are those of Apple's apps. What macOS adds by itself (dictation, emoji, the tiling of windows) it names itself.
// Test: test/menu.test.mjs holds the entries against the ones Electron has for these roles.
const line = { type: "separator" };

export function roleMenus(say, name) {
  const named = (text) => text.replace("{name}", name);
  return {
    app: {
      role: "appMenu",
      submenu: [
        { role: "about", label: named(say("About {name}")) }, line,
        { role: "services", label: say("Services") }, line,
        { role: "hide", label: named(say("Hide {name}")) },
        { role: "hideOthers", label: say("Hide Others") },
        { role: "unhide", label: say("Show All") }, line,
        { role: "quit", label: named(say("Quit {name}")) },
      ],
    },
    edit: {
      role: "editMenu",
      label: say("Edit"),
      submenu: [
        { role: "undo", label: say("Undo") },
        { role: "redo", label: say("Redo") }, line,
        { role: "cut", label: say("Cut") },
        { role: "copy", label: say("Copy") },
        { role: "paste", label: say("Paste") },
        { role: "pasteAndMatchStyle", label: say("Paste and Match Style") },
        { role: "delete", label: say("Delete") },
        { role: "selectAll", label: say("Select All") }, line,
        {
          label: say("Substitutions"),
          submenu: [
            { role: "showSubstitutions", label: say("Show Substitutions") }, line,
            { role: "toggleSmartQuotes", label: say("Smart Quotes") },
            { role: "toggleSmartDashes", label: say("Smart Dashes") },
            { role: "toggleTextReplacement", label: say("Text Replacement") },
          ],
        },
        {
          label: say("Speech"),
          submenu: [
            { role: "startSpeaking", label: say("Start Speaking") },
            { role: "stopSpeaking", label: say("Stop Speaking") },
          ],
        },
      ],
    },
    window: {
      role: "windowMenu",
      label: say("Window"),
      submenu: [
        { role: "minimize", label: say("Minimize") },
        { role: "zoom", label: say("Zoom") }, line,
        { role: "front", label: say("Bring All to Front") },
      ],
    },
  };
}
