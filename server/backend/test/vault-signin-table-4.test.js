// Part 4 of the table of sign-in pages: what it asks, and the sabotages, stand in signin-table.mjs.
// Run:  node --test --test-reporter=tap server/backend/test/vault-signin-table-4.test.js
import { table } from "./signin-table.mjs";

await table(4);
