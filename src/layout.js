// Text layout: turns <text> elements (with optional SVG2 inline-size wrapping, text-align, line-height,
// tspans, dominant-baseline) into explicitly positioned runs. After resolve(), every <text> contains
// <tspan x y> runs only, so SVG and PDF renderers need no layout logic of their own.
import { El } from './dom.js';
import { computeStyle, length } from './style.js';
import { FolioDocError } from './options.js';
import { normalizeCP } from './font/registry.js';

const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF\u{20000}-\u{2FFFF}]/u;
const HYPH = new Set(['-', '\u2010', '\u2013', '\u2014']);
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : undefined; };
const first = (v, em) => v == null ? undefined : length(String(v).trim().split(/[\s,]+/)[0], { em, def: undefined });
export const fmt = (n) => { const s = (+n).toFixed(3); return s.indexOf('.') < 0 ? s : s.replace(/0+$/, '').replace(/\.$/, ''); };

export class TextLayout {
  constructor(registry, { kerning = true, missingFont = 'warn' } = {}) {
    this.fonts = registry; this.kerning = kerning;
    /** 'error': throw when no registered font covers a character. 'warn': warn once per character and render .notdef. */
    this.missingFont = missingFont;
    this._wordCache = new Map();
    this._faceCache = new Map();
    this._warnedChars = new Set();
  }
  _warn(msg) {
    if (this._warnedChars.has(msg)) return;
    this._warnedChars.add(msg);
    if (typeof this.onWarn === 'function') this.onWarn(msg);
    else if (this.fonts && typeof this.fonts._warn === 'function') this.fonts._warn(msg);
  }

  face(style, text) { return this.fonts.resolve(style['font-family'], style['font-weight'], style['font-style'], text); }

  /** The face that renders one character (per-character fallback).
   *  Zero-width format characters (ZWJ, variation selectors, word joiner)
   *  ride on the primary face; every other uncovered character either
   *  throws (missingFont 'error') or warns and renders as .notdef ('warn')
   *  — never silently as tofu. Note: Arabic/RTL text is laid out
   *  left-to-right in logical order with unshaped glyphs, and complex
   *  shaping (ligatures, ZWJ emoji sequences) is unsupported: _atoms splits
   *  text per code point, so a ZWJ emoji renders as separate glyphs. */
  faceForChar(style, ch) {
    const cp = ch.codePointAt(0);
    if (cp <= 32 || cp === 160 || cp === 0x200C || cp === 0x200D || cp === 0xFE0F || cp === 0x2060) return this.face(style);
    const key = style['font-family'] + '|' + style['font-weight'] + '|' + style['font-style'] + '|' + cp;
    let face = this._faceCache.get(key);
    if (face === undefined) {
      face = this.fonts.resolveChar(style['font-family'], style['font-weight'], style['font-style'], ch);
      if (this._faceCache.size > 5000) this._faceCache.clear();
      this._faceCache.set(key, face);
    }
    if (!face) {
      const label = `"${ch}" (U+${cp.toString(16).toUpperCase().padStart(4, '0')})`;
      if (this.missingFont === 'error') {
        throw new FolioDocError('missing-font', `No registered font covers character ${label} (missingFont 'error') — register a font that covers it, or use the lenient preset to fall back with a warning`);
      }
      this._warn(`Character ${label} is not covered by any registered font; rendering as .notdef (missingFont 'warn')`);
      return this.face(style);
    }
    return face;
  }

  /** Split text into runs of characters rendered by one face each. */
  _segments(text, style) {
    const runs = [];
    for (const ch of String(text)) {
      const face = this.faceForChar(style, ch);
      const last = runs[runs.length - 1];
      if (last && last.face === face) last.text += ch;
      else runs.push({ text: ch, face });
    }
    return runs;
  }

  width(text, style) {
    const face = this.face(style, text);
    // Fast path: one face covers the whole string.
    let single = true;
    for (const ch of text) {
      const cp = normalizeCP(ch.codePointAt(0));
      if (cp > 32 && cp !== 160 && !face.font.has(cp)) { single = false; break; }
    }
    if (single) return this._widthCached(face, text, style);
    // Mixed-script: measure each face-homogeneous segment with its face.
    let w = 0;
    for (const seg of this._segments(text, style)) w += this._widthCached(seg.face, seg.text, style);
    return w;
  }
  _widthCached(face, text, style) {
    const size = style['font-size'];
    const key = face.id + '|' + text + '|' + size + '|' + (style['letter-spacing'] || 0) + '|' + (style['word-spacing'] || 0) + '|' + (this.kerning ? 1 : 0);
    let w = this._wordCache.get(key);
    if (w === undefined) {
      w = this.fonts.width(face, text, size, { letterSpacing: style['letter-spacing'], wordSpacing: style['word-spacing'], kerning: this.kerning });
      if (this._wordCache.size > 20000) this._wordCache.clear();
      this._wordCache.set(key, w);
    }
    return w;
  }
  /** Vertical metrics in user units: ascent, descent, line height and half-leading boxes. */
  metrics(style) {
    const f = this.face(style).font, fs = style['font-size'], k = fs / f.unitsPerEm;
    const asc = f.ascent * k, desc = f.descent * k;
    const lhs = style['line-height'];
    const lh = lhs ? (lhs.mult !== undefined ? lhs.mult * fs : lhs.px) : (f.ascent + f.descent + f.lineGap) * k;
    const lead = (lh - (asc + desc)) / 2;
    return { asc, desc, lh, above: asc + lead, below: desc + lead, xh: f.xHeight * k, cap: f.capHeight * k };
  }

  // ---- item collection ---------------------------------------------------------------------
  _collect(el, style, sheet, items, src) {
    for (const c of el.children) {
      if (typeof c === 'string') { items.push({ k: 'text', text: c, style, src }); continue; }
      if (c.tag === 'br') { items.push({ k: 'br' }); continue; }
      if (c.tag !== 'tspan' && c.tag !== 'a') continue;
      const st = computeStyle(c, style, sheet), em = st['font-size'];
      const x = first(c.attrs.x, em), y = first(c.attrs.y, em), dx = first(c.attrs.dx, em), dy = first(c.attrs.dy, em);
      if (x !== undefined || y !== undefined || dx !== undefined || dy !== undefined) items.push({ k: 'pos', x, y, dx, dy });
      this._collect(c, st, sheet, items, c);
    }
  }
  _normalize(items, ws) {
    const out = [];
    let prevSpace = true;
    for (const it of items) {
      if (it.k === 'br') { out.push(it); prevSpace = true; continue; }
      if (it.k === 'pos') { out.push(it); if (it.x !== undefined) prevSpace = true; continue; }
      let t = it.text;
      const tt = it.style['text-transform'];
      if (tt === 'uppercase') t = t.toUpperCase(); else if (tt === 'lowercase') t = t.toLowerCase();
      else if (tt === 'capitalize') t = t.replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase());
      if (ws === 'normal' || ws === 'nowrap') {
        t = t.replace(/[ \t\r\n\f]+/g, ' ');
        if (prevSpace && t[0] === ' ') t = t.slice(1);
        if (!t) continue;
        prevSpace = t.endsWith(' ');
        out.push({ ...it, text: t });
      } else {
        t.replace(/\r\n?/g, '\n').split('\n').forEach((ln, i) => {
          if (i > 0) out.push({ k: 'br' });
          ln = ws === 'pre-line' ? ln.replace(/[ \t\f]+/g, ' ') : ln.replace(/\t/g, '    ');
          if (ln) out.push({ ...it, text: ln });
        });
        prevSpace = false;
      }
    }
    return out;
  }

  // ---- public: lay out one <text> element ----------------------------------------------------
  /** Returns { runs, bbox:{x,y,w,h}, lines, height, width } with absolute run positions. */
  layoutText(el, style, sheet) {
    const items = [];
    this._collect(el, style, sheet, items, null);
    const ws = style['white-space'];
    const norm = this._normalize(items, ws);
    const em = style['font-size'];
    const x0 = first(el.attrs.x, em) ?? 0, y0 = first(el.attrs.y, em) ?? 0;
    const dx0 = first(el.attrs.dx, em) ?? 0, dy0 = first(el.attrs.dy, em) ?? 0;
    const inl = style['inline-size'] ?? el.attrs['inline-size'];
    const W = inl !== undefined ? length(inl, { em, def: 0 }) : 0;
    let res;
    if (W > 0) res = this._block(norm, style, x0 + dx0, y0 + dy0, W, ws);
    else res = this._line(norm, style, x0 + dx0, y0 + dy0);
    // bbox from runs (SVG text bbox = glyph cells)
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const r of res.runs) {
      const m = this.metrics(r.style);
      bx0 = Math.min(bx0, r.x); bx1 = Math.max(bx1, r.x + r.width);
      by0 = Math.min(by0, r.y - m.asc); by1 = Math.max(by1, r.y + m.desc);
    }
    res.bbox = res.runs.length ? { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 } : { x: x0, y: y0, w: 0, h: 0 };
    return res;
  }

  // Single-line / chunk mode (classic SVG text)
  _line(items, style, x0, y0) {
    const runs = [], base = this.metrics(style);
    let cx = x0, cy = y0, chunk = null;
    let lines = 0, chunkHas = false;
    const open = (x) => { chunk = { x, runs: [], pre: 0 }; };
    const close = () => {
      if (!chunk) return;
      let total = 0;
      for (const r of chunk.runs) total += r.pre + r.width;
      const a = chunk.runs[0]?.style['text-anchor'] ?? style['text-anchor'];
      let x = chunk.x - (a === 'middle' ? total / 2 : a === 'end' ? total : 0);
      for (const r of chunk.runs) { x += r.pre; r.x = x; x += r.width; runs.push(r); }
      cx = chunk.x + total; chunk = null;
    };
    open(cx);
    let pendingDx = 0;
    for (const it of items) {
      if (it.k === 'text') {
        const m = this.metrics(it.style);
        // Split by face so a mixed-script line renders each character
        // with a font that covers it; each segment keeps its face.
        for (const seg of this._segments(it.text, it.style)) {
          chunk.runs.push({ text: seg.text, style: it.style, src: it.src, face: seg.face, width: this._widthCached(seg.face, seg.text, it.style), y: cy + this._baselineShift(it.style, m), pre: pendingDx });
          pendingDx = 0;
        }
        chunkHas = true;
      } else if (it.k === 'br') {
        close(); lines++; chunkHas = false; cy += base.lh; open(x0);
      } else {
        if (it.x !== undefined || it.y !== undefined) {
          close();
          if (it.y !== undefined) cy = it.y;
          open(it.x !== undefined ? it.x : cx);
        }
        if (it.dy) cy += it.dy;
        if (it.dx) pendingDx += it.dx;
        if (it.x !== undefined && it.dx) { chunk.x += it.dx; pendingDx -= it.dx; }
      }
    }
    close();
    if (chunkHas) lines++;
    // Empty text used to report lines: 1 (via _block) or 0 (via _line);
    // both now agree: no content, no lines, no height.
    return { runs, lines, height: lines * base.lh, width: runs.reduce((a, r) => Math.max(a, r.x + r.width - x0), 0) };
  }
  _baselineShift(style, m) {
    switch (style['dominant-baseline']) {
      case 'middle': return m.xh / 2;
      case 'central': return (m.asc - m.desc) / 2;
      case 'hanging': return m.asc * 0.8;
      case 'text-before-edge': case 'text-top': return m.asc;
      case 'text-after-edge': case 'text-bottom': return -m.desc;
      case 'ideographic': return -m.desc * 0.5;
      case 'mathematical': return m.xh;
      default: return 0;
    }
  }

  // Block mode: inline-size wrapping
  _block(items, style, x0, y0, W, ws) {
    const atoms = this._atoms(items);
    if (!atoms.length) return { runs: [], lines: 0, height: 0, width: 0, top: y0, lineInfo: [] };
    const wrap = ws !== 'nowrap' && ws !== 'pre';
    const trimLead = ws === 'normal' || ws === 'pre-line' || ws === 'nowrap';
    const lines = this._breakLines(atoms, W, wrap, trimLead, style);
    let align = style['text-align'];
    const anchor = style['text-anchor'];
    if ((align === 'start' || !align) && anchor === 'middle') align = 'center';
    else if ((align === 'start' || !align) && anchor === 'end') align = 'right';
    if (align === 'left') align = 'start';
    if (align === 'end') align = 'right';
    const base = this.metrics(style);
    const runs = [], outLines = [];
    let baseline = null, totalH = 0, maxW = 0;
    for (const ln of lines) {
      // merge atoms into runs (runs that differ in face stay separate so
      // each renders with the font that covers it)
      const lr = [];
      for (const a of ln.atoms) {
        const last = lr[lr.length - 1];
        if (last && last.style === a.style && last.src === a.src && last.face === a.face) last.text += a.s;
        else lr.push({ text: a.s, style: a.style, src: a.src, face: a.face });
      }
      let above = lr.length ? 0 : base.above, below = lr.length ? 0 : base.below, lw = 0, nsp = 0;
      for (const r of lr) {
        r.width = r.face ? this._widthCached(r.face, r.text, r.style) : this.width(r.text, r.style); lw += r.width;
        const m = this.metrics(r.style);
        above = Math.max(above, m.above); below = Math.max(below, m.below);
        for (const ch of r.text) if (ch === ' ' || ch === '\u00a0') nsp++;
      }
      let extra = 0;
      if (align === 'justify' && !ln.forced && nsp > 0 && lw < W) extra = (W - lw) / nsp;
      if (extra) { lw = 0; for (const r of lr) { r.ws = r.style['word-spacing'] + extra; r.width = this.width(r.text, { ...r.style, 'word-spacing': r.ws }); lw += r.width; } }
      baseline = baseline === null ? y0 : baseline + (outLines[outLines.length - 1].below) + above;
      let x = x0 + (align === 'center' ? (W - lw) / 2 : align === 'right' ? W - lw : 0);
      for (const r of lr) { r.x = x; r.y = baseline; x += r.width; runs.push(r); }
      outLines.push({ above, below, baseline, width: lw });
      totalH += above + below; maxW = Math.max(maxW, lw);
    }
    const top = outLines.length ? outLines[0].baseline - outLines[0].above : y0;
    return { runs, lines: outLines.length, height: totalH, width: maxW, top, lineInfo: outLines };
  }
  _atoms(items) {
    const atoms = [];
    for (const it of items) {
      if (it.k === 'br') { atoms.push({ k: 'br' }); continue; }
      if (it.k !== 'text') continue;
      for (const m of it.text.matchAll(/( +|\u00a0+)|([^ \u00a0]+)/g)) {
        if (m[1] !== undefined) {
          const face = this.faceForChar(it.style, m[1][0]);
          if (m[1][0] === '\u00a0') atoms.push({ k: 'word', s: m[1], style: it.style, src: it.src, face, width: this.width(m[1], it.style), breakAfter: false });
          else atoms.push({ k: 'space', s: m[1], style: it.style, src: it.src, face, width: this.width(m[1], it.style) });
          continue;
        }
        const w = m[2], chars = [...w];
        let piece = '', pieceFace = null;
        const flush = (breakAfter) => {
          if (piece) atoms.push({ k: 'word', s: piece, style: it.style, src: it.src, face: pieceFace, width: this._widthCached(pieceFace || this.face(it.style), piece, it.style), breakAfter });
          piece = ''; pieceFace = null;
        };
        chars.forEach((ch, i) => {
          const f = this.faceForChar(it.style, ch);
          // Split the word when the rendering face changes, so a
          // mixed-script word never measures/renders as one face.
          if (piece && f !== pieceFace) flush(false);
          if (CJK.test(ch)) { flush(true); piece = ch; pieceFace = f; flush(true); return; }
          if (!piece) pieceFace = f;
          piece += ch;
          if (HYPH.has(ch) && i > 0 && i < chars.length - 1 && /[\p{L}\p{N}]/u.test(chars[i - 1]) && !HYPH.has(chars[i + 1])) flush(true);
        });
        flush(false);
      }
    }
    return atoms;
  }
  _breakLines(atoms, W, wrap, trimLead, baseStyle) {
    const lines = [];
    let line = { atoms: [], width: 0, forced: false }, pending = [];
    const finish = (forced) => {
      while (line.atoms.length && line.atoms[line.atoms.length - 1].k === 'space') line.atoms.pop();
      line.forced = forced; lines.push(line);
      line = { atoms: [], width: 0, forced: false }; pending = [];
    };
    const split = (unit) => { // overflow-wrap: break-word, splitting an over-long word by characters
      for (const a of unit) {
        for (const ch of a.s) {
          const cw = this.width(ch, a.style);
          if (line.atoms.length && line.width + cw > W + 0.01) finish(false);
          line.atoms.push({ k: 'word', s: ch, style: a.style, src: a.src, width: cw }); line.width += cw;
        }
      }
    };
    const place = (unit) => { for (const p of pending) { line.atoms.push(p); line.width += p.width; } pending = []; for (const a of unit) { line.atoms.push(a); line.width += a.width; } };
    let i = 0;
    while (i < atoms.length) {
      const a = atoms[i];
      if (a.k === 'br') { finish(true); i++; continue; }
      if (a.k === 'space') {
        if (!(line.atoms.length === 0 && trimLead)) pending.push(a);
        i++; continue;
      }
      const unit = [a]; let w = a.width, j = i;
      while (!atoms[j].breakAfter && j + 1 < atoms.length && atoms[j + 1].k === 'word') { j++; unit.push(atoms[j]); w += atoms[j].width; }
      i = j + 1;
      const pw = line.atoms.length ? pending.reduce((s, p) => s + p.width, 0) : 0;
      if (!wrap || line.atoms.length === 0 || line.width + pw + w <= W + 0.01) {
        if (line.atoms.length === 0 && wrap && w > W + 0.01) { split(unit); }
        else place(unit);
      } else {
        finish(false);
        if (wrap && w > W + 0.01) split(unit); else place(unit);
      }
    }
    if (line.atoms.length || pending.length || !lines.length || atoms[atoms.length - 1]?.k === 'br') finish(true);
    // a trailing empty line created only by the final finish after a <br> is kept (blank line)
    return lines;
  }
}

// ---- tree resolution -------------------------------------------------------------------------
/** Replace every <text> in the tree with explicitly positioned tspans. Returns a new tree. */
export function resolveTree(el, parentStyle, sheet, layout) {
  if (typeof el === 'string') return el;
  const style = computeStyle(el, parentStyle, sheet);
  if (el.tag === 'text') return resolveText(el, style, sheet, layout);
  const out = new El(el.tag, { ...el.attrs });
  out.children = el.children.map(c => resolveTree(c, style, sheet, layout));
  return out;
}

const STRIP = ['x', 'y', 'dx', 'dy', 'inline-size', 'text-anchor', 'dominant-baseline', 'text-align', 'rotate', 'textLength', 'lengthAdjust'];
export function resolveText(el, style, sheet, layout) {
  // Pre-resolved text (data-pre-resolved, emitted by textBlock pagination)
  // already carries absolute tspans; re-laying it out would re-wrap it.
  if (el.attrs['data-pre-resolved'] === 'true') {
    const out = new El('text', { ...el.attrs });
    delete out.attrs['data-pre-resolved'];
    out.children = el.children.map(c => (typeof c === 'string' ? c : c.clone(true)));
    out.layout = { bbox: { x: 0, y: 0, w: 0, h: 0 }, height: 0, width: 0, lines: out.els.length, top: 0 };
    return out;
  }
  const res = layout.layoutText(el, style, sheet);
  const out = new El('text', { ...el.attrs });
  for (const k of STRIP) delete out.attrs[k];
  out.attrs['text-anchor'] = 'start';
  out.attrs['xml:space'] = 'preserve';
  if (out.attrs.style) out.attrs.style = out.attrs.style.replace(/(inline-size|text-anchor|text-align|dominant-baseline)\s*:[^;]*;?/g, '');
  for (const r of res.runs) {
    const t = new El('tspan', r.src ? { ...r.src.attrs } : {});
    for (const k of STRIP) delete t.attrs[k];
    t.attrs.x = fmt(r.x); t.attrs.y = fmt(r.y);
    if (r.ws) t.attrs['word-spacing'] = fmt(r.ws);
    // A run rendered by a fallback face records that face, so the SVG/PDF
    // renderers (which resolve a face per tspan) pick the same one.
    if (r.face) {
      t.attrs['font-family'] = `'${r.face.family}'`;
      t.attrs['font-weight'] = String(r.face.weight);
      t.attrs['font-style'] = r.face.style;
    }
    if (t.attrs.style) t.attrs.style = t.attrs.style.replace(/(inline-size|text-anchor|text-align|dominant-baseline)\s*:[^;]*;?/g, '');
    t.children = [r.text];
    out.children.push(t);
  }
  out.layout = { bbox: res.bbox, height: res.height, width: res.width, lines: res.lines, top: res.top };
  return out;
}
