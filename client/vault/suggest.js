// A new password for a website: random, to be kept in the vault and not in anybody's head. The five words of password.js are for the vault itself.
import crypto from "node:crypto";

const LENGTH = 20, LEAST = 12, LONGEST = 128;
const KINDS = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789"]; // without l, I, O, 0 and 1: some people have to read it off
const SIGNS = KINDS.join("");

/** Whether one can be made for a field that takes `min` to `max` characters (null: it says nothing). Below LEAST nothing is suggested. */
export const suggests = ({ min = null, max = null }) => (max === null || max >= LEAST) && (min === null || min <= LONGEST) && (min === null || max === null || min <= max);

/** 20 characters as far as the field allows, in groups with hyphens between them: with a small letter, a capital, a digit and a hyphen in each. */
export function suggestPassword({ min = null, max = null } = {}) {
  if (!suggests({ min, max })) return null;
  const length = Math.min(max ?? Infinity, Math.max(min ?? 0, LENGTH));
  for (;;) {
    const s = Array.from({ length }, (_, i) => (i % 7 === 6 && i < length - 1 ? "-" : SIGNS[crypto.randomInt(SIGNS.length)])).join("");
    if (KINDS.every((k) => [...s].some((c) => k.includes(c)))) return s;
  }
}
