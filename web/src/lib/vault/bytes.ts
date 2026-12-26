// Bytes and their one spelling as text. No imports.
export type Bytes = Uint8Array<ArrayBuffer>;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export const utf8 = (text: string): Bytes => new TextEncoder().encode(text) as Bytes;
export const textOf = (bytes: Uint8Array): string => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

/** base64url without padding. */
export function toBase64url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const letters = ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63] + ALPHABET[(n >> 6) & 63] + ALPHABET[n & 63];
    out += letters.slice(0, Math.min(4, bytes.length - i + 1));
  }
  return out;
}

/** The bytes of a base64url text in its one spelling, `null` for anything else (padding, foreign letters, stray bits, another length). */
export function fromBase64url(text: unknown, length: number | null = null): Bytes | null {
  if (typeof text !== "string" || !text || text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let bits = 0, value = 0, at = 0;
  for (const letter of text) {
    const n = ALPHABET.indexOf(letter);
    if (n < 0) return null;
    value = ((value << 6) | n) & 0xffff;
    bits += 6;
    if (bits >= 8) { bits -= 8; out[at++] = (value >> bits) & 255; }
  }
  if ((value & ((1 << bits) - 1)) !== 0) return null;
  return length === null || out.length === length ? out : null;
}

export function joined(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.reduce((d, x, i) => d | (x ^ b[i]), 0) === 0;

/** Overwrites key bytes that are not needed any more. Text cannot be overwritten in JavaScript; there only the reference goes. */
export function wipe(...all: (Uint8Array | null | undefined)[]): void { for (const b of all) b?.fill(0); }

/** From the browser's generator, which exists over plain http too (`randomUUID` does not). */
export const randomBytes = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));
/** A new id of an entry or a wrap: a UUID (version 4) in lower case. */
export function newId(): string {
  const b = randomBytes(16);
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
/** Evenly from 0 to n − 1: a draw above the last whole multiple of n is thrown away. */
export function randomBelow(n: number): number {
  const whole = Math.floor(2 ** 32 / n) * n;
  for (;;) {
    const draw = crypto.getRandomValues(new Uint32Array(1))[0];
    if (draw < whole) return draw % n;
  }
}
