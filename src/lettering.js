'use strict';
// Sets headings in the Rat Factory display lettering.
//
// Every letter is the traced outline from the supplied alphabet reference
// (public/assets/lettering.svg, built by tools/extract_lettering.py). Each word
// becomes a small inline SVG that places those outlines side by side, so
// headings stay editable from the admin, wrap on small screens and keep the
// letters' original proportions. Screen readers get the real text instead.

const metrics = require('./lettering-metrics.json');
const { esc } = require('./html');

const SPRITE = '/assets/lettering.svg?v=' + require('crypto')
  .createHash('md5').update(JSON.stringify(metrics)).digest('hex').slice(0, 8);
const TRACK = 26;               // letter spacing in glyph units (cap height = 1000); the reference sheet is set this tight
const TIGHT = new Set(['.', ',', ':', ';', "'", '-']);
// The sheet draws two E, O and S forms. Repeated E and S use the second form; the
// second O (teardrop counter) reads like a U in words, so it is not used by default.
const ALTERNATES = { E: 'E2', S: 'S2' };
const H = metrics.yBottom - metrics.yTop;

function supported(ch) {
  return ch === ' ' || ch === '\n' || Boolean(metrics.glyphs[ch]);
}

// Normalise to what the reference sheet contains.
function normalise(text) {
  return String(text || '')
    .toUpperCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\r/g, '');
}

function unsupportedChars(text) {
  const bad = new Set();
  for (const ch of normalise(text)) if (!supported(ch)) bad.add(ch);
  return [...bad];
}

// Lay out one word. `counts` tracks repeats across the heading so that a
// repeated E, O or S uses the alternate form drawn on the sheet.
function layoutWord(word, counts, alternates) {
  let x = 0;
  const uses = [];
  const chars = [...word].filter((c) => metrics.glyphs[c]);
  chars.forEach((ch, i) => {
    let key = ch;
    if (alternates && ALTERNATES[ch]) {
      counts[ch] = (counts[ch] || 0) + 1;
      if (counts[ch] % 2 === 0) key = ALTERNATES[ch];
    }
    const g = metrics.glyphs[key];
    if (i > 0) x += TIGHT.has(ch) || TIGHT.has(chars[i - 1]) ? TRACK * 0.6 : TRACK;
    uses.push(`<use href="${SPRITE}#${g.id}" x="${x}"/>`);
    x += g.w;
  });
  return { width: x, uses };
}

/**
 * Render a heading in the reference lettering.
 * @param {string} text  heading text; newlines become line breaks
 * @param {object} opts  tag (h1/h2/p…), cls, fit (scale to container width),
 *                       alternates (use alt E/O/S on repeats, default true)
 */
function lettering(text, opts = {}) {
  const { tag = 'h2', cls = '', fit = false, alternates = true, id } = opts;
  const clean = normalise(text);
  const counts = {};
  let longest = 0;
  const lines = clean.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const words = line.split(/\s+/).filter(Boolean).map((w) => layoutWord(w, counts, alternates)).filter((w) => w.width > 0);
    const gap = 0.24 * H; // word space in units, matches CSS column-gap of .24em
    const lineWidth = words.reduce((s, w) => s + w.width, 0) + gap * Math.max(0, words.length - 1);
    longest = Math.max(longest, lineWidth / H);
    const svgs = words.map((w) => {
      const em = (w.width / H).toFixed(4);
      return `<svg class="lw" viewBox="0 ${metrics.yTop} ${w.width} ${H}" style="width:${em}em" focusable="false">${w.uses.join('')}</svg>`;
    });
    return `<span class="ll">${svgs.join('')}</span>`;
  });
  const style = fit && longest > 0 ? ` style="--fit:${(1 / longest).toFixed(4)}"` : '';
  const plain = String(text || '').replace(/\s*\n\s*/g, ' ').trim();
  return `<${tag}${id ? ` id="${esc(id)}"` : ''} class="lettering${fit ? ' lettering--fit' : ''}${cls ? ' ' + esc(cls) : ''}"${style}>` +
    `<span class="sr-only">${esc(plain)}</span><span class="lettering__art" aria-hidden="true">${lines.join('')}</span></${tag}>`;
}

// Split a one-line heading into two lines of similar width (used on phones).
function balanceLines(text) {
  const words = String(text || '').replace(/\s*\n\s*/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words.join(' ');
  const widths = words.map((w) => layoutWord(normalise(w), {}, false).width);
  const gap = 0.24 * H;
  const lineWidth = (a, b) => widths.slice(a, b).reduce((s, w) => s + w, 0) + gap * Math.max(0, b - a - 1);
  let best = 1;
  let bestMax = Infinity;
  for (let i = 1; i < words.length; i++) {
    const m = Math.max(lineWidth(0, i), lineWidth(i, words.length));
    if (m < bestMax) { bestMax = m; best = i; }
  }
  return words.slice(0, best).join(' ') + '\n' + words.slice(best).join(' ');
}

module.exports = { lettering, unsupportedChars, balanceLines, SPRITE };
