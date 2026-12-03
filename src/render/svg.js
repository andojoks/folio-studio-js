// Resolved tree -> standalone SVG string. Text is exported either as outlines ("path", pixel-identical
// everywhere) or as live <text> with the used fonts embedded as base64 @font-face ("text").
import { El, serialize } from '../dom.js';
import { computeStyle, rootStyle, StyleSheet } from '../style.js';
import { normalizeCP } from '../font/registry.js';
import { toBase64 } from '../util/bytes.js';
import { fmt } from '../layout.js';

const TEXT_ONLY = ['font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'word-spacing', 'text-decoration',
  'line-height', 'text-align', 'white-space', 'xml:space', 'text-anchor', 'font-kerning', 'x', 'y'];
const GLYPH_STRIP = new Set([...TEXT_ONLY, 'dx', 'dy']);

export function exportSVG(root, { fonts, layout, textMode = 'path', embedFonts = true, pretty = false }) {
  const sheet = new StyleSheet(root);
  const used = new Map(); // face -> Set of glyph ids used in live <text>
  let mode = textMode;
  const walk = (el, pst) => {
    if (typeof el === 'string') return el;
    const st = computeStyle(el, pst, sheet);
    if (el.tag === 'text') return convertText(el, st);
    const o = new El(el.tag, { ...el.attrs });
    if (o.attrs.href && !o.attrs['xlink:href'] && /^(image|use|a|linearGradient|radialGradient|pattern)$/.test(o.tag)) o.attrs['xlink:href'] = o.attrs.href;
    o.children = el.children.map(c => walk(c, st));
    return o;
  };

  const convertText = (el, st) => {
    const tsp = el.els.filter(t => t.tag === 'tspan');
    if (mode === 'path') {
      // A CFF font has no outlines to convert: an element using one falls
      // back to live <text> on its own. The old code mutated the whole
      // document's mode mid-walk, flipping every later element to text
      // mode too.
      for (const t of tsp) {
        const ts = computeStyle(t, st, sheet);
        if (layout.face(ts, t.text).font.isCFF) return convertTextLive(el, st);
      }
      const g = new El('g', {});
      for (const k in el.attrs) if (!GLYPH_STRIP.has(k)) g.attrs[k] = el.attrs[k];
      if (g.attrs.style) g.attrs.style = g.attrs.style.split(';').filter(d => !/^\s*(font|letter|word|text|line|white)/i.test(d)).join(';') || undefined;
      if (!g.attrs.style) delete g.attrs.style;
      const label = tsp.map(t => t.text).join('').trim();
      if (label) g.attrs['aria-label'] = label;
      for (const t of tsp) {
        const ts = computeStyle(t, st, sheet), text = t.text;
        const face = layout.face(ts, text);
        const f = face.font, fs = ts['font-size'], k = fs / f.unitsPerEm;
        let x = +t.attrs.x, y = +t.attrs.y, d = '', prev = -1;
        const x0 = x;
        for (const ch of text) {
          const cp = normalizeCP(ch.codePointAt(0)), gid = f.glyphIndex(cp);
          if (prev >= 0 && layout.kerning) x += f.kerning(prev, gid) * k;
          d += f.glyphPath(gid, fs, x, y);
          x += f.advance(gid) * k + ts['letter-spacing'] + ((cp === 32 || cp === 160) ? ts['word-spacing'] : 0);
          prev = gid;
        }
        const deco = ts['text-decoration'] || '';
        const w = x - x0, th = Math.max(0.5, f.underlineThickness * k);
        const paint = {};
        for (const key in t.attrs) if (!GLYPH_STRIP.has(key)) paint[key] = t.attrs[key];
        delete paint.style;
        if (t.attrs.style) { const s = t.attrs.style.split(';').filter(dd => !/^\s*(font|letter|word|text|line|white)/i.test(dd)).join(';'); if (s) paint.style = s; }
        if (d) g.children.push(new El('path', { d, ...paint }));
        const rp = { ...paint, fill: paint.fill ?? (ts.fill && ts.fill !== st.fill ? ts.fill : undefined) };
        delete rp.stroke; delete rp['stroke-width'];
        const rectFill = ts.fill === 'currentColor' ? ts.color : ts.fill;
        if (/underline/.test(deco)) g.children.push(new El('rect', { x: fmt(x0), y: fmt(y - f.underlinePosition * k - th / 2), width: fmt(w), height: fmt(th), ...rp, fill: rectFill }));
        if (/line-through/.test(deco)) g.children.push(new El('rect', { x: fmt(x0), y: fmt(y - f.xHeight * k * 0.55 - th / 2), width: fmt(w), height: fmt(th), ...rp, fill: rectFill }));
      }
      return g;
    }
    return convertTextLive(el, st);
  };

  const convertTextLive = (el, st) => {
    const o = new El('text', { ...el.attrs });
    const css = 'font-variant-ligatures:none;font-kerning:' + (layout.kerning ? 'normal' : 'none');
    o.attrs.style = (o.attrs.style ? o.attrs.style.replace(/;?$/, ';') : '') + css;
    for (const t of el.els) {
      const ts = computeStyle(t, st, sheet), text = t.text;
      const face = layout.face(ts, text);
      if (!used.has(face)) used.set(face, new Set());
      for (const ch of text) used.get(face).add(face.font.glyphIndex(normalizeCP(ch.codePointAt(0))));
      const n = new El('tspan', { ...t.attrs });
      n.attrs['font-family'] = `'${face.family}'`; n.attrs['font-weight'] = String(face.weight); n.attrs['font-style'] = face.style;
      n.children = [text];
      o.children.push(n);
    }
    return o;
  };

  const out = walk(root, rootStyle());
  out.attrs.xmlns = 'http://www.w3.org/2000/svg';
  out.attrs['xmlns:xlink'] = 'http://www.w3.org/1999/xlink';
  if (used.size && embedFonts) {
    // Live <text> embeds a SUBSET of each used font (only the glyphs the
    // document actually uses), not the whole font file: the certificate
    // used to be 288 KB in path mode vs 1.71 MB in text mode. CFF fonts
    // cannot be subset, so they are still embedded whole.
    let css = '';
    for (const [face, gids] of used) {
      let bytes = face.bytes, mime = 'font/ttf', fmtName = 'truetype';
      if (face.font.isCFF) { mime = 'font/otf'; fmtName = 'opentype'; }
      else {
        try { bytes = face.font.subset([...gids]); }
        catch { bytes = face.bytes; } // subset failed: fall back to the whole file
      }
      css += `@font-face{font-family:'${face.family}';font-weight:${face.weight};font-style:${face.style};src:url(data:${mime};base64,${toBase64(bytes)}) format('${fmtName}');}`;
    }
    let defs = out.children.find(c => c instanceof El && c.tag === 'defs');
    if (!defs) { defs = new El('defs'); out.children.unshift(defs); }
    defs.children.unshift(new El('style', { type: 'text/css' }, [css]));
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + serialize(out, { indent: pretty ? '  ' : '' });
}
