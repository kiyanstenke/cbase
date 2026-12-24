// Which images a Markdown document draws: the only files next to a shared one a public link gives out (public-links.js). The gateway has
// no packages, so it reads the text itself, the way the page's renderer does (web/src/lib/viewer/markdown.ts, markdown-it) — and where
// the two could differ it leaves the image out: a rare picture that stays empty is better than a file nobody was shown.
//
// THE TEXT IS HOSTILE and is read on the one event loop of all users. So: one pass, character by character, without a regular expression
// over the text. What failed attempts (a target that never closes) may read twice is limited for the document as a whole (`spare`); a
// lookahead for a closing "-->" or run of backticks is made once per stretch. So the number of reads grows with the length of the text and
// nothing else; a target has at most MAX_TARGET characters, a document at most MAX_IMAGES images. Guard: server/gateway/public-links.test.js counts the reads.
//
// Counted as drawn: `![…](x)`, `![…][r]`, `![r][]`, `![r]` with its definition `[r]: x`, and `<img src=…>` in a tag that closes. Not: a
// link to an image, a definition no image uses, anything in a fence, a code span or a comment, a broken target.
//
// WHAT REMAINS DIFFERENT.
//   Drawn by the page, not given out: a name written with an entity outside ENTITIES; `.tiff` (only Safari draws it) and extensions the
//   table of file kinds does not know (`.jfif`); a code span or
//   comment that a table cell or the end of a list ends early; a target that continues on the next line of a quote; anything after
//   MAX_IMAGES.
//   Given out, not drawn: an image written in an indented code block, a formula, an HTML block (`<div>![a](b.png)</div>`) or the attribute
//   of another tag, or in a footnote nobody refers to. In each case the text names it as an image.
// Compared with the page's own renderer, over samples and random documents, in web/test/file-kinds.test.mjs.

export const MAX_TARGET = 2048;
export const MAX_IMAGES = 2000;
const MAX_LABEL = 999; // the renderer's rule for a reference's name is the same in practice

// What an entity in a target stands for: the punctuation a name may be written with, and all of Latin-1 (U+00A0–U+00FF in order).
const LATIN = ("nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot "
  + "cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave "
  + "Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute "
  + "acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml "
  + "divide oslash ugrave uacute ucirc uuml yacute thorn yuml").split(" ");
const ENTITIES = new Map([...LATIN.map((name, i) => [name, String.fromCharCode(0xa0 + i)]),
  ...Object.entries({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", lpar: "(", rpar: ")", lsqb: "[", rsqb: "]", lowbar: "_", num: "#", percnt: "%", excl: "!", comma: ",", period: ".", ndash: "\u2013", mdash: "\u2014" })]);
const ENTITY = "&(?:#(\\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));";
const IN_HTML = new RegExp(ENTITY, "g"), IN_MARKDOWN = new RegExp(`${ENTITY}|\\\\([!-/:-@[-\`{-~])`, "g");

/** The target with its entities (and in Markdown its backslash escapes) replaced — null with an entity this file does not know. */
function decoded(raw, how) {
  let known = true;
  const s = raw.replace(how, (whole, dec, hex, name, escaped) => {
    if (escaped && how === IN_MARKDOWN) return escaped;
    if (name) { known &&= ENTITIES.has(name); return ENTITIES.get(name) ?? whole; }
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
  });
  if (!known) return null;
  return how === IN_MARKDOWN ? s.replace(/%(?![0-9a-fA-F]{2})/g, "%25") : s; // the renderer encodes a lone %
}

const [TAB, LF, SPACE, BANG, QUOTE, HASH, APOSTROPHE, OPEN, CLOSE, STAR, PLUS, DASH, DOT, SLASH, COLON, LESS, EQUALS, MORE, LEFT, BACKSLASH, RIGHT, LOW, TICK, TILDE] =
  [..."\t\n !\"#'()*+-./:<=>[\\]_`~"].map((c) => c.charCodeAt(0));
const isBlank = (c) => c === SPACE || c === TAB;
const isSpace = (c) => isBlank(c) || c === LF || c === 13 || c === 12;
const isDigit = (c) => c >= 48 && c <= 57;

/** The targets of the images `text` draws, in no particular order. Reads `text` only by `length`, `charCodeAt` and `slice`. */
export function drawnImages(text) {
  const size = text.length;
  const at = (i) => (i < size ? text.charCodeAt(i) : NaN);
  /** Whether `word` (lower case) stands at `i`, in either case. */
  const is = (i, word) => {
    for (let k = 0; k < word.length; k++) { const c = at(i + k); if ((c >= 65 && c <= 90 ? c + 32 : c) !== word.charCodeAt(k)) return false; }
    return true;
  };
  const past = (i, to, test) => { while (i < to && test(at(i))) i += 1; return i; };
  const images = [];        // targets, decoded
  let uses = [];            // names of references an image is drawn from
  const definitions = new Map(); // name → target
  const full = () => images.length + uses.length >= MAX_IMAGES;
  const nameOf = (from, to) => (to - from > MAX_LABEL ? "" : text.slice(from, to).trim().replace(/\s+/g, " ").toLowerCase().toUpperCase());

  // Every reader returns `{ at }`, where reading stopped — with `value` when it found what it is for.
  function target(i, to) {
    const from = i, end = Math.min(to, i + MAX_TARGET);
    if (at(i) === LESS) {
      for (i += 1; i < end; i += 1) {
        const c = at(i);
        if (c === MORE) return { at: i + 1, value: text.slice(from + 1, i) };
        if (c === LF || c === LESS) break;
        if (c === BACKSLASH) i += 1;
      }
      return { at: Math.min(i, to) };
    }
    let deep = 0;
    for (; i < end; i += 1) {
      const c = at(i);
      if (c <= SPACE || c === 127) break;
      if (c === BACKSLASH) { if (at(i + 1) > SPACE) i += 1; }
      else if (c === OPEN) { if (++deep > 32) return { at: i }; }
      else if (c === CLOSE && deep-- === 0) { deep = 0; break; }
    }
    i = Math.min(i, to);
    return deep === 0 && i > from && i < from + MAX_TARGET ? { at: i, value: text.slice(from, i) } : { at: i };
  }
  function title(i, to) {
    const close = at(i) === OPEN ? CLOSE : at(i);
    if (close !== CLOSE && close !== QUOTE && close !== APOSTROPHE) return { at: i };
    for (i += 1; i < to; i += 1) {
      const c = at(i);
      if (c === close) return { at: i + 1, value: true };
      if (c === OPEN && close === CLOSE) break;
      if (c === BACKSLASH) i += 1;
    }
    return { at: Math.min(i, to) };
  }
  /** `x "title")` after `](`. */
  function inline(i, to) {
    const t = target(past(i, to, isSpace), to);
    if (t.value === undefined) return t;
    let next = past(t.at, to, isSpace);
    if (at(next) !== CLOSE && next > t.at) {
      const more = title(next, to);
      if (!more.value) return more;
      next = past(more.at, to, isSpace);
    }
    return next < to && at(next) === CLOSE ? { at: next + 1, value: t.value } : { at: next };
  }
  /** `x "title"` and the end of the line after `[name]:`. */
  function definition(i, to) {
    const t = target(past(i, to, isSpace), to);
    if (t.value === undefined) return t;
    let next = past(t.at, to, isBlank);
    if (next < to && at(next) !== LF && next > t.at) {
      const more = title(next, to);
      if (!more.value) return more;
      next = past(more.at, to, isBlank);
    }
    return next >= to || at(next) === LF ? { at: next, value: t.value } : { at: next };
  }
  /** The attributes after `<img`, up to the end of the tag; `value` is its (first) src. */
  function tag(i, to) {
    let src;
    while (i < to) {
      i = past(i, to, (c) => isSpace(c) || c === SLASH);
      if (at(i) === MORE) return { at: i + 1, value: src ?? "" };
      const from = i;
      i = past(i, to, (c) => !isSpace(c) && c !== SLASH && c !== EQUALS && c !== MORE && c !== LESS && c !== QUOTE && c !== APOSTROPHE);
      if (i === from) break;
      const isSrc = i - from === 3 && is(from, "src");
      const after = past(i, to, isSpace);
      if (at(after) !== EQUALS) { i = after; continue; }
      i = past(after + 1, to, isSpace);
      const quote = at(i) === QUOTE || at(i) === APOSTROPHE ? at(i) : 0;
      if (quote) i += 1;
      const start = i;
      i = past(i, to, quote ? (c) => c !== quote : (c) => !isSpace(c) && c !== MORE && c !== QUOTE && c !== APOSTROPHE && c !== EQUALS && c !== LESS && c !== TICK);
      if (i >= to) break;
      if (isSrc) src ??= i - start <= MAX_TARGET ? text.slice(start, i) : "";
      if (quote) i += 1;
      if (!isSpace(at(i)) && at(i) !== MORE && at(i) !== SLASH) break;
    }
    return { at: Math.min(i, to) };
  }
  // Where reading goes on: behind what was found; after a failed attempt at the next character — but all attempts of a document together
  // may read again only four times its length, then it goes on where the attempt stopped.
  let spare = 4 * size;
  const goOn = (i, attempt) => {
    if (attempt.value !== undefined || attempt.at - i > spare) return Math.max(attempt.at, i + 1);
    spare -= attempt.at - i;
    return i + 1;
  };
  const add = (raw, how) => { const t = decoded(raw, how); if (t) images.push(t); };

  /** One stretch of text that belongs together (a paragraph, a list item's, a heading): brackets, code and tags pair only inside it.
   *  `html`: only tags count. */
  function stretch(from, to, html = false) {
    const open = [];          // brackets that wait for their "]"
    let bang = -2;            // where the last unescaped "!" stands
    let mayDefine = from;     // definitions stand only at the start, one after the other
    let named = null;         // `![…]` before a "[": `![…][name]`
    const lastTicks = new Map(); // length of a run of backticks → where the last one starts, known once `allTicks`
    let allTicks = false, noComment = false;
    const code = (i) => {
      const after = past(i, to, (c) => c === TICK), length = after - i;
      if (allTicks && (lastTicks.get(length) ?? -1) < after) return after;
      for (let k = after; k < to;) {
        if (at(k) !== TICK) { k += 1; continue; }
        const end = past(k, to, (c) => c === TICK);
        if (end - k === length) return end;
        lastTicks.set(end - k, k);
        k = end;
      }
      allTicks = true;
      return after;
    };
    for (let i = from; i < to && !full();) {
      const c = at(i);
      if (c === BACKSLASH) i += 2;
      else if (c === BANG) { bang = i; i += 1; }
      else if (c === TICK) i = code(i);
      else if (c === LESS) {
        if (!noComment && is(i, "<!--")) {
          const end = commentEnd(i + 4, to);
          if (end) { i = end; continue; }
          noComment = true;
        }
        if (is(i + 1, "img") && (isSpace(at(i + 4)) || at(i + 4) === SLASH)) {
          const t = tag(i + 4, to);
          if (t.value) add(t.value, IN_HTML);
          i = goOn(i, t);
        } else i += 1;
      } else if (c === LEFT && !html) {
        open.push({ from: i, image: bang === i - 1, nested: false, named, images: images.length, uses: uses.length });
        named = null;
        i += 1;
      } else if (c === RIGHT) {
        const o = open.pop();
        if (!o) { i += 1; continue; }
        if (open.length) open[open.length - 1].nested = true;
        const next = at(i + 1), own = o.nested ? null : [o.from + 1, i];
        if (o.named) { // the second pair of `![…][name]`
          const name = own && i > o.from + 1 ? own : o.named.own;
          if (name) uses.push(nameOf(...name));
          i += 1;
        } else if (next === COLON && o.from === mayDefine && own && at(o.from + 1) !== 94 /* ^, a footnote */) {
          const t = definition(i + 2, to);
          if (t.value !== undefined) {
            const name = nameOf(...own);
            if (name && !definitions.has(name)) definitions.set(name, t.value);
            mayDefine = past(t.at + 1, to, (k) => isBlank(k) || k === MORE);
          }
          i = goOn(i, t);
        } else if (next === OPEN) {
          const t = inline(i + 2, to);
          if (t.value !== undefined) {
            // An image inside another one's description is only its text.
            if (o.image) { images.length = o.images; uses.length = o.uses; add(t.value, IN_MARKDOWN); }
          }
          i = goOn(i, t);
        } else if (o.image && next === LEFT) { named = { own }; i += 1; }
        else { if (o.image && own) uses.push(nameOf(...own)); i += 1; }
      } else i += 1;
    }
  }
  function commentEnd(i, to) {
    for (; i + 2 < to; i += 1) if (at(i) === DASH && at(i + 1) === DASH && at(i + 2) === MORE) return i + 3;
    return 0;
  }

  // The lines: which of them belong together, and which are a fence's.
  let from = -1, fence = null, quoted = 0;
  const flush = (to) => { if (from >= 0) stretch(from, to); from = -1; };
  for (let i = 0; i < size && !full();) {
    const line = i, end = past(i, size, (c) => c !== LF);
    let quotes = 0;
    let k = past(i, end, (c) => { if (c === MORE) quotes += 1; return c === MORE || isBlank(c); });
    if (!fence) {
      if (quotes > quoted) flush(line); // a quote begins; it may end without its mark (a lazy line)
      quoted = quotes;
      // `- `, `1. `: the item's text stands for itself.
      for (let item = true; item && k < end;) {
        const c = at(k), digits = isDigit(c) ? past(k, Math.min(end, k + 9), isDigit) : k;
        const mark = digits > k ? (at(digits) === DOT || at(digits) === CLOSE ? digits + 1 : 0) : c === DASH || c === STAR || c === PLUS ? k + 1 : 0;
        item = mark > 0 && (mark >= end || isBlank(at(mark)));
        if (item) { flush(line); k = past(mark, end, (x) => isBlank(x) || x === MORE); }
      }
    }
    const c = at(k), run = c === TICK || c === TILDE ? past(k, end, (x) => x === c) - k : 0;
    i = end + 1;
    if (fence) {
      if (c === fence.c && run >= fence.run && past(k + run, end, isSpace) === end) fence = null;
    } else if (k >= end || at(k) === 13) flush(line);
    else if (run >= 3 && (c === TILDE || past(k + run, end, (x) => x !== TICK) === end)) { flush(line); fence = { c, run }; }
    else if (c === LESS && is(k, "<!--")) {
      flush(line);
      const after = commentEnd(k + 4, size);
      if (!after) break; // it hides the rest of the document
      const rest = past(after, size, (x) => x !== LF);
      stretch(after, rest, true); // the rest of its line is HTML, too
      i = rest + 1;
    } else if (c === HASH || c === LOW || c === DASH || c === STAR || c === EQUALS) {
      // A heading or a rule ends what stands before it and does not go on.
      const alone = c === HASH || past(k, end, (x) => x === c || isBlank(x)) === end;
      if (alone) { flush(line); from = k; flush(end); } else if (from < 0) from = k;
    } else if (from < 0) from = k;
  }
  flush(size);
  for (const name of uses) { const t = definitions.get(name); if (t !== undefined && images.length < MAX_IMAGES) add(t, IN_MARKDOWN); }
  return images;
}
