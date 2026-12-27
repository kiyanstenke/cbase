// Logins from the file of another password manager, and into one (web/src/lib/vault/csv.ts, sites.ts). The files here are written by hand
// after the formats the products document or their sources write; every value is made up.
//   (1) Chrome, Firefox, Safari/Passwords, 1Password, Bitwarden: website, user name, password, note and code land in their fields
//   (2) the table itself: quoted line breaks and quotes, every line end, a byte order mark, `;` and tab, a last line without its end;
//       quotes that do not fit together stop it with the line, because the logins behind would vanish in one cell
//   (3) what cannot be taken is named with its line and the reason — nothing disappears
//   (4) an unknown table is not guessed; with the columns said by hand it reads the same
//   (5) against the vault: the same, another password, twice in the file; both addresses of a login count
//   (6) websites as people type them; our own file comes back unchanged
//   (7) one cell is one address: no comma in it makes a second website; only a column of lists is taken apart, and what is not taken is named
//   (8) a first line that is a login is never a header: its password is no name of a column, and it is not lost
//   (9) letters: strict UTF-8, UTF-16 with its mark, otherwise a person looks; no replacement character is ever made
//   (10) a login that is there without its code, its note or a website is no "already there", and none "with another password"; a row is compared
//       with what the rows above it bring; the part of a name that says who it belongs to
//   (11) every cell of every row that is taken is in the vault or named by its column: over the table, not over the columns somebody thought of
//   (12) server/gateway/vault-csv-cases.json, the file the reader of the desktop app is held to, says what this one reads — and is enough to tell a wrong reader:
//       every sabotage below is noticed by the file alone as well, but the one of a column shown to a person who says which is which
// Sabotages (in memory, each red): line breaks end a quoted cell · a phone app taken for a website · user names compared by case · the file's
// own repetition not seen · every column taken for a list · a list cut inside a query · a list cut at every comma · one known word makes a
// header · a website does not count against one · bytes read without strictness · code and note not compared · a cell shown that is no address.
//
// Run:  node --test web/test/vault-csv.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CASES_FILE, FILES, LINK, SECRET, csvCases } from "./fixtures/vault-csv-cases.mjs";
import { vaultLib } from "./fixtures/vault-lib.mjs";

const lib = await vaultLib();
after(lib.drop);
const HELD = JSON.parse(fs.readFileSync(CASES_FILE, "utf8"));
const parse = (m, text) => { const rows = m.parseCsv(text), { columns, complete } = m.columnsOf(rows[0]); return { complete, ...m.loginsFrom(rows.slice(1), columns, rows[0]) }; };
const TOTP = { secret: SECRET, algorithm: "SHA1", digits: 6, period: 30 };

function files(m) {
  for (const [name, text] of Object.entries(FILES)) {
    const { complete, logins, skipped } = parse(m, text);
    assert.ok(complete, name);
    assert.equal(logins.length, 1, name);
    const [l] = logins;
    assert.deepEqual([l.sites, l.username, l.secret.password], [name === "Bitwarden" ? ["https://shop.example.com", "https://pay.example.com"] : ["https://shop.example.com"], "ada", "placeholder,1"], name);
    assert.equal(l.secret.note, name === "Firefox" ? "" : 'my "note"\nsecond line', name);
    assert.deepEqual(l.secret.totp, ["Chrome", "Firefox"].includes(name) ? null : TOTP, name);
    assert.deepEqual(skipped.map((s) => [s.row, s.why]), name === "Chrome" ? [[3, "app"]] : name === "Bitwarden" ? [[3, "kind"]] : [], name);
  }
}
test("(1) the files of five password managers", () => files(lib.M));

test("(2) the table: quotes, line ends, separators, a byte order mark", () => {
  const { parseCsv } = lib.M;
  const rows = [["url", "password"], ["a.example.com", 'x"\r\ny,;'], ["b.example.com", " z "]];
  const table = (cut, end) => `url${cut}password${end}a.example.com${cut}"x""\r\ny,;"${end}b.example.com${cut} z `;
  for (const cut of [",", ";", "\t"]) for (const end of ["\n", "\r\n", "\r"]) for (const mark of ["", "\uFEFF"]) for (const last of ["", end, end + end]) {
    assert.deepEqual(parseCsv(mark + table(cut, end) + last), rows, JSON.stringify([cut, end, mark, last]));
  }
  assert.deepEqual(parseCsv(""), []);
  assert.deepEqual(parseCsv('"url","a,b;c;d;e"\n1,2'), [["url", "a,b;c;d;e"], ["1", "2"]], "the separator is counted outside of quotes");
  assert.deepEqual(parseCsv('url,password\na,b"c\n'), [["url", "password"], ["a", 'b"c']], "a quote in the middle is a letter");
  assert.deepEqual(parseCsv('a,""\n"","b"\n'), [["a", ""], ["", "b"]]);
});
/** A file whose quotes do not fit together: not read, and the line in which the cell begins is said. */
function broken(m) {
  const head = "url,username,password,note\n", good = "https://c.example.com,ida,placeholder-c,\n";
  for (const [text, line] of [
    [`${head}https://a.example.com,ada,placeholder-a,"never closed\n${good}${good}`, 2],
    [`${head}${good}https://a.example.com,ada,"pla"ce",\n${good}`, 3],
    [`${head}https://a.example.com,ada,"x" ,\n`, 2],
    [`${head}https://b.example.com,eve,placeholder-b,"two\nlines"\nhttps://a.example.com,ada,placeholder-a,"three\nlines" more\n`, 4],
    [`${head.trim()}\r\nhttps://a.example.com,ada,placeholder-a,"two\r\nlines"\r\n"x`, 4], ["a,b\rc,\"d", 2], ['"', 1],
  ]) assert.throws(() => m.parseCsv(text), (e) => { assert.deepEqual([e.name, e.line], ["BrokenTable", line], text); return true; }, text);
}
test("(2) quotes that do not fit together stop it, with the line", () => broken(lib.M));

test("(3) what cannot be taken is named with its line", () => {
  const { M } = lib;
  const text = ["url,username,password,note,otpauth", ",ada,placeholder,,", "https://a.example.com,ada,,,", `https://a.example.com,${"x".repeat(M.LIMITS.username + 1)},placeholder,,`, `https://a.example.com,ada,${"x".repeat(M.LIMITS.password + 1)},,`,
    `https://a.example.com,ada,placeholder,${"x".repeat(M.LIMITS.note + 1)},`, "My bank,ada,placeholder,,", "https://a.example.com,ada,placeholder,,otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQ", `https://a.example.com,,,,${SECRET}`, "short"].join("\n");
  const { logins, skipped } = parse(M, text);
  assert.deepEqual(skipped.map((s) => [s.row, s.why]), [[2, "no-website"], [3, "empty"], [4, "username"], [5, "password"], [6, "note"], [7, "no-website"], [10, "no-website"]]);
  assert.deepEqual(logins.map((l) => [l.row, l.left.code, l.secret.password]), [[8, true, "placeholder"], [9, false, ""]]);
  assert.ok(!JSON.stringify(skipped).includes("placeholder"), "a password in the list of what was left out");
});

test("(4) an unknown table is asked about, and reads with the columns said by hand", () => {
  const { M } = lib, rows = M.parseCsv("Seite,Name,Kennwort\nshop.example.com,ada,placeholder\n");
  assert.equal(M.columnsOf(rows[0]).complete, false);
  const { logins } = M.loginsFrom(rows.slice(1), { url: 0, username: 1, password: 2, note: null, totp: null, kind: null, list: false, email: null }, rows[0]);
  assert.deepEqual(logins.map((l) => [l.sites, l.username, l.secret.password]), [[["https://shop.example.com"], "ada", "placeholder"]]);
});

function duplicates(m) {
  const held = [{ sites: ["https://a.example.com", "https://b.example.com"], id: "h", username: "Ada", secret: { password: "one", note: "", totp: null } }];
  const l = (sites, username, password) => ({ row: 1, sites, username, secret: { password, note: "", totp: null }, left: { sites: [], code: false, columns: [] } });
  const A = "https://a.example.com", B = "https://b.example.com", C = "https://c.example.com";
  assert.deepEqual(m.compared([l([A], "ada", "one"), l([A], "ada", "two"), l([A], "eve", "one"), l([A, C], "ada", "one"), l([B, A], "ada", "one"), l([C], "ada", "x"), l([C], "ada", "x"), l([C], "ada", "y")], held).map((x) => x.state),
    ["same", "other", "new", "lacks", "same", "other", "twice", "other"], "the fourth row brings the website of the last three to the login of the vault");
  // The password is the vault's at one website, and the other one is what is missing — not another password. One that belongs to another
  // password of the same name at one of the websites is no such thing.
  const [more, then, mixed] = m.compared([l([A, C], "ada", "one"), l([C], "ada", "one"), l([A, C], "eve", "one")], [...held, { sites: [A], id: "e1", username: "eve", secret: { password: "one", note: "", totp: null } }, { sites: [C], id: "e2", username: "eve", secret: { password: "two", note: "", totp: null } }]);
  assert.deepEqual([more.state, more.into, more.adds, more.missing, then.state, mixed.state], ["lacks", "h", ["site"], [C], "same", "other"], "the row below is there once the one above is in");
}
test("(5) against the vault: the same, another password, twice", () => duplicates(lib.M));

test("(6) websites as people type them; our own file comes back unchanged", () => {
  const { M } = lib;
  for (const [typed, site] of [
    ["Shop.Example.com", "https://shop.example.com"], [" https://shop.example.com:443/a?b#c ", "https://shop.example.com"], ["http://nas.local:8080/x", "http://nas.local:8080"], ["localhost:3000", "https://localhost:3000"],
    ["https://m\u00fcnchen.example", "https://xn--mnchen-3ya.example"], ["https://user:pw@shop.example.com", "https://shop.example.com"], ["shop", null], ["", null], ["two words.example.com", null], ["ftp://x.example.com", null], ["javascript:alert(1)", null], ["https://", null],
  ]) assert.equal(M.siteFrom(typed), site, typed);
  const own = [{ sites: ["https://a.example.com", "http://nas.local:81"], username: 'a,"b"', secret: { password: ' p"l,a;\t', note: "one\ntwo", totp: { ...TOTP, algorithm: "SHA512", digits: 8, period: 60 } } }];
  const back = parse(M, M.csvOf(own));
  assert.deepEqual(back.skipped.map((s) => s.why), ["password", "password"], "a tab is no part of a password");
  own[0].secret.password = ' p"l,a; ';
  assert.deepEqual(parse(M, M.csvOf(own)).logins.map((l) => [l.sites, l.username, l.secret]), own[0].sites.map((s) => [[s], own[0].username, own[0].secret]));
  assert.deepEqual([["https://a.b.shop.example.com:81"], ["http://shop.example.com"], ["https://example.com"], ["https://192.168.1.20:8443"], ["http://localhost:3000"], ["https://[::1]:8443"]].map(([s]) => M.siteParts(s)),
    [["a.b.shop.", "example.com", ":81"], ["http://shop.", "example.com", ""], ["", "example.com", ""], ["", "192.168.1.20", ":8443"], ["http://", "localhost", ":3000"], ["", "[::1]", ":8443"]]);
  assert.deepEqual([M.siteText("https://a.example.com"), M.siteText("http://a.example.com"), M.siteKey("http://www.a.example.com")], ["a.example.com", "http://a.example.com", "a.example.com"]);
});

/** The websites of a one-line file, and what of its address is named as left out. */
const cell = (m, column, address) => {
  const { logins, skipped } = parse(m, `${column},username,password\n"${address}",ada,placeholder\n`);
  return logins.length ? [logins[0].sites, logins[0].left.sites] : [skipped[0].why];
};
function addresses(m) {
  const A = "https://bank.example.com", B = "https://evil.example.net";
  // An address of any other column is one address, whatever stands in it.
  for (const a of ["/login?pos=1,2", "/login/a,evil.example.net/x", "/abo,1.html", `/start?return=x,${B}/cb`, `/a,${B}/x`, `#x,${B}`]) assert.deepEqual(cell(m, "url", A + a), [[A], []], a);
  // A list: taken apart where the next address begins with its scheme, not inside of the address before it, and never at a bare comma.
  assert.deepEqual(cell(m, "login_uri", `${A}/a,${B}/x`), [[A, B], []]);
  assert.deepEqual(cell(m, "login_uri", `${A}/a, ${B}/x`), [[A, B], []]);
  assert.deepEqual(cell(m, "login_uri", `${A}/start?return=x,${B}/cb`), [[A], [`${B}/cb`]], "named, not bound");
  assert.deepEqual(cell(m, "login_uri", `${A}/a,evil.example.net/x`), [[A], ["evil.example.net/x"]], "named, not bound: it was typed without its scheme");
  assert.deepEqual(cell(m, "login_uri", `${A}/login,pay.example.net:8443,localhost:3000/a,192.168.1.5`), [[A], ["pay.example.net:8443", "localhost:3000/a", "192.168.1.5"]]);
  for (const part of ["/a,b/c", "/a,1.html", "/a,1.5", "/a,"]) assert.deepEqual(cell(m, "login_uri", A + part), [[A], []], `${part}: a path with a comma is no address`);
  assert.deepEqual(cell(m, "login_uri", "bank.example.com,evil.example.net"), ["no-website"], "two names are not one website");
  assert.deepEqual(cell(m, "login_uri", `${A},androidapp://app.example.com,${A}/again`), [[A], ["androidapp://app.example.com"]]);
  const many = Array.from({ length: 12 }, (_, i) => `https://s${i}.example.com`);
  assert.deepEqual(cell(m, "login_uri", many.join(",")), [many.slice(0, 10), many.slice(10)]);
  assert.deepEqual(cell(m, "login_uri", "ftp://ada:placeholder@old.example.com/x"), ["no-website"]);
}
test("(7) one cell is one address", () => {
  addresses(lib.M);
  assert.ok(!JSON.stringify(parse(lib.M, "url,password\nftp://ada:secretword@old.example.com/?t=1,placeholder\n").skipped).includes("secretword"));
});

function headers(m) {
  for (const text of Object.values(FILES)) assert.ok(m.hasHeader(m.parseCsv(text)[0]));
  for (const first of [["https://a.example.com", "ada", "placeholder"], ["shop.example.com", "login", "password"], ["Seite", "login", "Kennwort"], ["x", "y"]]) assert.ok(!m.hasHeader(first), String(first));
  const rows = [["https://a.example.com/x", "ada@example.com", "placeholder"], ["http://b.example.com", "eve@example.com", "Secret.Word"]];
  assert.deepEqual([0, 1, 2, 3].map((i) => m.sampleOf(rows, i)), ["a.example.com", "", "", ""], "only an address of a website is shown");
  assert.equal(m.sampleOf([["https://a.example.com"], ["placeholder"]], 0), "");
  assert.deepEqual(m.loginsFrom(rows, { url: 0, username: 1, password: 2, note: null, totp: null, kind: null, list: false, email: null }, null).logins.map((l) => l.row), [1, 2]);
}
test("(8) a first line that is a login", () => headers(lib.M));

function letters(m) {
  const text = "url,password\nhttps://a.example.com,sch\u00f6n", bytes = (enc) => new Uint8Array(Buffer.from(text, enc));
  const old = bytes("latin1"); // the letters both have in the same place
  const wide = bytes("utf16le"), turned = new Uint8Array(wide).map((_, i) => wide[i ^ 1]);
  assert.deepEqual(m.fileText(bytes("utf8")), { text, sure: true });
  assert.deepEqual(m.fileText(new Uint8Array([0xff, 0xfe, ...wide])), { text, sure: true });
  assert.deepEqual(m.fileText(new Uint8Array([0xfe, 0xff, ...turned])), { text, sure: true });
  assert.deepEqual(m.fileText(old), { text, sure: false }, "a person has to look");
  assert.deepEqual(m.fileText(Uint8Array.of(0x61, 0x80, 0x93, 0x9f)), { text: "a\u20ac\u201c\u0178", sure: false }, "the letters only Windows has");
  assert.equal(m.fileText(wide), null, "without its mark it is no text");
  assert.equal(m.fileText(new Uint8Array([0xff, 0xfe, 0x00, 0xd8, 0x61, 0x00])), null, "half a letter");
  const rows = [["https://m\u00fcnchen.example", "j\u00f6rg", "gehe\u00efm", "zwei W\u00f6rter"]];
  assert.deepEqual(m.doubtful(rows, { url: 0, username: 1, password: 2, note: 3, totp: null }), ["j\u00f6rg", "W\u00f6rter", "https://m\u00fcnchen.example"], "never the password");
}
test("(9) letters are read right or a person looks", () => letters(lib.M));

function lacking(m) {
  const A = "https://a.example.com", OTHER = { ...TOTP, secret: "MFRGGZDFMZTWQ2LK" };
  const held = [{ id: "bare", sites: [A], username: "ada", secret: { password: "one", note: "", totp: null } }, { id: "full", sites: [A], username: "eve", secret: { password: "one", note: "hers", totp: TOTP } }];
  const l = (username, note, totp) => ({ row: 1, sites: [A], username, secret: { password: "one", note, totp }, left: { sites: [], code: false, columns: [] } });
  const rows = [l("ada", "", null), l("ada", "mine", TOTP), l("ada", "mine", null), l("eve", "hers", TOTP), l("eve", "", null), l("eve", "mine", TOTP), l("eve", "mine", OTHER), l("ada", "third", null), l("ada", "", OTHER)];
  // Two rows for the login "bare": the first brings note and code, and what the later ones have is another one then — not lacking any more.
  assert.deepEqual(m.compared(rows, held).map((x) => [x.state, x.into, x.adds.join(), x.differs.join()]), [
    ["same", null, "", ""], ["lacks", "bare", "code,note", ""], ["twice", null, "", ""], ["same", null, "", ""], ["twice", null, "", ""], ["differs", null, "", "note"], ["differs", null, "", "code,note"], ["differs", null, "", "note"], ["differs", null, "", "code"],
  ]);
  assert.deepEqual(held[0].secret, { password: "one", note: "", totp: null }, "the values of the vault were changed by looking at them");
}
test("(10) there, but without its code or note", () => lacking(lib.M));

/** What of a one-line file gets into the vault, and what is named as left out. */
const cells = (m, header, line) => { const { logins: [l] } = parse(m, `${header}\n${line}\n`); return [l.username, l.secret.note, l.secret.totp?.secret ?? "", l.left.columns]; };
function everyCell(m) {
  const A = "https://a.example.com";
  // Columns other products write, taken over.
  assert.deepEqual(cells(m, "url,username,password,totp,extra,name,grouping,fav", `${A},ada,one,,recovery 1111,Shop,Work,1`), ["ada", "recovery 1111", "", []]);
  assert.deepEqual(cells(m, "username,username2,username3,title,password,note,url,category,otpSecret", `ada,,,Shop,one,,${A},,${SECRET}`), ["ada", "", SECRET, []]);
  assert.deepEqual(cells(m, "username,username2,username3,title,password,note,url,category,otpUrl", `ada,second,,Shop,one,,${A},,${LINK}`), ["ada", "", SECRET, ["username2"]]);
  assert.deepEqual(cells(m, "type,name,url,email,username,password,note,totp,createTime,modifyTime,vault", `login,Shop,${A},ada@example.com,,one,,,1,2,Mine`), ["ada@example.com", "", "", []], "the name stands in the other column");
  assert.deepEqual(cells(m, "url,email,username,password", `${A},ada@example.com,ada,one`), ["ada", "", "", ["email"]]);
  assert.deepEqual(cells(m, "url,email,username,password", `${A},ada,ada,one`), ["ada", "", "", []]);
  assert.deepEqual(cells(m, "url,email,password", `${A},ada@example.com,one`), ["ada@example.com", "", "", []]);
  // Nobody knows these: named, whatever they are called. An empty cell is nothing.
  assert.deepEqual(cells(m, "login_uri,login_username,login_password,fields,PIN,Hint", `${A},ada,one,Door: 1,2222,`), ["ada", "", "", ["fields", "PIN"]]);
  assert.deepEqual(cells(m, "url,username,password,note,comments", `${A},ada,one,first,second`), ["ada", "first", "", ["comments"]], "a second column of the same kind");
  assert.deepEqual(cells(m, "url,username,password", `${A},ada,one,behind the last column`), ["ada", "", "", [4]]);
  const by = { url: 0, username: 1, password: 2, note: null, totp: null, kind: null, list: false, email: null };
  assert.deepEqual(m.loginsFrom([[A, "ada", "one", "2222"]], by, null).logins[0].left.columns, [4], "a file that names no columns");
  assert.ok(!JSON.stringify(parse(m, `url,password,PIN\n${A},one,2222\n`).logins[0].left).includes("2222"), "named is the column, not its value");
}
test("(11) every cell of a row is in the vault or named", () => everyCell(lib.M));

/** What this reader makes of the inputs that stand in the file. */
const cases = (m) => assert.deepEqual(JSON.parse(JSON.stringify(csvCases(m, HELD))), HELD, "write it anew with `node web/test/fixtures/vault-csv-cases.mjs`, if the change is meant");
test("(12) the cases every client shares: as the file says, and the file is the one the inputs give", () => {
  cases(lib.M);
  assert.deepEqual(JSON.parse(JSON.stringify(csvCases(lib.M))), HELD, "an input was added: write the file anew");
});

test("sabotages: each wrong reader is noticed", async () => {
  for (const [change, work] of [
    [["if (c !== '\"') cell += c;", "if (c === \"\\n\") { quoted = false; endRow(); } else if (c !== '\"') cell += c;"], files],
    [["  if (quoted) throw new BrokenTable(opened);\n", ""], broken], [["    else if (closed) throw new BrokenTable(opened);\n", ""], broken], [["opened = line; }", "}"], broken],
    [['if (!p.startsWith("?")) left.push(', "if (false) left.push("], addresses], [["(x) => HOST.test(x) &&", "(x) =>"], addresses],
    [["/^(android|ios|androidapp|iosapp):/i.test(text)", "false"], files],
    [["`${site}\\n${username.toLowerCase()}`", "`${site}\\n${username}`"], duplicates],
    [["return row(\"twice\")", "void 0"], duplicates],
    [["sitesOf(url, columns.list)", "sitesOf(url, true)"], addresses],
    [["if (pieces.length && /[?#]/.test(pieces.at(-1)!))", "if (false)"], addresses],
    [["list ? cell.split(/[,\\n]\\s*(?=[a-z][a-z0-9+.-]*:\\/\\/)/i) : [cell]", "cell.split(/[,\\n]\\s*/)"], addresses],
    [[".size > 1 &&", ".size > 0 &&"], headers],
    [["&& !first.some((c) => siteFrom(c) !== null)", ""], headers],
    [["/^https?:\\/\\//i.test(c) && siteFrom(c) !== null) ?", "true) ?"], headers],
    [["{ fatal: true }", "{ fatal: false }"], letters],
    [["    if (adds.length) {", "    if (false) {"], lacking],
    [['if (adds.includes("note")) into.secret.note = note;', ""], lacking], [['if (adds.includes("code")) into.secret.totp = totp;', ""], lacking], [["know({ ...h, secret: { ...h.secret } }, h.sites)", "know(h, h.sites)"], lacking],
    [["know(into, missing);", ""], duplicates], [["if (!there.length || here.some((hs, i) => hs.length && !alike[i].length))", "if (!alike.every((hs) => hs.length))"], duplicates], [["|| here.some((hs, i) => hs.length && !alike[i].length)", ""], duplicates],
    [["columns: untold", "columns: []"], everyCell], [["(!cell.trim() || taken.has(at)", '(!cell.trim() || plainName(header?.[at] ?? "") !== "fields" || taken.has(at)'], everyCell],
    [['|| of("email").trim()', ""], everyCell], [['"comments", "extra"]', '"comments"]'], everyCell], [['"otpsecret", ', ""], everyCell], [["(at === columns.email && cell.trim() === username) ", "at === columns.email "], everyCell],
  ]) {
    const { M, drop } = await vaultLib({ replace: { "lib/vault/csv.ts": [change] } });
    try {
      assert.throws(() => work(M), { code: "ERR_ASSERTION" }, `unnoticed: ${change[0]}`);
      if (!change[1].startsWith("true) ?")) assert.throws(() => cases(M), { code: "ERR_ASSERTION" }, `unnoticed by the shared cases: ${change[0]}`);
    } finally { drop(); }
  }
});
