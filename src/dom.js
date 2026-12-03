// A tiny SVG/XML DOM: parser, element class, serializer.
export class El {
  constructor(tag, attrs = {}, children = []) {
    this.tag = tag;
    this.attrs = attrs;
    this.children = children;
  }
  get(name, def) { const v = this.attrs[name]; return v === undefined ? def : v; }
  set(name, value) {
    if (value === undefined || value === null) delete this.attrs[name]; else this.attrs[name] = String(value);
    return this;
  }
  has(name) { return this.attrs[name] !== undefined; }
  append(...nodes) { for (const n of nodes) if (n != null) this.children.push(n); return this; }
  get els() { return this.children.filter(c => typeof c !== 'string'); }
  get text() { return this.children.map(c => typeof c === 'string' ? c : c.text).join(''); }
  clone(deep = true) {
    return new El(this.tag, { ...this.attrs }, deep ? this.children.map(c => typeof c === 'string' ? c : c.clone(true)) : []);
  }
  /** Depth-first search for an element by id. */
  find(id) {
    if (this.attrs.id === id) return this;
    for (const c of this.children) if (typeof c !== 'string') { const r = c.find(id); if (r) return r; }
    return null;
  }
  toString(opts) { return serialize(this, opts); }
}

import { FolioDocError } from './options.js';

const xmlError = (message) => new FolioDocError('xml', message);

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '\u00a9', reg: '\u00ae',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', bull: '\u2022', middot: '\u00b7' };
const decode = (s) => s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
  if (e[0] === '#') {
    const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    // String.fromCodePoint throws a raw RangeError for out-of-range values
    // and lone surrogates; validate first so callers get a named XML error.
    if (!Number.isInteger(cp) || cp < 0 || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) throw xmlError(`Invalid character reference "&${e};" (code point ${e.slice(1)})`);
    return String.fromCodePoint(cp);
  }
  return ENT[e] ?? m;
});
export const escapeText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const escapeAttr = (s) => escapeText(s).replace(/"/g, '&quot;');

/** Parse an XML/SVG string. Returns the root element. */
export function parseXML(src) {
  const root = new El('#document');
  const stack = [];
  let cur = root, i = 0;
  const n = src.length;
  while (i < n) {
    if (src[i] !== '<') {
      let j = src.indexOf('<', i);
      if (j < 0) j = n;
      cur.children.push(decode(src.slice(i, j)));
      i = j;
    } else if (src.startsWith('<!--', i)) {
      const j = src.indexOf('-->', i);
      if (j < 0) throw xmlError('Unterminated comment at offset ' + i);
      i = j + 3;
    } else if (src.startsWith('<![CDATA[', i)) {
      const j = src.indexOf(']]>', i);
      // A missing ]]> used to reset i to 2 and re-parse the same input
      // forever (a truncated-CDATA probe hung for 30 s). Throw instead.
      if (j < 0) throw xmlError('Unterminated CDATA section at offset ' + i);
      cur.children.push(src.slice(i + 9, j)); i = j + 3;
    } else if (src.startsWith('<?', i)) {
      const j = src.indexOf('?>', i);
      if (j < 0) throw xmlError('Unterminated processing instruction at offset ' + i);
      i = j + 2;
    } else if (src.startsWith('<!', i)) {
      let depth = 0, j = i;
      for (; j < n; j++) { if (src[j] === '[') depth++; else if (src[j] === ']') depth--; else if (src[j] === '>' && depth <= 0) break; }
      if (j >= n) throw xmlError('Unterminated declaration at offset ' + i);
      i = j + 1;
    } else if (src[i + 1] === '/') {
      const j = src.indexOf('>', i);
      if (j < 0) throw xmlError('Unterminated closing tag at offset ' + i);
      const name = src.slice(i + 2, j).trim();
      if (!stack.length) throw xmlError('Unexpected closing tag </' + name + '> at offset ' + i);
      const open = cur.tag;
      if (name !== open) throw xmlError(`Mismatched closing tag </${name}> at offset ${i} (open element is <${open}>)`);
      cur = stack.pop(); i = j + 1;
    } else {
      const m = /<([^\s/>]+)/y; m.lastIndex = i;
      const mm = m.exec(src);
      // A lone '<' at end of input (or '< ' / '<>'): exec returns null
      // and the old code threw a raw TypeError reading [1] of null.
      if (!mm) throw xmlError('Unexpected end of input after "<" at offset ' + i);
      const name = mm[1];
      let p = m.lastIndex;
      const attrs = {};
      const ar = /\s*([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/y;
      for (;;) {
        while (p < n && /\s/.test(src[p])) p++;
        if (src[p] === '>' || src[p] === '/' || p >= n) break;
        ar.lastIndex = p;
        const a = ar.exec(src);
        if (!a) throw xmlError('Bad attribute near "' + src.slice(p, p + 30) + '"');
        attrs[a[1]] = decode(a[2] ?? a[3] ?? '');
        p = ar.lastIndex;
      }
      const el = new El(name, attrs);
      cur.children.push(el);
      if (src[p] === '/') {
        const gt = src.indexOf('>', p);
        if (gt < 0) throw xmlError('Unterminated tag <' + name + '> at offset ' + i);
        p = gt + 1;
      }
      else { stack.push(cur); cur = el; p++; }
      i = p;
    }
  }
  if (stack.length) {
    const open = [...stack.slice(1).map(e => e.tag), cur.tag].filter(t => t !== '#document');
    throw xmlError('Unclosed element(s): ' + open.map(t => '<' + t + '>').join(', '));
  }
  const first = root.children.find(c => typeof c !== 'string');
  if (!first) throw xmlError('No root element');
  return first;
}

/** Serialize an element tree to a string. */
export function serialize(el, { indent = '' } = {}, depth = 0) {
  if (typeof el === 'string') return escapeText(el);
  if (el.tag === 'text') indent = ''; // never alter text whitespace
  const pad = indent ? '\n' + indent.repeat(depth) : '';
  let s = '<' + el.tag;
  for (const k in el.attrs) s += ` ${k}="${escapeAttr(el.attrs[k])}"`;
  if (!el.children.length) return s + '/>';
  s += '>';
  const textOnly = el.children.every(c => typeof c === 'string');
  if (el.tag === 'style' || el.tag === 'script') {
    // Style/script bodies used to be joined raw: a value containing
    // "</style><script>alert(1)</script>" broke out of the element when
    // the SVG was dropped into innerHTML. Escape the closing sequence so
    // the body can never terminate its own element.
    const body = el.children.join('').replace(/<\/\s*(style|script)/gi, '<\\/$1');
    return s + body + '</' + el.tag + '>';
  }
  for (const c of el.children) s += (textOnly || typeof c === 'string' ? '' : pad + indent) + serialize(c, { indent }, depth + 1);
  return s + (textOnly ? '' : pad) + '</' + el.tag + '>';
}

// ---- SVG sanitising (imported / user-supplied markup) -------------------------------
// Mirrors the builder's sanitize.js contract, except that <style> is kept:
// class-based SVG templates need their CSS, and serialize() escapes the
// </style> sequence so a style body can never break out of its element.
// What is stripped: <script>, <foreignObject> and other active elements,
// any on* attribute, and any href/xlink:href whose value starts with
// javascript:, data:text/html or vbscript:. Everything else — shapes,
// text, gradients, patterns, clip paths, image hrefs (data: PNG/JPEG,
// http(s)) — passes through unchanged.
// Applied to every SVG parsed by Canvas.svg() and Folio.addSVGPage().
const DANGEROUS_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'link', 'meta', 'base',
  'form', 'input', 'audio', 'video']);
const DANGEROUS_HREF = /^\s*(javascript:|data:text\/html|vbscript:)/i;

/** Remove dangerous elements/attributes from a parsed tree, in place. Returns the root. */
export function sanitizeTree(el) {
  if (typeof el === 'string') return el;
  el.children = el.children.filter((c) => {
    if (typeof c === 'string') return true;
    if (DANGEROUS_TAGS.has(c.tag.toLowerCase())) return false;
    // <animate>/<set> can carry an href that runs script; without one they are inert.
    if ((c.tag === 'animate' || c.tag === 'set') && (c.attrs.href || c.attrs['xlink:href'])) return false;
    sanitizeTree(c);
    return true;
  });
  for (const k of Object.keys(el.attrs)) {
    if (/^on/i.test(k)) { delete el.attrs[k]; continue; }
    if ((k === 'href' || k === 'xlink:href') && DANGEROUS_HREF.test(String(el.attrs[k]))) delete el.attrs[k];
  }
  return el;
}

/** Rewrite every id in the tree (and every url(#id) / #id reference to it)
 *  with the given prefix, so ids from an imported SVG can never collide
 *  with ids from another document or an earlier import. */
export function namespaceIds(el, prefix) {
  const map = new Map();
  const collect = (n) => {
    if (typeof n === 'string') return;
    if (n.attrs.id) map.set(n.attrs.id, prefix + '-' + n.attrs.id);
    for (const c of n.children) collect(c);
  };
  collect(el);
  if (!map.size) return el;
  const rewrite = (v) => String(v)
    .replace(/url\(\s*['"]?#([^)'"]+)['"]?\s*\)/g, (m, id) => map.has(id) ? `url(#${map.get(id)})` : m)
    .replace(/(^|\s)#([\w-]+)/g, (m, pre, id) => map.has(id) ? `${pre}#${map.get(id)}` : m);
  const walk = (n) => {
    if (typeof n === 'string') return;
    if (n.attrs.id && map.has(n.attrs.id)) n.attrs.id = map.get(n.attrs.id);
    for (const k of Object.keys(n.attrs)) {
      if (k === 'id') continue;
      if (typeof n.attrs[k] === 'string' && (n.attrs[k].includes('#') || n.attrs[k].includes('url('))) n.attrs[k] = rewrite(n.attrs[k]);
    }
    if (n.attrs.style && typeof n.attrs.style === 'string') n.attrs.style = rewrite(n.attrs.style);
    for (const c of n.children) walk(c);
  };
  walk(el);
  return el;
}
