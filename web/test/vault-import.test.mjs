// Logins from a file, as a person takes them over: the real sheet (components/vault/ImportSheet.tsx) against the real gateway. How a file is
// read stands in vault-csv.test.mjs; here it is what the person sees, chooses and is told.
//   (1) every website of a row is shown in full; what is left out of it stands in its line, and again in the end, before the advice to delete the
//       file. A login that is there without its code gets it, in place, and keeps its password and its places
//   (2) a file without names of columns: no value of it is a name in a menu, the first login is not lost
//   (3) letters of an old encoding are shown before anything is read, never one of a password alone
//   (4) stopped on the way (full, no line, an ended session): no advice to delete the file, and going on takes what is left, nothing twice
//   (5) two rows for one login: the second note is no longer lacking but another one, and named in the end; so is one that another device wrote after
//       the file was compared. A column nobody knows is named in its line before and after. A login whose password is there at one website gets
//       the other website, and is not called one with another password
//   (6) compared is with the vault as it is now, not as it was when the page was opened; a list that cannot be read stops it
//   (7) a standing permission from another device that ends with a completed login is told, by name; what was taken away there does not come back
//   (9) a file with quotation marks that do not fit together is refused with the line
//   (8) at an address without a passkey the import leads to one, in a sheet over it that lives through the opening
//  (10) before the import it says where agents have to sign in again, for everything chosen together, by name or, above ten websites, by their number
// The works stand in fixtures/vault-import-works.mjs. Sabotages (in memory, each red): fixtures/vault-import-sabotages.mjs, run by two files beside this one.
//
// Run:  node --test web/test/vault-import.test.mjs
import { test } from "node:test";
import { everyPart } from "./fixtures/vault-import-sabotages.mjs";
import { whole, headless, letters, stopped, twoNotes, website, outdated, changed, full, taken, broken, enrols, permission, costs } from "./fixtures/vault-import-works.mjs";

test("(1) whole names, everything left out is named, a missing code is added", () => whole());
test("(2) a file without names of columns", () => headless());
test("(3) letters a person has to look at", () => letters());
test("(4) an import that stops goes on where it stopped", () => stopped());
test("(5) a second note, a note that came meanwhile, a column nobody knows: named, never dropped", () => twoNotes());
test("(5) a website that is missing is added to the login", () => website());
test("(6) compared with the vault as it is now", () => outdated());
test("(5) no room for the website, another code there by now: named, not lost without a word", () => full());
test("(7) a permission or places taken away meanwhile do not come back with a file", () => taken());
test("(9) quotation marks that do not fit together stop the import with the line", () => broken());
test("(5) a password that was changed since the file was compared: named, nothing added", () => changed());
test("(8) a closed vault without a passkey here: one is made over the import", () => enrols());
test("(7) a standing permission that ended is told", () => permission());
test("(10) what the chosen place costs its agents, for everything chosen", () => costs());

everyPart(test);
