// The file of another password manager, read alike by every client: what goes in here, and `server/gateway/vault-csv-cases.json` what comes out of it. That file is
// what the desktop app's reader is held to; web/test/vault-csv.test.mjs holds web/src/lib/vault/csv.ts to it, whose rules are tested by hand there. Every value is made up.
// Write it anew after a rule has changed:  node web/test/fixtures/vault-csv-cases.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REPO, vaultLib } from "./vault-lib.mjs";

// Some releases of Node 22 (22.17 is one) read "windows-1252" as Latin-1: a control character instead of "\u20ac". The browsers and the desktop app's Electron
// read it right, so what the clients make of such a file is tested with their letters, whatever Node runs the test.
const Decoder = globalThis.TextDecoder, WINDOWS = "\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178";
if (new Decoder("windows-1252").decode(Uint8Array.of(0x80)) !== "\u20ac") {
  globalThis.TextDecoder = class extends Decoder {
    decode(...args) { const text = super.decode(...args); return this.encoding === "windows-1252" ? text.replace(/[\x80-\x9f]/g, (c) => WINDOWS[c.charCodeAt(0) - 0x80]) : text; }
  };
}

export const CASES_FILE = path.join(REPO, "server/gateway/vault-csv-cases.json");
export const SECRET = "GEZDGNBVGY3TQOJQ", LINK = `otpauth://totp/Shop:ada?secret=${SECRET}&issuer=Shop`;
/** What the products write, by their documents or their sources. */
export const FILES = {
  Chrome: `name,url,username,password,note\r\nshop.example.com,https://shop.example.com/login?x=1,ada,"placeholder,1","my ""note""\nsecond line"\r\napp,android://abc==@x.app.example.com/,ada,placeholder,\r\n`,
  Firefox: `"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\r\n"https://shop.example.com","ada","placeholder,1",,"https://shop.example.com","{g}","1","1","1"\r\n`,
  Safari: `Title,URL,Username,Password,Notes,OTPAuth\nShop (ada),https://shop.example.com/,ada,"placeholder,1","my ""note""\nsecond line",${LINK}\n`,
  "1Password": `Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nShop,https://shop.example.com,ada,"placeholder,1",${LINK},false,false,,"my ""note""\nsecond line"\n`,
  Bitwarden: `folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,Shop,"my ""note""\nsecond line",,0,"https://shop.example.com/a,https://pay.example.com",ada,"placeholder,1",${SECRET.toLowerCase()}\n,,note,Wifi,hello,,0,,,,\n`,
};

const A = "https://bank.example.com", B = "https://evil.example.net", GOOD = "https://c.example.com,ida,placeholder-c,\n", HEAD = "url,username,password,note\n";
const cell = (column, address) => `${column},username,password\n"${address}",ada,placeholder\n`;
const line = (header, values) => `${header}\n${values}\n`;
const many = Array.from({ length: 12 }, (_, i) => `https://s${i}.example.com`).join(",");
const TEXTS = {
  ...FILES,
  "separated by semicolons, with a byte order mark": '\uFEFFurl;username;password\r\nhttps://a.example.com;"a;b";" two  words "\r\n',
  "separated by tabs, the end of a line of old Macs": "url\tusername\tpassword\rhttps://a.example.com\tada\tx,;y",
  "the separator is counted outside of quotes": '"url","password","a;b;c;d;e"\nhttps://a.example.com,placeholder,\n',
  "a quote in the middle is a letter": 'url,username,password\nhttps://a.example.com,ada,p"q\n',
  "empty lines, and an empty file name": 'url,username,password\n\nhttps://a.example.com,"",placeholder\n\n\n',
  "nothing at all": "",
  "never closed": `${HEAD}${A},ada,placeholder-a,"never closed\n${GOOD}${GOOD}`,
  "a quote that is not doubled": `${HEAD}${GOOD}${A},ada,"pla"ce",\n${GOOD}`,
  "a space behind the closing quote": `${HEAD}${A},ada,"x" ,\n`,
  "the line in which the cell begins": `${HEAD}https://b.example.com,eve,placeholder-b,"two\nlines"\n${A},ada,placeholder-a,"three\nlines" more\n`,
  "lines of a file of Windows": `${HEAD.trim()}\r\n${A},ada,placeholder-a,"two\r\nlines"\r\n"x`,
  "what cannot be taken": ["url,username,password,note,otpauth", ",ada,placeholder,,", `${A},ada,,,`, `${A},${"x".repeat(321)},placeholder,,`, `${A},ada,${"x".repeat(1025)},,`, `${A},ada,placeholder,${"x".repeat(10_001)},`, "My bank,ada,placeholder,,", `${A},ada,placeholder,,otpauth://hotp/x?secret=${SECRET}`, `${A},,,,${SECRET}`, `${A},ada,"a\tb",,`, "short"].join("\n"),
  "a name and a password in an address": "url,password\nftp://ada:secretword@old.example.com/?t=1,placeholder\nhttps://ada:secretword@old.example.com/?t=1,placeholder\n",
  "nobody knows the names": "Sitio,Nombre,Clave\nshop.example.com,ada,placeholder\n",
  "the first line is a login": "shop.example.com,login,password\n",
  "one known word is no header": "Sitio,login,Clave\n",
  "the password column is missing": "url,username\nhttps://a.example.com,ada\n",
  ...Object.fromEntries(["/login?pos=1,2", "/login/a,evil.example.net/x", `/start?return=x,${B}/cb`, `/a,${B}/x`, `#x,${B}`].map((a) => [`one address, ${a}`, cell("url", A + a)])),
  ...Object.fromEntries([`${A}/a,${B}/x`, `${A}/a, ${B}/x`, `${A}/start?return=x,${B}/cb`, `${A}/a,evil.example.net/x`, `${A}/login,pay.example.net:8443,localhost:3000/a,192.168.1.5`, `${A}/a,b/c`, `${A}/a,1.html`, `${A}/a,1.5`, `${A}/a,`, "bank.example.com,evil.example.net", `${A},androidapp://app.example.com,${A}/again`, many, "ftp://ada:placeholder@old.example.com/x"]
    .map((a) => [`a list, ${a.slice(0, 80)}`, cell("login_uri", a)])),
  "columns of LastPass": line("url,username,password,totp,extra,name,grouping,fav", `${A},ada,one,,recovery 1111,Shop,Work,1`),
  "columns of Dashlane": line("username,username2,username3,title,password,note,url,category,otpSecret", `ada,second,,Shop,one,,${A},,${SECRET}`),
  "columns of Proton Pass": line("type,name,url,email,username,password,note,totp,createTime,modifyTime,vault", `login,Shop,${A},ada@example.com,,one,,,1,2,Mine`),
  "a user name and another address": line("url,email,username,password", `${A},ada@example.com,ada,one`),
  "the same in both columns": line("url,email,username,password", `${A},ada,ada,one`),
  "columns nobody knows": line("login_uri,login_username,login_password,fields,PIN,Hint", `${A},ada,one,Door: 1,2222,`),
  "a second column of the same kind": line("url,username,password,note,comments", `${A},ada,one,first,second`),
  "behind the last column": line("url,username,password", `${A},ada,one,behind the last column`),
};
const BY_HAND = [{ name: "the columns said by hand, with names in the first line", header: true, text: TEXTS["nobody knows the names"] }, { name: "the columns said by hand, no names", header: false, text: `${A}/x,ada,Secret.Word,2222\n` }]
  .map((c) => ({ ...c, columns: { url: 0, username: 1, password: 2, note: null, totp: null, kind: null, list: false, email: null } }));
const SITES = ["Shop.Example.com", " https://shop.example.com:443/a?b#c ", "http://nas.local:8080/x", "localhost:3000", "https://caf\u00e9.example", "https://user:pw@shop.example.com", "shop", "", "two words.example.com", "ftp://x.example.com", "javascript:alert(1)", "https://"];

const TOTP = { secret: SECRET, algorithm: "SHA1", digits: 6, period: 30 }, OTHER = { ...TOTP, secret: "MFRGGZDFMZTWQ2LK" }, X = "https://a.example.com", Y = "https://b.example.com", Z = "https://c.example.com";
const held = (id, sites, username, password, note = "", totp = null) => ({ id, sites, username, secret: { password, note, totp } });
const login = (sites, username, password, note = "", totp = null) => ({ row: 1, sites, username, secret: { password, note, totp }, left: { sites: [], code: false, columns: [] } });
const COMPARED = [
  { name: "websites and passwords", held: [held("h", [X, Y], "Ada", "one")], logins: [login([X], "ada", "one"), login([X], "ada", "two"), login([X], "eve", "one"), login([X, Z], "ada", "one"), login([Y, X], "ada", "one"), login([Z], "ada", "x"), login([Z], "ada", "x"), login([Z], "ada", "y")] },
  { name: "one of its websites is missing", held: [held("h", [X, Y], "Ada", "one"), held("e1", [X], "eve", "one"), held("e2", [Z], "eve", "two")], logins: [login([X, Z], "ada", "one"), login([Z], "ada", "one"), login([X, Z], "eve", "one")] },
  { name: "code and note", held: [held("bare", [X], "ada", "one"), held("full", [X], "eve", "one", "hers", TOTP)], logins: [["ada", "", null], ["ada", "mine", TOTP], ["ada", "mine", null], ["eve", "hers", TOTP], ["eve", "", null], ["eve", "mine", TOTP], ["eve", "mine", OTHER], ["ada", "third", null], ["ada", "", OTHER]].map(([name, note, totp]) => login([X], name, "one", note, totp)) },
];

const bytesOf = (text, encoding) => Buffer.from(text, encoding);
const accented = "url,password\nhttps://a.example.com,cr\u00e8me", wide = bytesOf(accented, "utf16le"), turned = Buffer.from(wide).swap16();
const LETTERS = [["UTF-8", bytesOf(accented, "utf8")], ["UTF-16 with its mark", Buffer.concat([Buffer.from([0xff, 0xfe]), wide])], ["UTF-16, the other way round", Buffer.concat([Buffer.from([0xfe, 0xff]), turned])], ["the old letters of Windows", bytesOf(accented, "latin1")],
  ["UTF-16 without its mark", wide], ["half a letter", Buffer.from([0xff, 0xfe, 0x00, 0xd8, 0x61, 0x00])], ["the sign of the euro, one byte", Buffer.from([0x61, 0x80])]];

/** What a reader with the exports of csv.ts makes of the inputs of `cases` — or of the ones above. */
export function csvCases(m, { files, byHand, sites, compared, letters } = {}) {
  const whole = (text) => {
    let rows;
    try { rows = m.parseCsv(text); } catch (e) { if (e.name !== "BrokenTable") throw e; return { broken: e.line }; }
    if (!rows.length || !m.hasHeader(rows[0])) return { rows: rows.length, header: false };
    const { columns, complete } = m.columnsOf(rows[0]);
    return { rows: rows.length, header: true, complete, columns, ...(complete ? m.loginsFrom(rows.slice(1), columns, rows[0]) : {}) };
  };
  return {
    hint: "Files of other password managers, and what is read out of them. Written by web/test/fixtures/vault-csv-cases.mjs from web/src/lib/vault/csv.ts, whose exports the names here are; the reader of the desktop app reproduces it.",
    letters: (letters ?? LETTERS.map(([name, b]) => ({ name, base64: b.toString("base64") }))).map(({ name, base64 }) => ({ name, base64, result: m.fileText(new Uint8Array(Buffer.from(base64, "base64"))) })),
    files: (files ?? Object.entries(TEXTS).map(([name, text]) => ({ name, text }))).map(({ name, text }) => ({ name, text, result: whole(text) })),
    byHand: (byHand ?? BY_HAND).map(({ name, text, columns, header }) => { const rows = m.parseCsv(text); return { name, text, columns, header, result: m.loginsFrom(header ? rows.slice(1) : rows, columns, header ? rows[0] : null) }; }),
    sites: (sites ?? SITES.map((typed) => ({ typed }))).map(({ typed }) => ({ typed, site: m.siteFrom(typed) })),
    compared: (compared ?? COMPARED).map((c) => {
      const { name, held: there, logins } = structuredClone(c); // after the reader has had them: a login of the vault does not change by being looked at
      const result = m.compared(logins, there).map(({ state, into, adds, missing, differs }) => ({ state, into, adds, missing, differs }));
      return { name, held: there, logins, result };
    }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { M, drop } = await vaultLib(); // the file: a case a line
  try { fs.writeFileSync(CASES_FILE, `{\n${Object.entries(csvCases(M)).map(([k, v]) => ` ${JSON.stringify(k)}: ${Array.isArray(v) ? `[\n  ${v.map((c) => JSON.stringify(c)).join(",\n  ")}\n ]` : JSON.stringify(v)}`).join(",\n")}\n}\n`); } finally { drop(); }
}
