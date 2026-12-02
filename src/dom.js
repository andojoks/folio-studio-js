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

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '\u00a9', reg: '\u00ae',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', bull: '\u2022', middot: '\u00b7' };
const decode = (s) => s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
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
      const j = src.indexOf('-->', i); i = j < 0 ? n : j + 3;
    } else if (src.startsWith('<![CDATA[', i)) {
      const j = src.indexOf(']]>', i); cur.children.push(src.slice(i + 9, j)); i = j + 3;
    } else if (src.startsWith('<?', i)) {
      const j = src.indexOf('?>', i); i = j < 0 ? n : j + 2;
    } else if (src.startsWith('<!', i)) {
      let depth = 0, j = i;
      for (; j < n; j++) { if (src[j] === '[') depth++; else if (src[j] === ']') depth--; else if (src[j] === '>' && depth <= 0) break; }
      i = j + 1;
    } else if (src[i + 1] === '/') {
      const j = src.indexOf('>', i);
      if (!stack.length) throw new Error('XML: unexpected closing tag at ' + i);
      cur = stack.pop(); i = j + 1;
    } else {
      const m = /<([^\s/>]+)/y; m.lastIndex = i;
      const name = m.exec(src)[1];
      let p = m.lastIndex;
      const attrs = {};
      const ar = /\s*([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/y;
      for (;;) {
        while (p < n && /\s/.test(src[p])) p++;
        if (src[p] === '>' || src[p] === '/' || p >= n) break;
        ar.lastIndex = p;
        const a = ar.exec(src);
        if (!a) throw new Error('XML: bad attribute near ' + src.slice(p, p + 30));
        attrs[a[1]] = decode(a[2] ?? a[3] ?? '');
        p = ar.lastIndex;
      }
      const el = new El(name, attrs);
      cur.children.push(el);
      if (src[p] === '/') { p = src.indexOf('>', p) + 1; }
      else { stack.push(cur); cur = el; p++; }
      i = p;
    }
  }
  const first = root.children.find(c => typeof c !== 'string');
  if (!first) throw new Error('XML: no root element');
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
  if (el.tag === 'style' || el.tag === 'script') return s + el.children.join('') + '</' + el.tag + '>';
  for (const c of el.children) s += (textOnly || typeof c === 'string' ? '' : pad + indent) + serialize(c, { indent }, depth + 1);
  return s + (textOnly ? '' : pad) + '</' + el.tag + '>';
}
