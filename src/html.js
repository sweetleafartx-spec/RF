'use strict';
// Minimal, safe HTML templating: every interpolated value is escaped unless it
// was produced by html`` or wrapped in raw().

class Raw {
  constructor(s) { this.s = String(s); }
  toString() { return this.s; }
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESC[c]);
}

function renderValue(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderValue).join('');
  return esc(v);
}

function html(strings, ...values) {
  let out = '';
  for (let i = 0; i < strings.length; i++) {
    out += strings[i];
    if (i < values.length) out += renderValue(values[i]);
  }
  return new Raw(out);
}

const raw = (s) => new Raw(s == null ? '' : s);

// Plain text with blank-line paragraphs and single line breaks -> safe HTML.
function paragraphs(text) {
  const blocks = String(text || '').replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return raw(blocks.map((b) => {
    if (/^(- |\* )/.test(b)) {
      const items = b.split('\n').map((l) => l.replace(/^(- |\* )/, '').trim()).filter(Boolean);
      return '<ul>' + items.map((i) => `<li>${linkify(esc(i))}</li>`).join('') + '</ul>';
    }
    if (/^#{1,3} /.test(b)) return `<h3>${esc(b.replace(/^#{1,3} /, ''))}</h3>`;
    return `<p>${linkify(esc(b)).replace(/\n/g, '<br>')}</p>`;
  }).join('\n'));
}

function linkify(escaped) {
  return escaped
    .replace(/\b(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" rel="noopener">$1</a>')
    .replace(/\b([\w.+-]+@[\w-]+\.[\w.-]+[a-z])\b/gi, '<a href="mailto:$1">$1</a>');
}

module.exports = { html, raw, esc, Raw, paragraphs };
