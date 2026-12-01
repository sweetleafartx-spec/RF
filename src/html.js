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
  // Within a block: "## " lines are headings, runs of "- " lines are lists, and
  // everything else is a paragraph (single line breaks kept).
  const out = [];
  for (const b of blocks) {
    let para = [];
    let list = [];
    const flushPara = () => { if (para.length) out.push(`<p>${para.map((l) => linkify(esc(l))).join('<br>')}</p>`); para = []; };
    const flushList = () => { if (list.length) out.push('<ul>' + list.map((i) => `<li>${linkify(esc(i))}</li>`).join('') + '</ul>'); list = []; };
    for (const line of b.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (/^#{1,3}( |$)/.test(line)) {
        flushPara(); flushList();
        const text = line.replace(/^#{1,3}\s*/, '');
        if (text) out.push(`<h3>${esc(text)}</h3>`);
      } else if (/^(- |\* )/.test(line)) {
        flushPara();
        list.push(line.replace(/^(- |\* )/, '').trim());
      } else {
        flushList();
        para.push(line);
      }
    }
    flushPara(); flushList();
  }
  return raw(out.join('\n'));
}

function linkify(escaped) {
  return escaped
    .replace(/\b(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" rel="noopener">$1</a>')
    .replace(/\b([\w.+-]+@[\w-]+\.[\w.-]+[a-z])\b/gi, '<a href="mailto:$1">$1</a>');
}

module.exports = { html, raw, esc, Raw, paragraphs };
