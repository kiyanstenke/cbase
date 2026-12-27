// Part 1 of the sabotages of browser-field.test.mjs (fixtures/browser-field-sabotages.mjs): each breaks one thing in memory and has to be noticed.
import { test } from "node:test";
import { list } from "./fixtures/browser-field-sabotages.mjs";

list.part(test, 1);
