// A QR code for the terminal: the phone scans it from the screen of the machine, so its secret never passes a server. Bytes, error
// correction M, sizes 1 to 6 (at most 106 bytes) — all that one short line needs. ISO/IEC 18004; read back by the system's own detector in
// the test of the starter (machine/test/native.test.mjs).

// size → [codewords for error correction per block, blocks, data codewords per block]
const SIZES = [null, [10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27]];

const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = (x << 1) ^ (x & 0x80 ? 0x11d : 0); }
const times = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function correction(data, count) {
  let generator = [1];
  for (let i = 0; i < count; i++) generator = [...generator, 0].map((c, j) => c ^ times(generator[j - 1] ?? 0, EXP[i]));
  const rest = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) { const lead = rest[i]; for (let j = 0; j <= count; j++) rest[i + j] ^= times(generator[j], lead); }
  return rest.slice(data.length);
}

function codewords(bytes, [ec, blocks, per]) {
  const bits = [0, 1, 0, 0]; // bytes
  const put = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(bytes.length, 8);
  for (const b of bytes) put(b, 8);
  const room = blocks * per * 8;
  for (let i = 0; i < 4 && bits.length < room; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let i = 0; data.length < blocks * per; i++) data.push(i % 2 ? 0x11 : 0xec);
  const parts = Array.from({ length: blocks }, (_, b) => data.slice(b * per, (b + 1) * per));
  const extra = parts.map((p) => correction(p, ec));
  const woven = (list, n) => Array.from({ length: n }, (_, i) => list.map((p) => p[i])).flat();
  return [...woven(parts, per), ...woven(extra, ec)];
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0, (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** → rows of booleans, true = dark; without the light border. Throws when the text is too long. */
export function qr(text) {
  const bytes = Buffer.from(text, "utf8");
  const version = SIZES.findIndex((s) => s && s[1] * s[2] - 2 >= bytes.length);
  if (version < 0) throw new Error(`too long for the code: ${bytes.length} bytes`);
  const n = 17 + 4 * version;
  const cells = Array.from({ length: n }, () => Array(n).fill(null)); // null: free for data
  const square = (row, col, size, dark) => { for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (cells[row + r]?.[col + c] !== undefined) cells[row + r][col + c] = dark(r, c); };
  const ring = (mid) => (r, c) => { const d = Math.max(Math.abs(r - mid), Math.abs(c - mid)); return mid === 2 ? d !== 1 : d <= 3 && d !== 2; };
  for (const [r, c] of [[-1, -1], [-1, n - 8], [n - 8, -1]]) square(r, c, 9, ring(4));
  for (let i = 8; i < n - 8; i++) cells[6][i] = cells[i][6] = i % 2 === 0;
  if (version > 1) square(n - 9, n - 9, 5, ring(2));
  const format = (i) => [i < 6 ? [i, 8] : i < 8 ? [i + 1, 8] : i === 8 ? [8, 7] : [8, 14 - i], i < 8 ? [8, n - 1 - i] : [n - 15 + i, 8]];
  for (let i = 0; i < 15; i++) for (const [r, c] of format(i)) cells[r][c] = false;
  cells[n - 8][8] = true;

  const bits = codewords(bytes, SIZES[version]).flatMap((w) => Array.from({ length: 8 }, (_, i) => (w >> (7 - i)) & 1));
  const free = [];
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < n; i++) for (const c of [right, right - 1]) { const r = up ? n - 1 - i : i; if (cells[r][c] === null) free.push([r, c]); }
  }
  const drawn = MASKS.map((mask, number) => {
    const rows = cells.map((r) => [...r]);
    free.forEach(([r, c], i) => { rows[r][c] = Boolean(bits[i] ?? 0) !== mask(r, c); });
    let rest = number << 10; // level M is 00
    for (let i = 14; i >= 10; i--) if ((rest >> i) & 1) rest ^= 0x537 << (i - 10);
    const word = ((number << 10) | rest) ^ 0x5412;
    for (let i = 0; i < 15; i++) for (const [r, c] of format(i)) rows[r][c] = Boolean((word >> i) & 1);
    return rows;
  });
  return drawn.reduce((a, b) => (penalty(b) < penalty(a) ? b : a));
}

function penalty(rows) {
  const n = rows.length;
  const lines = [...rows, ...rows.map((_, c) => rows.map((r) => r[c]))];
  let sum = 0;
  for (const line of lines) {
    const s = line.map(Number).join("");
    for (const run of s.match(/0{5,}|1{5,}/g) || []) sum += run.length - 2;
    for (let i = 0; i + 11 <= n; i++) if (["10111010000", "00001011101"].includes(s.slice(i, i + 11))) sum += 40;
  }
  for (let r = 1; r < n; r++) for (let c = 1; c < n; c++) if (rows[r][c] === rows[r - 1][c] && rows[r][c] === rows[r][c - 1] && rows[r][c] === rows[r - 1][c - 1]) sum += 3;
  const dark = rows.flat().filter(Boolean).length / (n * n);
  return sum + 10 * Math.floor(Math.abs(dark * 100 - 50) / 5);
}

/** For a terminal, two rows in one line of text, dark on light whatever the colours of the terminal are. */
export function qrText(text) {
  const rows = qr(text);
  const n = rows.length + 4;
  const at = (r, c) => rows[r - 2]?.[c - 2] ?? false;
  const out = [];
  for (let r = 0; r < n; r += 2) out.push(`\u001b[30;107m${Array.from({ length: n }, (_, c) => [[" ", "\u2584"], ["\u2580", "\u2588"]][Number(at(r, c))][Number(at(r + 1, c))]).join("")}\u001b[0m`);
  return out.join("\n");
}
