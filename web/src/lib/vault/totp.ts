// One-time codes (RFC 6238) and what a person pastes to set one up: the bare secret, or the `otpauth://` link behind a QR code.
import { TOTP_ALGORITHMS, TOTP_SECRET_FORM, type TotpAlgorithm } from "./contract.js";
import type { Bytes } from "./bytes.js";
import type { Way } from "./ways.js";

export type Totp = { secret: string; algorithm: TotpAlgorithm; digits: number; period: number };
const form = new RegExp(TOTP_SECRET_FORM);
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** A pasted secret in the form that is stored: upper case, without spaces, dashes and `=`. `null` when it is none. */
export function totpSecret(pasted: string): string | null {
  const secret = pasted.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  return form.test(secret) ? secret : null;
}
export function base32Bytes(secret: string): Bytes | null {
  if (!form.test(secret)) return null;
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const letter of secret) {
    value = ((value << 5) | BASE32.indexOf(letter)) & 0xfff;
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >> bits) & 255); }
  }
  return out.length ? Uint8Array.from(out) : null;
}
export const validTotp = (t: Totp): boolean => base32Bytes(t.secret) !== null && TOTP_ALGORITHMS.includes(t.algorithm)
  && Number.isInteger(t.digits) && t.digits >= 6 && t.digits <= 8 && Number.isInteger(t.period) && t.period >= 10 && t.period <= 300;

/** A secret or an `otpauth://totp/…` link; `null` for anything else, a counter-based code (`hotp`) included. */
export function totpFrom(pasted: string): Totp | null {
  const text = pasted.trim();
  let t: Totp | null = null;
  if (/^otpauth:/i.test(text)) {
    let link: URL;
    try { link = new URL(text); } catch { return null; }
    if (!/^otpauth:\/\/totp([/?]|$)/i.test(text)) return null;
    const of = (name: string, preset: string) => link.searchParams.get(name)?.trim() || preset;
    const secret = totpSecret(of("secret", ""));
    if (secret) t = { secret, algorithm: of("algorithm", "SHA1").toUpperCase().replace("-", "") as TotpAlgorithm, digits: Number(of("digits", "6")), period: Number(of("period", "30")) };
  } else {
    const secret = totpSecret(text);
    if (secret) t = { secret, algorithm: "SHA1", digits: 6, period: 30 };
  }
  return t && validTotp(t) ? t : null;
}
/** The link for an export. */
export const totpLink = (t: Totp, name: string): string =>
  `otpauth://totp/${encodeURIComponent(name)}?secret=${t.secret}&algorithm=${t.algorithm}&digits=${t.digits}&period=${t.period}`;

/** The code at `now` (milliseconds). */
export async function totpCode(t: Totp, way: Way, now: number = Date.now()): Promise<string> {
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(Math.floor(now / 1000 / t.period)));
  const key = base32Bytes(t.secret) as Bytes;
  const mac = await way.hmac(t.algorithm, key, counter);
  key.fill(0);
  const at = mac[mac.length - 1] & 15;
  return String((new DataView(mac.buffer).getUint32(at) & 0x7fffffff) % 10 ** t.digits).padStart(t.digits, "0");
}
/** Seconds until the next code. */
export const totpLeft = (t: Totp, now: number = Date.now()): number => t.period - (Math.floor(now / 1000) % t.period);
