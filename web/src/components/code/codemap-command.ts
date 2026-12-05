// "Show on Code Map" in the editor's context menu (spec "Codekarte", slice 4): in a code tab of a coding chat, for a TS/JS or Python file,
// the entry opens the chat's code map view focused on the function at the cursor. It only sends the window event
// (lib/chat-tabs.ts `showOnCodemap`); the chat whose target is the editor's opens the view (chat/chatTabs.ts). Outside a chat's code
// area (Coding → Files) the entry is hidden: there is no code map there.
import { command, registerCommand } from "@/lib/editor-commands";
import { showOnCodemap } from "@/lib/chat-tabs";
import type { EditorContext } from "@/components/code/lsp-core";

export const CODEMAP_COMMAND = "cbase.codemap.show";
/** The languages the code map indexes (lib/api/lsp.ts `LspLanguage`; "ts" covers JavaScript too). */
const MAPPED = new Set(["ts", "python"]);

export function registerCodemapCommand(): void {
  if (command(CODEMAP_COMMAND)) return;
  registerCommand<EditorContext>({
    id: CODEMAP_COMMAND,
    title: "Show on Code Map",
    group: "navigation",
    rank: 70,
    condition: (situation, k) => situation.language && Boolean(k.file && MAPPED.has(k.file.language)) && Boolean(k.view.dom.closest("[data-chat-code]")),
    execute: (k) => {
      if (!k.file) return;
      const line = k.view.state.doc.lineAt(k.view.state.selection.main.head).number - 1;
      showOnCodemap({ target: { apiBase: k.file.buffer.target.apiBase, instance: k.file.buffer.target.instance ?? null }, path: k.file.buffer.path, line });
    },
  });
}
