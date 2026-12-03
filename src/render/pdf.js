// SVG (resolved tree) -> PDF renderer. Handles shapes, paths, gradients (linear/radial, with stop opacity),
// tiling patterns, clip paths, group opacity, text with embedded subset fonts, images, links.
import { PDFDoc, Stream, PDFString, Raw, num } from '../pdf.js';
import { El } from '../dom.js';
import { computeStyle, rootStyle, StyleSheet, length } from '../style.js';
import { mul, inverse, translate, parseTransform, transformBox, IDENTITY, isIdentity } from '../util/matrix.js';
import { parseColor } from '../util/color.js';
import { parsePathData, rectSegs, ellipseSegs, polySegs, transformSegs, segsBox } from './geometry.js';
import { loadImageBytes, sniff, parseJPEG, parsePNG, pngToPDF } from './images.js';
import { hash } from '../util/bytes.js';
import { normalizeCP } from '../font/registry.js';

const SKIP = new Set(['defs', 'clipPath', 'mask', 'pattern', 'linearGradient', 'radialGradient', 'symbol', 'style', 'title', 'desc',
  'metadata', 'filter', 'marker', 'script', 'stop']);
const CONTAINERS = new Set(['g', 'a', 'svg', 'use', 'switch']);
const SHAPES = new Set(['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path']);
const M = (m) => m.map(num).join(' ');
const col = (c) => `${num(c.r / 255)} ${num(c.g / 255)} ${num(c.b / 255)}`;
const union = (a, b) => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** True when a link href is safe to emit as a PDF URI action: http(s),
 *  mailto, ftp, or a relative URL / #fragment (no scheme). Any other
 *  scheme (javascript:, data:, vbscript:, …) is rejected. */
export function isSafeLink(href) {
  const h = String(href).trim();
  const m = h.match(/^([a-z][a-z0-9+.-]*):/i);
  if (!m) return true;
  return /^(https?|mailto|ftp)$/i.test(m[1]);
}

export function viewBoxMatrix(vb, W, H, par = 'xMidYMid meet') {
  const [vx, vy, vw, vh] = vb;
  const p = String(par).trim().split(/\s+/);
  if (p[0] === 'none') return [W / vw, 0, 0, H / vh, -vx * W / vw, -vy * H / vh];
  const slice = p[1] === 'slice';
  const s = slice ? Math.max(W / vw, H / vh) : Math.min(W / vw, H / vh);
  const al = p[0] || 'xMidYMid';
  const tx = al.includes('xMin') ? 0 : al.includes('xMax') ? W - vw * s : (W - vw * s) / 2;
  const ty = al.includes('YMin') ? 0 : al.includes('YMax') ? H - vh * s : (H - vh * s) / 2;
  return [s, 0, 0, s, tx - vx * s, ty - vy * s];
}

export function parsePaint(v, st) {
  v = String(v ?? '').trim();
  if (!v || v === 'none') return null;
  if (v === 'currentColor') { const c = parseColor(st.color); return c ? { c } : null; }
  const m = v.match(/^url\(\s*['"]?#([^)'"]+)['"]?\s*\)\s*(.*)$/);
  if (m) return { url: m[1], fallback: m[2] ? parsePaint(m[2], st) : null };
  const c = parseColor(v);
  return c ? { c } : null;
}

export class PDFRenderer {
  constructor({ fonts, layout, info = {} }) { this.fonts = fonts; this.layout = layout; this.info = info; }

  render(pages) {
    const pdf = this.pdf = new PDFDoc();
    this.pagesRef = pdf.alloc(); this.resRef = pdf.alloc();
    this.res = { Font: {}, XObject: {}, ExtGState: {}, Pattern: {}, Shading: {} };
    this.counter = {}; this.gsCache = new Map(); this.imgCache = new Map(); this.fontMap = new Map(); this.shCache = new Map();
    const refs = pages.map(p => this.renderPage(p));
    this.finishFonts();
    const res = { ProcSet: ['/PDF', '/Text', '/ImageB', '/ImageC', '/ImageI'] };
    for (const k in this.res) if (Object.keys(this.res[k]).length) res[k] = this.res[k];
    pdf.set(this.resRef, res);
    pdf.set(this.pagesRef, { Type: '/Pages', Kids: refs, Count: refs.length });
    const catalog = { Type: '/Catalog', Pages: this.pagesRef };
    if (this.info.title) catalog.ViewerPreferences = { DisplayDocTitle: true };
    const root = pdf.add(catalog);
    const i = this.info, d = i.date || new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const info = { Producer: new PDFString('Folio'), Creator: new PDFString(i.creator || 'Folio'),
      CreationDate: new Raw(`(D:${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z)`) };
    for (const [k, key] of [['title', 'Title'], ['author', 'Author'], ['subject', 'Subject'], ['keywords', 'Keywords']]) if (i[k]) info[key] = new PDFString(String(i[k]));
    const infoRef = pdf.add(info);
    let id = ''; for (let k = 0; k < 32; k++) id += Math.floor(Math.random() * 16).toString(16);
    return pdf.build(root, infoRef, id);
  }

  name(prefix) { this.counter[prefix] = (this.counter[prefix] || 0) + 1; return prefix + this.counter[prefix]; }
  cm(cx, m) { cx.out.push(M(m) + ' cm'); cx.ctm = mul(cx.ctm, m); }

  renderPage(root) {
    this.sheet = new StyleSheet(root);
    this.ids = {};
    const idx = (e) => { if (e.attrs.id) this.ids[e.attrs.id] = e; e.els.forEach(idx); };
    idx(root);
    const vbA = root.attrs.viewBox ? root.attrs.viewBox.trim().split(/[\s,]+/).map(Number) : null;
    const vb = vbA && vbA.length === 4 && vbA.every(Number.isFinite) ? vbA : null;
    const wpx = root.attrs.width ? length(root.attrs.width, { percentOf: vb ? vb[2] : 794 }) : vb ? vb[2] : 794;
    const hpx = root.attrs.height ? length(root.attrs.height, { percentOf: vb ? vb[3] : 1123 }) : vb ? vb[3] : 1123;
    const W = wpx * 0.75, H = hpx * 0.75;
    const cx = { out: [], ctm: IDENTITY, devBox: [0, 0, W, H], page: true };
    this.cm(cx, [0.75, 0, 0, -0.75, 0, H]);
    if (vb) this.cm(cx, viewBoxMatrix(vb, wpx, hpx, root.attrs.preserveAspectRatio));
    this.vp = vb ? [vb[2], vb[3]] : [wpx, hpx];
    this.annots = [];
    const st = computeStyle(root, rootStyle(), this.sheet);
    this.drawChildren(cx, root, st);
    const contents = this.pdf.add(new Stream({}, cx.out.join('\n')));
    const page = { Type: '/Page', Parent: this.pagesRef, MediaBox: [0, 0, W, H], Resources: this.resRef, Contents: contents };
    if (this.annots.length) page.Annots = this.annots.map(a => this.pdf.add(a));
    return this.pdf.add(page);
  }

  drawChildren(cx, el, st) { for (const c of el.children) if (c instanceof El) this.drawEl(cx, c, st); }

  drawEl(cx, el, pst) {
    const tag = el.tag;
    if (SKIP.has(tag)) return;
    const isC = CONTAINERS.has(tag), isS = SHAPES.has(tag);
    if (!isC && !isS && tag !== 'text' && tag !== 'image') return;
    const st = computeStyle(el, pst, this.sheet);
    if (st.display === 'none') return;
    const m = parseTransform(el.attrs.transform);
    const fillOn = !!parsePaint(st.fill, st), strokeOn = st['stroke-width'] > 0 && !!parsePaint(st.stroke, st);
    const group = st.opacity < 1 && (isC || (isS && fillOn && strokeOn) || (tag === 'text' && strokeOn));
    const saved = cx.ctm;
    cx.out.push('q');
    if (!isIdentity(m)) this.cm(cx, m);
    this.applyClip(cx, el, st);
    const body = (c) => this.drawBody(c, el, st, group ? 1 : st.opacity);
    if (group) this.group(cx, st.opacity, body); else body(cx);
    cx.ctm = saved;
    cx.out.push('Q');
  }

  group(cx, opacity, fn) {
    const box = transformBox(inverse(cx.ctm), cx.devBox);
    const sub = { out: [], ctm: IDENTITY, devBox: box };
    fn(sub);
    const ref = this.pdf.add(new Stream({ Type: '/XObject', Subtype: '/Form', BBox: box, Group: { S: '/Transparency' }, Resources: this.resRef }, sub.out.join('\n')));
    const n = this.name('Fm');
    this.res.XObject[n] = ref;
    cx.out.push(`q ${this.extgs(opacity, opacity)} gs /${n} Do Q`);
  }

  extgs(ca, CA, smask) {
    const key = `${ca}|${CA}|${smask ? smask.n : ''}`;
    let n = this.gsCache.get(key);
    if (!n) {
      n = this.name('GS');
      const d = { Type: '/ExtGState', ca, CA };
      if (smask) d.SMask = { Type: '/Mask', S: '/Luminosity', G: smask };
      this.res.ExtGState[n] = this.pdf.add(d);
      this.gsCache.set(key, n);
    }
    return '/' + n;
  }

  // ---- geometry ------------------------------------------------------------------------------
  shapeSegs(el, st) {
    const em = st['font-size'], a = el.attrs, L = (v, d = 0) => length(v, { em, percentOf: 0, def: d });
    switch (el.tag) {
      case 'rect': {
        const w = L(a.width), h = L(a.height);
        if (w <= 0 || h <= 0) return null;
        return rectSegs(L(a.x), L(a.y), w, h, L(a.rx), L(a.ry));
      }
      case 'circle': { const r = L(a.r); return r > 0 ? ellipseSegs(L(a.cx), L(a.cy), r, r) : null; }
      case 'ellipse': { const rx = L(a.rx), ry = L(a.ry); return rx > 0 && ry > 0 ? ellipseSegs(L(a.cx), L(a.cy), rx, ry) : null; }
      case 'line': return [{ c: 'M', x: L(a.x1), y: L(a.y1) }, { c: 'L', x: L(a.x2), y: L(a.y2) }];
      case 'polyline': return polySegs(a.points, false);
      case 'polygon': return polySegs(a.points, true);
      case 'path': return parsePathData(a.d || '');
      default: return null;
    }
  }
  segsToOps(segs) {
    const o = [];
    for (const s of segs) {
      if (s.c === 'M') o.push(`${num(s.x)} ${num(s.y)} m`);
      else if (s.c === 'L') o.push(`${num(s.x)} ${num(s.y)} l`);
      else if (s.c === 'C') o.push(`${num(s.x1)} ${num(s.y1)} ${num(s.x2)} ${num(s.y2)} ${num(s.x)} ${num(s.y)} c`);
      else o.push('h');
    }
    return o.join(' ');
  }

  bboxOf(el, pst) {
    const st = computeStyle(el, pst, this.sheet);
    if (SHAPES.has(el.tag)) { const s = this.shapeSegs(el, st); return s ? segsBox(s) : null; }
    if (el.tag === 'text') return this.textBox(el, st);
    if (el.tag === 'image') { const a = el.attrs, em = st['font-size']; const x = length(a.x, { em }), y = length(a.y, { em }); return [x, y, x + length(a.width, { em }), y + length(a.height, { em })]; }
    if (el.tag === 'use') {
      const t = this.ids[(el.attrs.href || el.attrs['xlink:href'] || '').slice(1)];
      const b = t && this.bboxOf(t, st);
      return b ? transformBox(translate(length(el.attrs.x), length(el.attrs.y)), b) : null;
    }
    if (CONTAINERS.has(el.tag)) {
      let box = null;
      for (const c of el.els) {
        if (SKIP.has(c.tag)) continue;
        const b = this.bboxOf(c, st);
        if (b) box = union(box, transformBox(parseTransform(c.attrs.transform), b));
      }
      return box;
    }
    return null;
  }
  textBox(el, st) {
    let box = null;
    for (const t of el.els) {
      if (t.tag !== 'tspan') continue;
      const ts = computeStyle(t, st, this.sheet), txt = t.text, m = this.layout.metrics(ts);
      const x = +t.attrs.x || 0, y = +t.attrs.y || 0;
      box = union(box, [x, y - m.asc, x + this.layout.width(txt, ts), y + m.desc]);
    }
    return box;
  }

  applyClip(cx, el, st) {
    const m = String(st['clip-path'] || '').match(/url\(\s*['"]?#([^)'"]+)/);
    if (!m) return;
    const cp = this.ids[m[1]];
    if (!cp || cp.tag !== 'clipPath') return;
    const cst = computeStyle(cp, st, this.sheet);
    let segs = [];
    const bboxUnits = cp.attrs.clipPathUnits === 'objectBoundingBox';
    let tm = parseTransform(cp.attrs.transform);
    if (bboxUnits) {
      const b = this.bboxOf(el, null);
      if (!b) return;
      tm = mul(tm, [b[2] - b[0], 0, 0, b[3] - b[1], b[0], b[1]]);
    }
    for (const c of cp.els) {
      const s = this.shapeSegs(c, computeStyle(c, cst, this.sheet));
      if (s) segs.push(...transformSegs(s, mul(tm, parseTransform(c.attrs.transform))));
    }
    if (!segs.length) segs = [{ c: 'M', x: 0, y: 0 }, { c: 'L', x: 0, y: 0 }];
    cx.out.push(this.segsToOps(segs) + (cst['clip-rule'] === 'evenodd' ? ' W* n' : ' W n'));
  }

  // ---- body dispatch -------------------------------------------------------------------------
  drawBody(cx, el, st, alpha) {
    const tag = el.tag;
    if (tag === 'g' || tag === 'switch') return this.drawChildren(cx, el, st);
    if (tag === 'a') {
      const href = el.attrs.href || el.attrs['xlink:href'];
      // Only safe URI schemes become PDF link annotations. javascript:/
      // data:/vbscript: URIs (and anything else unrecognised) are dropped
      // rather than emitted as a clickable action.
      if (href && cx.page && isSafeLink(href)) {
        const b = this.bboxOf(el, null);
        if (b) {
          const r = transformBox(cx.ctm, b);
          const esc = href.replace(/[\\()]/g, '\\$&');
          this.annots.push({ Type: '/Annot', Subtype: '/Link', Rect: r, Border: [0, 0, 0], A: { S: '/URI', URI: new Raw(`(${esc})`) } });
        }
      }
      return this.drawChildren(cx, el, st);
    }
    if (tag === 'svg') return this.drawNestedSvg(cx, el, st);
    if (tag === 'use') return this.drawUse(cx, el, st);
    if (st.visibility === 'hidden' || st.visibility === 'collapse') return;
    if (tag === 'text') return this.drawText(cx, el, st, alpha);
    if (tag === 'image') return this.drawImage(cx, el, st, alpha);
    const segs = this.shapeSegs(el, st);
    if (segs && segs.length) this.paintPath(cx, segs, st, alpha);
  }

  drawNestedSvg(cx, el, st) {
    const a = el.attrs, em = st['font-size'];
    const x = length(a.x, { em }), y = length(a.y, { em });
    const w = a.width ? length(a.width, { em, percentOf: this.vp[0] }) : this.vp[0];
    const h = a.height ? length(a.height, { em, percentOf: this.vp[1] }) : this.vp[1];
    const vbA = a.viewBox ? a.viewBox.trim().split(/[\s,]+/).map(Number) : null;
    if (a.overflow !== 'visible') cx.out.push(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re W n`);
    let m = translate(x, y);
    if (vbA && vbA.length === 4) m = mul(m, viewBoxMatrix(vbA, w, h, a.preserveAspectRatio));
    this.cm(cx, m);
    this.drawChildren(cx, el, st);
  }

  drawUse(cx, el, st) {
    const h = el.attrs.href || el.attrs['xlink:href'];
    const t = h && this.ids[h.slice(1)];
    if (!t) return;
    this._depth = (this._depth || 0) + 1;
    if (this._depth > 12) { this._depth--; return; }
    this.cm(cx, translate(length(el.attrs.x), length(el.attrs.y)));
    if (t.tag === 'symbol') {
      const vbA = t.attrs.viewBox ? t.attrs.viewBox.trim().split(/[\s,]+/).map(Number) : null;
      const w = length(el.attrs.width ?? t.attrs.width, { percentOf: this.vp[0], def: vbA ? vbA[2] : 0 });
      const hh = length(el.attrs.height ?? t.attrs.height, { percentOf: this.vp[1], def: vbA ? vbA[3] : 0 });
      if (vbA && w && hh) this.cm(cx, viewBoxMatrix(vbA, w, hh, t.attrs.preserveAspectRatio));
      this.drawChildren(cx, t, computeStyle(t, st, this.sheet));
    } else this.drawEl(cx, t, st);
    this._depth--;
  }

  // ---- painting ------------------------------------------------------------------------------
  strokeOps(st) {
    const cap = { butt: 0, round: 1, square: 2 }[st['stroke-linecap']] ?? 0;
    const join = { miter: 0, round: 1, bevel: 2 }[st['stroke-linejoin']] ?? 0;
    let s = `${num(st['stroke-width'])} w ${cap} J ${join} j ${num(st['stroke-miterlimit'])} M`;
    let da = st['stroke-dasharray'];
    if (da && da.length && da.some(v => v > 0)) {
      if (da.length % 2) da = da.concat(da);
      s += ` [${da.map(num).join(' ')}] ${num(st['stroke-dashoffset'])} d`;
    }
    return s;
  }

  setPaint(cx, paint, bbox, isStroke) {
    const op = isStroke ? 'RG' : 'rg', cs = isStroke ? 'CS' : 'cs', sc = isStroke ? 'SCN' : 'scn';
    if (paint.c) { cx.out.push(`${col(paint.c)} ${op}`); return { a: paint.c.a }; }
    const def = this.ids[paint.url];
    if (def && (def.tag === 'linearGradient' || def.tag === 'radialGradient')) {
      const r = this.gradient(cx, def, bbox);
      if (r) { cx.out.push(`/Pattern ${cs} /${r.name} ${sc}`); return { a: 1, smask: r.smask }; }
    } else if (def && def.tag === 'pattern') {
      const n = this.tiling(cx, def, bbox);
      if (n) { cx.out.push(`/Pattern ${cs} /${n} ${sc}`); return { a: 1 }; }
    }
    return paint.fallback ? this.setPaint(cx, paint.fallback, bbox, isStroke) : null;
  }

  paintPath(cx, segs, st, alpha, box) {
    const fp = parsePaint(st.fill, st), sw = st['stroke-width'];
    const sp = sw > 0 ? parsePaint(st.stroke, st) : null;
    if (!fp && !sp) return;
    const bbox = box || segsBox(segs);
    const ops = this.segsToOps(segs);
    const fa = st['fill-opacity'] * alpha, sa = st['stroke-opacity'] * alpha;
    const evenodd = st['fill-rule'] === 'evenodd';
    if (fp?.c && sp?.c && Math.abs(fp.c.a * fa - sp.c.a * sa) < 1e-6) {
      const a = fp.c.a * fa;
      cx.out.push('q');
      this.setPaint(cx, fp, bbox, false); this.setPaint(cx, sp, bbox, true);
      if (a < 1) cx.out.push(this.extgs(a, a) + ' gs');
      cx.out.push(this.strokeOps(st), ops, evenodd ? 'B*' : 'B', 'Q');
      return;
    }
    if (fp) {
      cx.out.push('q');
      const r = this.setPaint(cx, fp, bbox, false);
      if (r) {
        const a = r.a * fa;
        if (a < 1 || r.smask) cx.out.push(this.extgs(a, 1, r.smask) + ' gs');
        cx.out.push(ops, evenodd ? 'f*' : 'f');
      }
      cx.out.push('Q');
    }
    if (sp) {
      cx.out.push('q');
      const r = this.setPaint(cx, sp, bbox, true);
      if (r) {
        const a = r.a * sa;
        if (a < 1 || r.smask) cx.out.push(this.extgs(1, a, r.smask) + ' gs');
        cx.out.push(this.strokeOps(st), ops, 'S');
      }
      cx.out.push('Q');
    }
  }

  // ---- gradients -----------------------------------------------------------------------------
  gradient(cx, def, bbox) {
    const chain = [def];
    for (let d = def, i = 0; i < 8; i++) {
      const h = d.attrs.href || d.attrs['xlink:href'];
      d = h && h[0] === '#' ? this.ids[h.slice(1)] : null;
      if (!d) break; chain.push(d);
    }
    const at = (k) => { for (const e of chain) if (e.attrs[k] !== undefined) return e.attrs[k]; return undefined; };
    const bboxU = (at('gradientUnits') ?? 'objectBoundingBox') !== 'userSpaceOnUse';
    let G = parseTransform(at('gradientTransform'));
    if (bboxU) {
      if (!bbox || bbox[2] - bbox[0] <= 0 || bbox[3] - bbox[1] <= 0) return null;
      G = mul([bbox[2] - bbox[0], 0, 0, bbox[3] - bbox[1], bbox[0], bbox[1]], G);
    }
    const key = def; // key by the gradient element itself, not its id: two
    // defs sharing an id (e.g. an imported SVG reusing lg1) must not share
    // one shading, and ids are namespaced at creation/import anyway.
    let sh = this.shCache.get(key);
    if (!sh) {
      const stopsEl = chain.find(e => e.els.some(c => c.tag === 'stop'));
      let stops = [];
      for (const s of stopsEl ? stopsEl.els.filter(c => c.tag === 'stop') : []) {
        const ss = computeStyle(s, null, this.sheet);
        const o = String(s.attrs.offset ?? '0').trim();
        let off = o.endsWith('%') ? parseFloat(o) / 100 : parseFloat(o);
        off = Math.max(0, Math.min(1, off || 0));
        const c = parseColor(ss['stop-color'] === 'currentColor' ? ss.color : ss['stop-color']) || { r: 0, g: 0, b: 0, a: 1 };
        stops.push({ off: Math.max(off, stops.length ? stops[stops.length - 1].off : 0), c, a: ss['stop-opacity'] * c.a });
      }
      if (!stops.length) return null;
      if (stops[0].off > 0) stops.unshift({ ...stops[0], off: 0 });
      if (stops[stops.length - 1].off < 1) stops.push({ ...stops[stops.length - 1], off: 1 });
      for (let i = 1; i < stops.length; i++) if (stops[i].off <= stops[i - 1].off) stops[i].off = Math.min(1, stops[i - 1].off + 1e-6);
      const ref = (k, d, r) => {
        const v = String(at(k) ?? d);
        return v.endsWith('%') ? parseFloat(v) / 100 * (bboxU ? 1 : r) : (bboxU ? parseFloat(v) : length(v));
      };
      const vw = this.vp[0], vh = this.vp[1], vd = Math.sqrt((vw * vw + vh * vh) / 2);
      let coords, type;
      if (def.tag === 'linearGradient') {
        type = 2; coords = [ref('x1', '0%', vw), ref('y1', '0%', vh), ref('x2', '100%', vw), ref('y2', '0%', vh)];
      } else {
        type = 3;
        const cxx = ref('cx', '50%', vw), cyy = ref('cy', '50%', vh), r = ref('r', '50%', vd);
        const fx = at('fx') !== undefined ? ref('fx', '50%', vw) : cxx, fy = at('fy') !== undefined ? ref('fy', '50%', vh) : cyy, fr = ref('fr', '0%', vd);
        coords = [fx, fy, fr, cxx, cyy, r];
      }
      const fn = (comp) => {
        if (stops.length === 1) { const v = comp(stops[0]); return { FunctionType: 2, Domain: [0, 1], C0: v, C1: v, N: 1 }; }
        const fns = [], bounds = [];
        for (let i = 0; i < stops.length - 1; i++) {
          fns.push({ FunctionType: 2, Domain: [0, 1], C0: comp(stops[i]), C1: comp(stops[i + 1]), N: 1 });
          if (i > 0) bounds.push(stops[i].off);
        }
        return { FunctionType: 3, Domain: [0, 1], Functions: fns, Bounds: bounds, Encode: fns.flatMap(() => [0, 1]) };
      };
      const hasAlpha = stops.some(s => s.a < 1);
      const shRef = this.pdf.add({ ShadingType: type, ColorSpace: '/DeviceRGB', Coords: coords, Function: fn(s => [s.c.r / 255, s.c.g / 255, s.c.b / 255]), Extend: [true, true] });
      let alphaName = null;
      if (hasAlpha) {
        const aRef = this.pdf.add({ ShadingType: type, ColorSpace: '/DeviceGray', Coords: coords, Function: fn(s => [s.a]), Extend: [true, true] });
        alphaName = this.name('Sh'); this.res.Shading[alphaName] = aRef;
      }
      sh = { shRef, alphaName };
      this.shCache.set(key, sh);
    }
    const pat = this.pdf.add({ Type: '/Pattern', PatternType: 2, Shading: sh.shRef, Matrix: mul(cx.ctm, G) });
    const name = this.name('P');
    this.res.Pattern[name] = pat;
    let smask = null;
    if (sh.alphaName) {
      const box = transformBox(inverse(cx.ctm), cx.devBox);
      smask = this.pdf.add(new Stream({ Type: '/XObject', Subtype: '/Form', BBox: box, Group: { S: '/Transparency', CS: '/DeviceGray' }, Resources: this.resRef },
        `q ${M(G)} cm /${sh.alphaName} sh Q`));
    }
    return { name, smask };
  }

  tiling(cx, def, bbox) {
    const a = def.attrs;
    const bboxU = (a.patternUnits ?? 'objectBoundingBox') !== 'userSpaceOnUse';
    const f = (k, r) => { const v = String(a[k] ?? '0'); return v.endsWith('%') ? parseFloat(v) / 100 * (bboxU ? r : 1) : bboxU ? parseFloat(v) * r : length(v); };
    let x, y, w, h;
    if (bboxU) {
      if (!bbox) return null;
      const bw = bbox[2] - bbox[0], bh = bbox[3] - bbox[1];
      x = bbox[0] + f('x', bw); y = bbox[1] + f('y', bh); w = f('width', bw); h = f('height', bh);
    } else { x = f('x', 1); y = f('y', 1); w = f('width', 1); h = f('height', 1); }
    if (!(w > 0 && h > 0)) return null;
    const T = mul(mul(cx.ctm, parseTransform(a.patternTransform)), translate(x, y));
    const sub = { out: [], ctm: IDENTITY, devBox: [0, 0, w, h] };
    sub.out.push(`0 0 ${num(w)} ${num(h)} re W n`);
    this.drawChildren(sub, def, computeStyle(def, rootStyle(), this.sheet));
    const ref = this.pdf.add(new Stream({ Type: '/Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, w, h], XStep: w, YStep: h, Resources: this.resRef, Matrix: T }, sub.out.join('\n')));
    const n = this.name('P');
    this.res.Pattern[n] = ref;
    return n;
  }

  // ---- images --------------------------------------------------------------------------------
  getImage(href) {
    const key = hash(href);
    let im = this.imgCache.get(key);
    if (im) return im;
    const bytes = loadImageBytes(href);
    const kind = sniff(bytes);
    let dict, data, smaskRef, w, h;
    if (kind === 'jpeg') {
      const j = parseJPEG(bytes);
      w = j.width; h = j.height;
      dict = { Width: w, Height: h, BitsPerComponent: 8, Filter: '/DCTDecode', ColorSpace: j.comps === 1 ? '/DeviceGray' : j.comps === 4 ? '/DeviceCMYK' : '/DeviceRGB' };
      if (j.comps === 4 && j.adobe) dict.Decode = [1, 0, 1, 0, 1, 0, 1, 0];
      data = bytes;
    } else if (kind === 'png') {
      const p = pngToPDF(parsePNG(bytes));
      w = p.dict.Width; h = p.dict.Height; dict = p.dict; data = p.data;
      if (p.smask) smaskRef = this.pdf.add(new Stream({ Type: '/XObject', Subtype: '/Image', ...p.smask.dict }, p.smask.data, { compress: false }));
    } else throw new Error('Unsupported image format (use PNG or JPEG; embedded SVG images are not supported)');
    if (smaskRef) dict.SMask = smaskRef;
    const ref = this.pdf.add(new Stream({ Type: '/XObject', Subtype: '/Image', ...dict }, data, { compress: false }));
    const name = this.name('Im');
    this.res.XObject[name] = ref;
    im = { name, w, h };
    this.imgCache.set(key, im);
    return im;
  }

  drawImage(cx, el, st, alpha) {
    const href = el.attrs.href || el.attrs['xlink:href'];
    if (!href) return;
    const im = this.getImage(href), em = st['font-size'];
    const x = length(el.attrs.x, { em }), y = length(el.attrs.y, { em });
    const w = el.attrs.width ? length(el.attrs.width, { em }) : im.w, h = el.attrs.height ? length(el.attrs.height, { em }) : im.h;
    const par = el.attrs.preserveAspectRatio || 'xMidYMid meet';
    const vm = viewBoxMatrix([0, 0, im.w, im.h], w, h, par);
    cx.out.push('q');
    if (par.includes('slice')) cx.out.push(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re W n`);
    if (alpha < 1) cx.out.push(this.extgs(alpha, alpha) + ' gs');
    cx.out.push(`${M(mul(mul(translate(x, y), vm), [im.w, 0, 0, -im.h, 0, im.h]))} cm /${im.name} Do Q`);
  }

  // ---- text ----------------------------------------------------------------------------------
  fontFor(face) {
    let f = this.fontMap.get(face);
    if (!f) { f = { name: this.name('F'), ref: this.pdf.alloc(), gids: new Map() }; this.res.Font[f.name] = f.ref; this.fontMap.set(face, f); }
    return f;
  }

  drawText(cx, el, st, alpha) {
    const tsp = el.els.filter(t => t.tag === 'tspan');
    if (!tsp.length) return;
    const box = this.textBox(el, st);
    for (const t of tsp) {
      const ts = computeStyle(t, st, this.sheet), text = t.text;
      if (!text || ts.visibility === 'hidden') continue;
      const fp = parsePaint(ts.fill, ts), sw = ts['stroke-width'];
      const sp = sw > 0 ? parsePaint(ts.stroke, ts) : null;
      if (!fp && !sp) continue;
      const face = this.layout.face(ts, text), font = this.fontFor(face), f = face.font;
      const fs = ts['font-size'], upm = f.unitsPerEm, x = +t.attrs.x || 0, y = +t.attrs.y || 0;
      const parts = []; let hx = '', prev = -1, prevSp = false;
      for (const ch of text) {
        const cp = normalizeCP(ch.codePointAt(0)), g = f.glyphIndex(cp);
        let adj = 0;
        if (prev >= 0 && this.layout.kerning) adj -= f.kerning(prev, g) * 1000 / upm;
        if (prevSp && ts['word-spacing']) adj -= ts['word-spacing'] * 1000 / fs;
        if (adj) { if (hx) { parts.push(`<${hx}>`); hx = ''; } parts.push(num(adj)); }
        hx += g.toString(16).padStart(4, '0');
        if (!font.gids.has(g)) font.gids.set(g, cp);
        prev = g; prevSp = cp === 32 || cp === 160;
      }
      if (hx) parts.push(`<${hx}>`);
      cx.out.push('q');
      let fa = 1, sa = 1, smask = null;
      if (fp) { const r = this.setPaint(cx, fp, box, false); if (r) { fa = r.a * ts['fill-opacity'] * alpha; smask = r.smask; } }
      if (sp) { const r = this.setPaint(cx, sp, box, true); if (r) { sa = r.a * ts['stroke-opacity'] * alpha; smask = smask || r.smask; } }
      if (fa < 1 || sa < 1 || smask) cx.out.push(this.extgs(fa, sa, smask) + ' gs');
      if (sp) cx.out.push(`${num(sw)} w`);
      const tr = fp && sp ? 2 : sp ? 1 : 0;
      const ls = ts['letter-spacing'];
      cx.out.push(`BT /${font.name} ${num(fs)} Tf ${tr} Tr${ls ? ' ' + num(ls) + ' Tc' : ''} 1 0 0 -1 ${num(x)} ${num(y)} Tm [${parts.join('')}] TJ ET`);
      const deco = ts['text-decoration'] || '';
      if (fp && /underline|line-through/.test(deco)) {
        const w = this.layout.width(text, ts), k = fs / upm, th = Math.max(0.5, f.underlineThickness * k);
        if (/underline/.test(deco)) cx.out.push(`${num(x)} ${num(y - f.underlinePosition * k - th / 2)} ${num(w)} ${num(th)} re f`);
        if (/line-through/.test(deco)) cx.out.push(`${num(x)} ${num(y - f.xHeight * k * 0.55 - th / 2)} ${num(w)} ${num(th)} re f`);
      }
      cx.out.push('Q');
    }
  }

  finishFonts() {
    const pdf = this.pdf;
    let idx = 0;
    for (const [face, fo] of this.fontMap) {
      const font = face.font, upm = font.unitsPerEm, k = 1000 / upm;
      const gids = [...fo.gids.keys()].sort((a, b) => a - b);
      let tag = ''; for (let n = idx++ * 7919 + 17, i = 0; i < 6; i++) { tag += String.fromCharCode(65 + (n % 26)); n = Math.floor(n / 26) + i * 3 + 1; }
      const wname = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' }[Math.round(face.weight / 100) * 100] || 'Regular';
      const ps = `${tag}+${face.family.replace(/[^A-Za-z0-9]/g, '')}-${wname}${face.style !== 'normal' ? 'Italic' : ''}`;
      const desc = { Type: '/FontDescriptor', FontName: '/' + ps, Flags: 4 | (font.isItalic ? 64 : 0), ItalicAngle: font.italicAngle,
        Ascent: Math.round(font.ascent * k), Descent: -Math.round(font.descent * k), CapHeight: Math.round(font.capHeight * k), StemV: font.isBold ? 140 : 80,
        FontBBox: font.bbox.map(v => Math.round(v * k)) };
      let sub = 'CIDFontType2';
      if (font.isCFF) { desc.FontFile3 = pdf.add(new Stream({ Subtype: '/OpenType' }, font.data)); sub = 'CIDFontType0'; }
      else { const s = font.subset(gids); desc.FontFile2 = pdf.add(new Stream({ Length1: s.length }, s)); }
      const W = [];
      for (const g of gids) W.push(g, [Math.round(font.advance(g) * k * 10) / 10]);
      const cid = { Type: '/Font', Subtype: '/' + sub, BaseFont: '/' + ps, CIDSystemInfo: { Registry: new Raw('(Adobe)'), Ordering: new Raw('(Identity)'), Supplement: 0 },
        FontDescriptor: pdf.add(desc), DW: 1000, W };
      if (!font.isCFF) cid.CIDToGIDMap = '/Identity';
      const u16 = (cp) => cp > 0xffff ? ((((cp - 0x10000) >> 10) + 0xd800).toString(16).padStart(4, '0') + (((cp - 0x10000) & 1023) + 0xdc00).toString(16).padStart(4, '0')) : cp.toString(16).padStart(4, '0');
      let cm = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
      for (let i = 0; i < gids.length; i += 100) {
        const ch = gids.slice(i, i + 100);
        cm += `${ch.length} beginbfchar\n` + ch.map(g => `<${g.toString(16).padStart(4, '0')}> <${u16(fo.gids.get(g))}>`).join('\n') + '\nendbfchar\n';
      }
      cm += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend';
      pdf.set(fo.ref, { Type: '/Font', Subtype: '/Type0', BaseFont: '/' + ps, Encoding: '/Identity-H', DescendantFonts: [pdf.add(cid)], ToUnicode: pdf.add(new Stream({}, cm)) });
    }
  }
}
