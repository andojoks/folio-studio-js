// CSS-ish style cascade for SVG: presentation attributes < <style> rules < style="" attribute.
import { El } from './dom.js';

const INHERITED = new Set(['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'word-spacing', 'text-anchor',
  'text-decoration', 'line-height', 'text-align', 'white-space', 'color', 'visibility', 'overflow-wrap',
  'text-transform', 'dominant-baseline', 'clip-rule', 'font-kerning', 'direction']);
const KNOWN = new Set([...INHERITED, 'opacity', 'display', 'stop-color', 'stop-opacity', 'clip-path', 'mask', 'overflow', 'inline-size']);

export const DEFAULTS = {
  fill: '#000', 'fill-opacity': 1, 'fill-rule': 'nonzero', stroke: 'none', 'stroke-opacity': 1, 'stroke-width': 1,
  'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-miterlimit': 4, 'stroke-dasharray': null,
  'stroke-dashoffset': 0, 'font-family': 'sans-serif', 'font-size': 16, 'font-weight': 400, 'font-style': 'normal',
  'letter-spacing': 0, 'word-spacing': 0, 'text-anchor': 'start', 'text-decoration': 'none', 'line-height': null,
  'text-align': 'start', 'white-space': 'normal', color: '#000', visibility: 'visible', 'overflow-wrap': 'break-word',
  'text-transform': 'none', 'dominant-baseline': 'auto', 'clip-rule': 'nonzero', 'font-kerning': 'auto', direction: 'ltr'
};

const UNITS = { px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, q: 96 / 101.6 };

/** Parse a CSS length to user units (px). */
export function length(v, { em = 16, percentOf = 0, def = 0 } = {}) {
  if (typeof v === 'number') return v;
  if (v == null) return def;
  const m = String(v).trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)$/i);
  if (!m) return def;
  const n = parseFloat(m[1]), u = m[2].toLowerCase();
  if (!u) return n;
  if (u === '%') return n * percentOf / 100;
  if (u === 'em') return n * em;
  if (u === 'rem') return n * 16;
  if (u === 'ex') return n * em * 0.5;
  return UNITS[u] !== undefined ? n * UNITS[u] : def;
}

/** Split declarations on ';' while respecting (), quotes (so url(data:...;base64,..) survives). */
export function splitDecls(s) {
  const out = []; let depth = 0, q = '', cur = '';
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = ''; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ';' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
export function parseDecls(s) {
  const o = {};
  for (const d of splitDecls(s)) {
    const i = d.indexOf(':');
    if (i > 0) o[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).replace(/!important/i, '').trim();
  }
  return o;
}

/** A parsed set of <style> rules (simple selectors: tag, .class, #id, tag.class, *). */
export class StyleSheet {
  constructor(root) {
    this.rules = [];
    if (root) this.collect(root);
  }
  collect(el) {
    if (typeof el === 'string') return;
    if (el.tag === 'style') this.addCSS(el.text);
    for (const c of el.children) this.collect(c);
  }
  addCSS(css) {
    css = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}@]+)\{([^{}]*)\}/g;
    let m, order = 0;
    while ((m = re.exec(css))) {
      const decls = parseDecls(m[2]);
      for (const sel of m[1].split(',')) {
        const s = sel.trim();
        const p = s.match(/^([a-zA-Z][\w:-]*|\*)?(?:\.([\w-]+))?(?:#([\w-]+))?$/);
        if (!p || !s) continue; // unsupported selector (combinators etc.)
        this.rules.push({ tag: p[1] && p[1] !== '*' ? p[1] : null, cls: p[2] || null, id: p[3] || null,
          spec: (p[3] ? 100 : 0) + (p[2] ? 10 : 0) + (p[1] && p[1] !== '*' ? 1 : 0), order: order++, decls });
      }
    }
    this.rules.sort((a, b) => a.spec - b.spec || a.order - b.order);
  }
  match(el) {
    if (!this.rules.length) return null;
    const classes = (el.attrs.class || '').split(/\s+/);
    const out = {};
    let hit = false;
    for (const r of this.rules) {
      if (r.tag && r.tag !== el.tag) continue;
      if (r.cls && !classes.includes(r.cls)) continue;
      if (r.id && r.id !== el.attrs.id) continue;
      Object.assign(out, r.decls); hit = true;
    }
    return hit ? out : null;
  }
}

/** Compute an element's style given its parent's computed style. */
export function computeStyle(el, parent, sheet) {
  const st = {};
  for (const k of INHERITED) st[k] = parent ? parent[k] : DEFAULTS[k];
  const raw = {};
  for (const k in el.attrs) if (KNOWN.has(k)) raw[k] = el.attrs[k];
  if (sheet) { const r = sheet.match(el); if (r) Object.assign(raw, r); }
  if (el.attrs.style) Object.assign(raw, parseDecls(el.attrs.style));
  const pfs = parent ? parent['font-size'] : 16;
  // font-size first: other lengths (em) depend on it
  if (raw['font-size'] !== undefined) {
    const v = raw['font-size'].trim();
    const kw = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32 };
    st['font-size'] = kw[v] ?? (v === 'larger' ? pfs * 1.2 : v === 'smaller' ? pfs / 1.2 : length(v, { em: pfs, percentOf: pfs, def: pfs }));
  }
  const fs = st['font-size'];
  for (const k in raw) {
    const v = String(raw[k]).trim();
    if (v === 'inherit' || k === 'font-size') continue;
    switch (k) {
      case 'font-weight': {
        const base = parent ? parent['font-weight'] : 400;
        st[k] = v === 'bold' ? 700 : v === 'normal' ? 400 : v === 'bolder' ? Math.min(900, base + 300) : v === 'lighter' ? Math.max(100, base - 300) : (parseInt(v, 10) || 400);
        break;
      }
      case 'fill-opacity': case 'stroke-opacity': case 'opacity': case 'stop-opacity':
        st[k] = Math.max(0, Math.min(1, v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v)));
        break;
      case 'stroke-width': case 'letter-spacing': case 'word-spacing': case 'stroke-dashoffset':
        st[k] = v === 'normal' ? 0 : length(v, { em: fs, percentOf: 100 });
        break;
      case 'stroke-miterlimit': st[k] = parseFloat(v) || 4; break;
      case 'stroke-dasharray':
        st[k] = v === 'none' ? null : v.split(/[\s,]+/).filter(Boolean).map(x => length(x, { em: fs }));
        break;
      case 'line-height':
        if (v === 'normal') st[k] = null;
        else if (/^[\d.]+$/.test(v)) st[k] = { mult: parseFloat(v) };
        else if (v.endsWith('%')) st[k] = { mult: parseFloat(v) / 100 };
        else st[k] = { px: length(v, { em: fs }) };
        break;
      case 'font-family': st[k] = v; break;
      default: st[k] = v;
    }
  }
  // non-inherited
  st.opacity = raw.opacity !== undefined ? st.opacity : 1;
  st.display = raw.display ?? 'inline';
  st['stop-color'] = raw['stop-color'] ?? '#000';
  st['stop-opacity'] = raw['stop-opacity'] !== undefined ? st['stop-opacity'] : 1;
  return st;
}

export function rootStyle(overrides = {}) { return { ...DEFAULTS, opacity: 1, display: 'inline', ...overrides }; }
export const isEl = (n) => n instanceof El;
