// A new password for a website: random, to be kept in the vault and not in anybody's head. The five words of password-rule.ts are for the vault itself. The same rule stands in the
// desktop app (client/vault/suggest.js) and in the iOS app (Models/PasswordSuggestion.swift); web/test/browser-field.test.mjs binds the three.
import { randomBelow } from "./bytes.js";

const LENGTH = 20, LEAST = 12, LONGEST = 128;
const KINDS = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789"]; // without l, I, O, 0 and 1: some people have to read it off
const SIGNS = KINDS.join("");

/** How many characters a field takes; null: it says nothing. */
export type Limits = { min: number; max: number } | null;
/** Whether one can be made for it. Below LEAST nothing is suggested. */
export const suggests = (l: Limits): boolean => l === null || (l.max >= LEAST && l.min <= LONGEST && l.min <= l.max);

/** 20 characters as far as the field allows, in groups with hyphens between them: with a small letter, a capital, a digit and a hyphen in each. */
export function suggestPassword(l: Limits): string | null {
  if (!suggests(l)) return null;
  const length = Math.min(l?.max ?? Infinity, Math.max(l?.min ?? 0, LENGTH));
  for (;;) {
    const s = Array.from({ length }, (_, i) => (i % 7 === 6 && i < length - 1 ? "-" : SIGNS[randomBelow(SIGNS.length)])).join("");
    if (KINDS.every((k) => [...s].some((c) => k.includes(c)))) return s;
  }
}
