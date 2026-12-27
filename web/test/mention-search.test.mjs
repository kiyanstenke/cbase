// The search behind "@" in the composer names its chat in both clients: a chat that works in a folder of a connected machine means the files there, and
// without its name the server lists its own. What the server makes of it: server/backend/test/machine-files.test.js.
//
// SABOTAGE (each seen red): `chat` out of the request of a client, or named otherwise in the server → the test of that name.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
/** The one place of `anchor` and the `length` characters around it; none or several is an error, not an empty answer. */
function around(file, anchor, length = 500) {
  const parts = read(file).split(anchor);
  assert.equal(parts.length, 2, `${file}: "${anchor}" stands there ${parts.length - 1} times`);
  return parts[0].slice(-length) + anchor + parts[1].slice(0, length);
}

test("the server reads the chat of a file search", () => {
  assert.match(around("server/backend/electron/server/workspaces/routes.js", 'if (sub === "/file-search"'), /url\.searchParams\.get\("chat"\)/);
});
test("web: the request names the open chat", () => {
  assert.match(around("web/src/components/chat/ChatComposer.tsx", "/file-search?q="), /\/file-search\?q=[^`]*\$\{activeId \? `&chat=\$\{activeId\}` : ""\}/);
});
test("iOS: the request names the chat, once there is one", () => {
  const code = around("mobile/CbaseMobile/Chat/ChatViewModel+Actions.swift", "/file-search\"");
  assert.match(code, /let chat = self\.isDraft \? \[\] : \[URLQueryItem\(name: "chat", value: self\.chat\.id\)\]/);
  assert.match(code, /query: \[URLQueryItem\(name: "q", value: query\)\] \+ chat/);
});
