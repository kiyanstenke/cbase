// Part 11 of the table of sign-in pages: what it asks, and the sabotages, stand in signin-table.mjs.
// Run:  node --test --test-reporter=tap server/backend/test/vault-signin-table-11.test.js
import { table } from "./signin-table.mjs";

await table(11);
