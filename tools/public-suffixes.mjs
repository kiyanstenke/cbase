#!/usr/bin/env node
// Writes server/backend/electron/server/vault/public-suffixes.txt: the endings under which strangers register names (`co.uk`, `github.io`),
// from the Public Suffix List (publicsuffix.org, MPL 2.0), its private section included. vault/site.js reads it to say which hosts are one
// website. It works offline: the list lies in the repository and is never fetched while cbase runs.
//
//   node tools/public-suffixes.mjs                          from the package tldts in web/node_modules (pinned by web/package-lock.json)
//   node tools/public-suffixes.mjs public_suffix_list.dat   from a list you have downloaded
//
// One rule per line, as in the list (`*.` any label, `!` an exception), ASCII (punycode), sorted by code unit, none twice.
import fs from "node:fs";
import { createRequire } from "node:module";
import { domainToASCII, fileURLToPath } from "node:url";

const TARGET = fileURLToPath(new URL("../server/backend/electron/server/vault/public-suffixes.txt", import.meta.url));

function fromList(file) {
  return fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim().split(/\s/)[0]).filter((l) => l && !l.startsWith("//"));
}
// The package ships the list as one flat tree: `edgeStart[node]` … `edgeStart[node + 1]` are the labels below a node.
function fromPackage() {
  const { nodeFlags, edgeStart, edgeLength, edgeChild, labelText, rulesRoot, exceptionsRoot } = createRequire(new URL("../web/package.json", import.meta.url))("./node_modules/tldts/dist/cjs/src/data/trie.js");
  const label = [];
  for (let edge = 0, at = 0; edge < edgeLength.length; at += edgeLength[edge++]) label.push(labelText.slice(at, at + edgeLength[edge]));
  const rules = [];
  const walk = (node, name, mark) => {
    if (nodeFlags[node]) rules.push(mark + name);
    for (let edge = edgeStart[node]; edge < edgeStart[node + 1]; edge++) walk(edgeChild[edge], name ? `${label[edge]}.${name}` : label[edge], mark);
  };
  walk(rulesRoot, "", "");
  walk(exceptionsRoot, "", "!");
  return rules;
}

const ascii = (rule) => {
  const [, mark, name] = /^(!|\*\.)?(.+)$/.exec(rule);
  const host = domainToASCII(name.replaceAll("*", "x--any")).replaceAll("x--any", "*");
  if (!host) throw new Error(`not a name: ${rule}`);
  return `${mark || ""}${host}`;
};
const rules = [...new Set((process.argv[2] ? fromList(process.argv[2]) : fromPackage()).map(ascii))].sort();
if (rules.length < 5000 || !rules.includes("co.uk") || !rules.includes("github.io")) throw new Error("this is not the whole list");
fs.writeFileSync(TARGET, `${rules.join("\n")}\n`);
console.log(`${rules.length} rules`);
