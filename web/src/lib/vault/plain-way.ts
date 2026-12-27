// The same computations in plain JavaScript, for a page without WebCrypto (ways.ts). Written for being right and small, not for hiding how
// long it takes: the keys here live for one call, on the person's own device. The long derivation gives the page a turn every
// ROUNDS_AT_ONCE rounds, so it does not freeze. Guard: web/test/vault-crypto.test.mjs, every vector.
import { joined, randomBytes, utf8, wipe, type Bytes } from "./bytes.js";
import type { TotpAlgorithm } from "./contract.js";
import type { Way } from "./ways.js";

// ── SHA-256 and SHA-1 ──
const primes = (() => { const out: number[] = []; for (let n = 2; out.length < 80; n++) if (out.every((p) => n % p)) out.push(n); return out; })();
/** The first `bits` bits behind the point of the root of n, exactly. */
function rootBits(n: number, degree: 2 | 3, bits: number): bigint {
  const target = BigInt(n) << BigInt(bits * degree);
  let low = 0n, high = 1n << BigInt(bits + 6);
  while (high - low > 1n) { const mid = (low + high) >> 1n; if (mid ** BigInt(degree) <= target) low = mid; else high = mid; }
  return low & ((1n << BigInt(bits)) - 1n);
}
const K256 = Int32Array.from(primes.slice(0, 64), (p) => Number(BigInt.asIntN(32, rootBits(p, 3, 32))));
const H256 = Int32Array.from(primes.slice(0, 8), (p) => Number(BigInt.asIntN(32, rootBits(p, 2, 32))));
const W = new Int32Array(64);

/** One block of SHA-256: `state` moves on by the 16 words of `block`. */
function round256(state: Int32Array, block: Int32Array): void {
  for (let i = 0; i < 16; i++) W[i] = block[i];
  for (let i = 16; i < 64; i++) {
    const x = W[i - 15], y = W[i - 2];
    W[i] = (W[i - 16] + W[i - 7] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
  for (let i = 0; i < 64; i++) {
    const t = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) | 0;
    const u = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
  }
  state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0; state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0; state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
}

/** The message with 0x80, zeros and its length in bits, a multiple of the block. */
function filled(data: Uint8Array, block: 64 | 128): DataView {
  const counter = block / 8;
  const out = new Uint8Array(Math.ceil((data.length + 1 + counter) / block) * block);
  out.set(data);
  out[data.length] = 0x80;
  const view = new DataView(out.buffer);
  view.setBigUint64(out.length - 8, BigInt(data.length) * 8n);
  return view;
}
const words = (view: DataView, at: number): Int32Array => Int32Array.from({ length: 16 }, (_, i) => view.getInt32(at + i * 4));
function out32(state: Int32Array): Bytes {
  const out = new Uint8Array(state.length * 4), view = new DataView(out.buffer);
  state.forEach((w, i) => view.setInt32(i * 4, w));
  return out;
}

function sha256(data: Uint8Array): Bytes {
  const view = filled(data, 64), state = H256.slice();
  for (let at = 0; at < view.byteLength; at += 64) round256(state, words(view, at));
  return out32(state);
}

function sha1(data: Uint8Array): Bytes {
  const view = filled(data, 64), state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0);
  const turn = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let at = 0; at < view.byteLength; at += 64) {
    const w = [...words(view, at)];
    for (let i = 16; i < 80; i++) w[i] = turn(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = state;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      [a, b, c, d, e] = [(turn(a, 5) + f + e + k + w[i]) | 0, a, turn(b, 30), c, d];
    }
    [a, b, c, d, e].forEach((x, i) => { state[i] = (state[i] + x) | 0; });
  }
  return out32(state);
}

// ── SHA-512 (only for one-time codes that ask for it) ──
const K512 = primes.map((p) => rootBits(p, 3, 64));
const H512 = primes.slice(0, 8).map((p) => rootBits(p, 2, 64));
function sha512(data: Uint8Array): Bytes {
  const view = filled(data, 128), state = [...H512], cut = (x: bigint) => BigInt.asUintN(64, x);
  const turn = (x: bigint, n: bigint) => cut((x >> n) | (x << (64n - n)));
  for (let at = 0; at < view.byteLength; at += 128) {
    const w = Array.from({ length: 16 }, (_, i) => view.getBigUint64(at + i * 8));
    for (let i = 16; i < 80; i++) {
      const x = w[i - 15], y = w[i - 2];
      w[i] = cut(w[i - 16] + w[i - 7] + (turn(x, 1n) ^ turn(x, 8n) ^ (x >> 7n)) + (turn(y, 19n) ^ turn(y, 61n) ^ (y >> 6n)));
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 80; i++) {
      const t = h + (turn(e, 14n) ^ turn(e, 18n) ^ turn(e, 41n)) + ((e & f) ^ (cut(~e) & g)) + K512[i] + w[i];
      const u = (turn(a, 28n) ^ turn(a, 34n) ^ turn(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c));
      [a, b, c, d, e, f, g, h] = [cut(t + u), a, b, c, cut(d + t), e, f, g];
    }
    [a, b, c, d, e, f, g, h].forEach((x, i) => { state[i] = cut(state[i] + x); });
  }
  const out = new Uint8Array(64), v = new DataView(out.buffer);
  state.forEach((x, i) => v.setBigUint64(i * 8, x));
  return out;
}

// ── HMAC, HKDF, PBKDF2 ──
const HASH: Record<TotpAlgorithm, { of: (data: Uint8Array) => Bytes; block: number }> = { SHA1: { of: sha1, block: 64 }, SHA256: { of: sha256, block: 64 }, SHA512: { of: sha512, block: 128 } };
function pads(key: Uint8Array, { of, block }: { of: (data: Uint8Array) => Bytes; block: number }): [Bytes, Bytes] {
  const own = new Uint8Array(block);
  own.set(key.length > block ? of(key) : key);
  const out: [Bytes, Bytes] = [own.map((x) => x ^ 0x36), own.map((x) => x ^ 0x5c)];
  wipe(own);
  return out;
}
function hmac(algorithm: TotpAlgorithm, key: Uint8Array, data: Uint8Array): Bytes {
  const hash = HASH[algorithm], [inner, outer] = pads(key, hash);
  const out = hash.of(joined(outer, hash.of(joined(inner, data))));
  wipe(inner, outer);
  return out;
}

const ROUNDS_AT_ONCE = 4_000;
/** Lets the page draw and answer before the next slice. A message, not a timer: timers of a page in the background wait a second each. */
const pause = () => new Promise<void>((done) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); done(); };
  c.port2.postMessage(0);
});
async function pbkdf2(password: Bytes, salt: Bytes, iterations: number): Promise<Bytes> {
  // The state of the hash behind each pad is the same in every round: computed once, a round is two blocks instead of four.
  const [inner, outer] = pads(password, HASH.SHA256);
  const behind = (pad: Bytes) => { const s = H256.slice(); round256(s, words(new DataView(pad.buffer), 0)); return s; };
  const innerState = behind(inner), outerState = behind(outer);
  const u = new DataView(hmac("SHA256", password, joined(salt, Uint8Array.of(0, 0, 0, 1))).buffer);
  const sum = Int32Array.from({ length: 8 }, (_, i) => u.getInt32(i * 4));
  // One block: 32 bytes of the round before, the end mark, the length of pad and message in bits.
  const block = new Int32Array(16);
  block.set(sum);
  block[8] = 0x80000000 | 0;
  block[15] = (64 + 32) * 8;
  const state = new Int32Array(8);
  for (let i = 1; i < iterations; i++) {
    state.set(innerState); round256(state, block); block.set(state);
    state.set(outerState); round256(state, block); block.set(state);
    for (let k = 0; k < 8; k++) sum[k] ^= state[k];
    if (i % ROUNDS_AT_ONCE === 0) await pause();
  }
  const out = out32(sum);
  wipe(inner, outer);
  for (const s of [innerState, outerState, state, block, sum, W]) s.fill(0);
  return out;
}

// ── AES-256-GCM ──
const SBOX = (() => {
  const box = new Uint8Array(256);
  let p = 1, q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x11b : 0)) & 255; // times 3
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 9; // divided by 3
    const x = q | (q << 8);
    box[p] = (q ^ (x >> 7) ^ (x >> 6) ^ (x >> 5) ^ (x >> 4) ^ 0x63) & 255;
  } while (p !== 1);
  box[0] = 0x63;
  return box;
})();
const twice = (x: number) => ((x << 1) ^ (x & 0x80 ? 0x1b : 0)) & 255;
function expandKey(key: Bytes): Bytes {
  const out = new Uint8Array(240);
  out.set(key);
  let r = 1;
  for (let i = 32; i < 240; i += 4) {
    let t = [...out.subarray(i - 4, i)];
    if (i % 32 === 0) { t = [t[1], t[2], t[3], t[0]].map((x) => SBOX[x]); t[0] ^= r; r = twice(r); }
    else if (i % 32 === 16) t = t.map((x) => SBOX[x]);
    for (let k = 0; k < 4; k++) out[i + k] = out[i - 32 + k] ^ t[k];
  }
  return out;
}
function aesBlock(keys: Bytes, input: Uint8Array): Bytes {
  let s = input.map((x, i) => x ^ keys[i]);
  for (let r = 1; r <= 14; r++) {
    const m = s.map((_, i) => SBOX[s[(i + 4 * (i % 4)) % 16]]); // bytes replaced, rows shifted
    s = m.map((x, i) => {
      if (r === 14) return x ^ keys[r * 16 + i];
      const c = i & ~3, n = m[c + ((i + 1) % 4)];
      return x ^ (m[c] ^ m[c + 1] ^ m[c + 2] ^ m[c + 3]) ^ twice(x ^ n) ^ keys[r * 16 + i];
    });
  }
  return new Uint8Array(s);
}
const big = (b: Uint8Array): bigint => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);
const small = (n: bigint, length: number): Bytes => Uint8Array.from({ length }, (_, i) => Number((n >> BigInt(8 * (length - 1 - i))) & 255n));
function gcm(key: Bytes, nonce: Bytes, data: Bytes, bound: Bytes, sealing: boolean): { text: Bytes; tag: Bytes } {
  const keys = expandKey(key), h = big(aesBlock(keys, new Uint8Array(16)));
  const counter = (n: number) => { const c = new Uint8Array(16); c.set(nonce); new DataView(c.buffer).setUint32(12, n); return aesBlock(keys, c); };
  const text = new Uint8Array(data.length);
  for (let at = 0; at < data.length; at += 16) {
    const stream = counter(2 + at / 16);
    for (let i = at; i < Math.min(at + 16, data.length); i++) text[i] = data[i] ^ stream[i - at];
  }
  let sum = 0n;
  const add = (block: bigint) => {
    let x = sum ^ block, v = h, z = 0n;
    for (; x; x = BigInt.asUintN(128, x << 1n)) { if (x >> 127n) z ^= v; v = v & 1n ? (v >> 1n) ^ (0xe1n << 120n) : v >> 1n; }
    sum = z;
  };
  for (const part of [bound, sealing ? text : data]) for (let at = 0; at < part.length; at += 16) add(big(joined(part.subarray(at, at + 16), new Uint8Array(16)).subarray(0, 16)));
  add((BigInt(bound.length * 8) << 64n) | BigInt(data.length * 8));
  const tag = small(sum ^ big(counter(1)), 16);
  wipe(keys);
  return { text, tag };
}

// ── P-256 ──
const P = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G: Point = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n];
type Point = [bigint, bigint];
const mod = (x: bigint) => { const r = x % P; return r < 0n ? r + P : r; };
function inverse(x: bigint): bigint {
  let [a, b, u, v] = [mod(x), P, 1n, 0n];
  while (a > 1n) { const q = b / a; [a, b, u, v] = [b - q * a, a, v - q * u, u]; }
  return mod(u);
}
function plus(a: Point | null, b: Point | null): Point | null {
  if (!a || !b) return a ?? b;
  if (a[0] === b[0] && a[1] !== b[1]) return null;
  const slope = a[0] === b[0] ? mod((3n * a[0] * a[0] - 3n) * inverse(2n * a[1])) : mod((b[1] - a[1]) * inverse(b[0] - a[0]));
  const x = mod(slope * slope - a[0] - b[0]);
  return [x, mod(slope * (a[0] - x) - a[1])];
}
function times(scalar: bigint, point: Point): Point {
  let sum: Point | null = null;
  for (let k = scalar, p: Point | null = point; k; k >>= 1n, p = plus(p, p)) if (k & 1n) sum = plus(sum, p);
  if (!sum) throw new Error("not a public key");
  return sum;
}
const pointBytes = ([x, y]: Point) => joined(Uint8Array.of(4), small(x, 32), small(y, 32));
function pointOf(raw: Bytes): Point {
  const x = big(raw.subarray(1, 33)), y = big(raw.subarray(33));
  if (raw.length !== 65 || raw[0] !== 4 || x >= P || y >= P || mod(y * y - (x * x * x - 3n * x + B)) !== 0n) throw new Error("not a public key");
  return [x, y];
}
function newScalar(): bigint { for (;;) { const k = big(randomBytes(32)); if (k > 0n && k < N) return k; } }

export const plainWay: Way = {
  pbkdf2,
  async hkdf(key, info, salt = new Uint8Array(0)) {
    // 32 bytes are one round of the expansion.
    const middle = hmac("SHA256", salt, key);
    const out = hmac("SHA256", middle, joined(utf8(info), Uint8Array.of(1)));
    wipe(middle);
    return out;
  },
  async encrypt(key, nonce, plain, bound) { const { text, tag } = gcm(key, nonce, plain, bound, true); return joined(text, tag); },
  async decrypt(key, nonce, sealed, bound) {
    const given = sealed.subarray(sealed.length - 16);
    const { text, tag } = gcm(key, nonce, sealed.slice(0, -16), bound, false);
    if (tag.reduce((d, x, i) => d | (x ^ given[i]), 0) === 0) return text;
    wipe(text);
    return null;
  },
  async hmac(algorithm, key, data) { return hmac(algorithm, key, data); },
  async agree(theirs, pair) {
    const own = await plainWay.pair(pair);
    return { mine: own.publicKey, shared: await own.shared(theirs) };
  },
  async pair(fixed) {
    const scalar = fixed ? big(fixed.scalar) : newScalar();
    return { publicKey: pointBytes(times(scalar, G)), async shared(theirs) { return small(times(scalar, pointOf(theirs))[0], 32); } };
  },
};
