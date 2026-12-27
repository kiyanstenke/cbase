// Small rules of machine/service.js that no frame of the channel shows.
//
// SABOTAGE (each seen red): `channelUrl` without the comparison of the host → "only encrypted".
import assert from "node:assert/strict";
import test from "node:test";
import { channelUrl, mergeEnv } from "../service.js";

test("the channel goes only encrypted, except to this very machine", () => {
  for (const url of ["wss://example.com/x", "ws://localhost:1/x", "ws://127.0.0.1:1/x", "ws://[::1]:1/x"]) assert.equal(channelUrl(url).href, url);
  for (const url of ["ws://example.com/x", "ws://192.0.2.1/x", "ws://localhost.example.com/x", "http://localhost/x", "https://example.com/x", "file:///x"]) assert.throws(() => channelUrl(url), /not encrypted/, url);
});

test("a name given twice in different case is one name, the later value counts", () => {
  assert.deepEqual(mergeEnv({ Path: "a", HOME: "h" }, { PATH: "b", path: "c" }), { HOME: "h", path: "c" });
});
