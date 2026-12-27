// No test starts the CLI of the person whose machine it runs on: that would sign in as them and spend their subscription. Where nobody has put a fake, the
// name leads nowhere and the turn fails. Imported by quiet.mjs, and so by every harness, before any of them notes what stood there: what they give back
// leads nowhere too. The gate sets the same for every test process (tools/check/targets/check.mjs).
process.env.CLAUDE_BIN ||= "/nonexistent/claude";
process.env.CODEX_BIN ||= "/nonexistent/codex";
