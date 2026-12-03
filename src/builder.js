// Builder API: Canvas (drawing methods shared by Page, Layer and Group) and Page.
import { El, parseXML, sanitizeTree, namespaceIds } from './dom.js';
import { computeStyle, rootStyle, length } from './style.js';
import { toU8, toBase64 } from './util/bytes.js';
import { readFileBytes } from './font/registry.js';
import { sniff, parseJPEG, parsePNG } from './render/images.js';
import { fmt } from './layout.js';
import { drawTable } from './table.js';
import { bindTemplate } from './bind.js';
import { FolioDocError } from './options.js';
import { toText } from './data.js';

const imageError = (message) => new FolioDocError('image', message);

const ALIAS = { color: 'fill', size: 'font-size', font: 'font-family', weight: 'font-weight', align: 'text-align',
  anchor: 'text-anchor', dash: 'stroke-dasharray', lineWidth: 'stroke-width', radius: 'rx' };

function attrs(opts = {}, skip = []) {
  const out = {};
  for (let [k, v] of Object.entries(opts)) {
    if (v === undefined || v === null || v === false || skip.includes(k)) continue;
    if (k === 'bold') { if (v) out['font-weight'] = '700'; continue; }
    if (k === 'italic') { if (v) out['font-style'] = 'italic'; continue; }
    if (k === 'underline') { if (v) out['text-decoration'] = 'underline'; continue; }
    if (k === 'strike') { if (v) out['text-decoration'] = 'line-through'; continue; }
    k = ALIAS[k] ?? k;
    k = k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
    if (Array.isArray(v)) v = v.join(' ');
    out[k] = typeof v === 'number' ? fmt(v) : String(v);
  }
  return out;
}

export function toDataURI(src) {
  if (typeof src === 'string' && src.startsWith('data:')) return src;
  // External links are passed through untouched: the SVG renderer emits them
  // as <image href="..."> and the browser loads them, so a logo or photo can
  // be an external asset URL. (PDF export needs the actual bytes, so it still
  // requires an embedded data: URI — see loadImageBytes — and the builder's
  // asset gallery embeds a URL at ingest time for exactly that reason.)
  if (typeof src === 'string' && /^https?:\/\//i.test(src)) return src;
  const bytes = typeof src === 'string' ? readFileBytes(src) : toU8(src);
  const kind = sniff(bytes);
  if (!kind) throw new Error('Unrecognized image data (expected PNG, JPEG or SVG)');
  const mime = { png: 'image/png', jpeg: 'image/jpeg', svg: 'image/svg+xml' }[kind];
  return `data:${mime};base64,${toBase64(bytes)}`;
}
export function imageSize(src) {
  // A remote image cannot be sized without fetching it; callers that use a
  // URL must supply w and h (all bundled templates do).
  if (typeof src === 'string' && /^https?:\/\//i.test(src)) return null;
  let b;
  try {
    const bytes = typeof src === 'string' && src.startsWith('data:') ? null : (typeof src === 'string' ? readFileBytes(src) : toU8(src));
    // A broken data URI used to throw a raw browser DOMException ("Invalid
    // character") out of atob(); wrap it in a named error instead.
    b = bytes || toU8(Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), c => c.charCodeAt(0)));
  } catch (e) {
    if (e instanceof FolioDocError) throw e;
    throw imageError(`Cannot read image data (${e.message}) — check the data URI / file path`);
  }
  const k = sniff(b);
  if (k === 'jpeg') { const j = parseJPEG(b); return { w: j.width, h: j.height }; }
  if (k === 'png') { const p = parsePNG(b); return { w: p.width, h: p.height }; }
  return null;
}

/** Validate a link href scheme. javascript:/data:/vbscript: URIs are
 *  rejected (they execute in the viewer); http(s), mailto, ftp, relative
 *  URLs and #fragments are allowed. */
export function validateHref(href) {
  if (typeof href !== 'string' || !href) throw new FolioDocError('validation', `link href must be a non-empty string, got ${JSON.stringify(href)}`);
  if (/^\s*(javascript:|data:|vbscript:)/i.test(href)) {
    throw new FolioDocError('validation', `link href "${href.slice(0, 40)}" uses a forbidden scheme (javascript:/data:/vbscript:) — use http(s), mailto, a relative URL or a #fragment`);
  }
  return href;
}

function normStops(stops) {
  const n = stops.length;
  return stops.map((s, i) => {
    if (typeof s === 'string') return { offset: n > 1 ? i / (n - 1) : 0, color: s };
    if (Array.isArray(s)) return { offset: s[0], color: s[1], opacity: s[2] };
    return { offset: s.offset ?? (n > 1 ? i / (n - 1) : 0), color: s.color, opacity: s.opacity };
  });
}

export class Canvas {
  constructor(doc, page, target, chain) { this.doc = doc; this.page = page; this.el = target; this.chain = chain; }

  _add(tag, a, children = []) { const e = new El(tag, a, children); this.el.children.push(e); if (this.page && this.page._bump) this.page._bump(); return e; }
  /** Computed style of an element as if appended to this canvas. */
  _style(el) {
    let st = rootStyle();
    for (const a of this.chain) st = computeStyle(a, st, null);
    return computeStyle(el, st, null);
  }

  // ---- shapes ----------------------------------------------------------------------------------
  rect(x, y, w, h, o = {}) { return this._add('rect', { x: fmt(x), y: fmt(y), width: fmt(w), height: fmt(h), ...attrs(o) }); }
  circle(cx, cy, r, o = {}) { return this._add('circle', { cx: fmt(cx), cy: fmt(cy), r: fmt(r), ...attrs(o) }); }
  ellipse(cx, cy, rx, ry, o = {}) { return this._add('ellipse', { cx: fmt(cx), cy: fmt(cy), rx: fmt(rx), ry: fmt(ry), ...attrs(o) }); }
  line(x1, y1, x2, y2, o = {}) { return this._add('line', { x1: fmt(x1), y1: fmt(y1), x2: fmt(x2), y2: fmt(y2), stroke: '#000', ...attrs(o) }); }
  polyline(pts, o = {}) { return this._add('polyline', { points: pts.flat().join(' '), fill: 'none', ...attrs(o) }); }
  polygon(pts, o = {}) { return this._add('polygon', { points: pts.flat().join(' '), ...attrs(o) }); }
  path(d, o = {}) { return this._add('path', { d, ...attrs(o) }); }

  // ---- structure ---------------------------------------------------------------------------------
  group(o = {}) { const g = this._add('g', attrs(o)); return new Canvas(this.doc, this.page, g, [...this.chain, g]); }
  link(href, x, y, w, h) {
    validateHref(href);
    for (const [name, v] of [['x', x], ['y', y], ['w', w], ['h', h]]) if (!Number.isFinite(v)) throw new FolioDocError('validation', `link ${name} must be a finite number, got ${JSON.stringify(v)}`);
    const a = this._add('a', { href }); a.append(new El('rect', { x: fmt(x), y: fmt(y), width: fmt(w), height: fmt(h), fill: 'none' })); return a;
  }
  /** Insert raw SVG markup (optionally data-bound) scaled into the box x,y,width,height.
   *  Imported SVG is sanitised (no <script>, no on* attributes, no
   *  javascript: URIs) and its ids are namespaced per document, so two
   *  imports can never collide on an id like lg1. */
  svg(markup, { x = 0, y = 0, width, height, data } = {}) {
    const root = parseXML(data ? bindTemplate(markup, data) : markup);
    sanitizeTree(root);
    namespaceIds(root, this.doc._uid('imp'));
    const e = root.clone();
    e.tag = 'svg';
    e.attrs.x = fmt(x); e.attrs.y = fmt(y);
    if (width !== undefined) e.attrs.width = fmt(width);
    if (height !== undefined) e.attrs.height = fmt(height);
    delete e.attrs.xmlns; delete e.attrs['xmlns:xlink'];
    this.el.children.push(e);
    return e;
  }

  // ---- defs: gradients, patterns, clips -> return url(#id) -----------------------------------------
  // A caller-supplied id is namespaced per document (two
  // linearGradient(…, {id: 'lg1'}) calls used to emit two id="lg1" defs,
  // the second silently winning, and the PDF shading cache — keyed by id —
  // reused the first gradient). The returned url(#…) always uses the
  // namespaced id, so references stay correct.
  _defs() { return this.page.defs; }
  linearGradient(stops, { id, angle = 180, x1, y1, x2, y2, units, transform } = {}) {
    id = this.doc._uid(id || 'lg');
    const a = angle * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a);
    const g = new El('linearGradient', { id });
    if (x1 !== undefined || x2 !== undefined || y1 !== undefined || y2 !== undefined) {
      Object.assign(g.attrs, { x1: String(x1 ?? 0), y1: String(y1 ?? 0), x2: String(x2 ?? 1), y2: String(y2 ?? 0) });
    } else Object.assign(g.attrs, { x1: fmt(0.5 - dx / 2), y1: fmt(0.5 - dy / 2), x2: fmt(0.5 + dx / 2), y2: fmt(0.5 + dy / 2) });
    if (units) g.attrs.gradientUnits = units;
    if (transform) g.attrs.gradientTransform = transform;
    for (const s of normStops(stops)) g.children.push(new El('stop', { offset: fmt(s.offset), 'stop-color': s.color, ...(s.opacity !== undefined ? { 'stop-opacity': String(s.opacity) } : {}) }));
    this._defs().children.push(g);
    return `url(#${id})`;
  }
  radialGradient(stops, { id, cx = '50%', cy = '50%', r = '50%', fx, fy, units, transform } = {}) {
    id = this.doc._uid(id || 'rg');
    const g = new El('radialGradient', { id, cx: String(cx), cy: String(cy), r: String(r) });
    if (fx !== undefined) g.attrs.fx = String(fx);
    if (fy !== undefined) g.attrs.fy = String(fy);
    if (units) g.attrs.gradientUnits = units;
    if (transform) g.attrs.gradientTransform = transform;
    for (const s of normStops(stops)) g.children.push(new El('stop', { offset: fmt(s.offset), 'stop-color': s.color, ...(s.opacity !== undefined ? { 'stop-opacity': String(s.opacity) } : {}) }));
    this._defs().children.push(g);
    return `url(#${id})`;
  }
  /** Tiling pattern. `draw(canvas)` paints one tile of size w x h. */
  pattern(w, h, draw, { id, transform } = {}) {
    id = this.doc._uid(id || 'pt');
    const p = new El('pattern', { id, width: fmt(w), height: fmt(h), patternUnits: 'userSpaceOnUse' });
    if (transform) p.attrs.patternTransform = transform;
    this._defs().children.push(p);
    draw(new Canvas(this.doc, this.page, p, [...this.chain, p]));
    return `url(#${id})`;
  }
  clipPath(draw, { id } = {}) {
    id = this.doc._uid(id || 'cp');
    const c = new El('clipPath', { id });
    this._defs().children.push(c);
    draw(new Canvas(this.doc, this.page, c, [...this.chain, c]));
    return `url(#${id})`;
  }

  // ---- text ----------------------------------------------------------------------------------------
  /** Single line of text at baseline (x,y). opts.align: left|center|right; opts.baseline: top|middle|bottom|alphabetic. */
  text(str, x, y, o = {}) {
    const mode = this.doc?.docOptions?.validation ?? 'strict';
    const warn = (m) => this.doc?.warn?.(m);
    const { align, baseline, ...rest } = o;
    for (const [name, v] of [['x', x], ['y', y]]) if (!Number.isFinite(v)) throw new FolioDocError('validation', `text ${name} must be a finite number, got ${JSON.stringify(v)}`);
    // align 'justify' used to silently map to text-anchor 'start', and any
    // other invalid value silently became 'start' too. Validate instead.
    const anchors = { left: 'start', center: 'middle', right: 'end', start: 'start', middle: 'middle', end: 'end' };
    if (align !== undefined && !(align in anchors)) throw new FolioDocError('validation', `text align must be one of ${Object.keys(anchors).join(', ')}, got ${JSON.stringify(align)} (single-line text cannot be justified)`);
    const baselines = { top: 'text-before-edge', middle: 'central', bottom: 'text-after-edge', alphabetic: 'alphabetic', hanging: 'hanging' };
    if (baseline !== undefined && !(baseline in baselines)) throw new FolioDocError('validation', `text baseline must be one of ${Object.keys(baselines).join(', ')}, got ${JSON.stringify(baseline)}`);
    const a = { x: fmt(x), y: fmt(y), ...attrs(rest, ['align']) };
    if (align) a['text-anchor'] = anchors[align];
    if (baseline) a['dominant-baseline'] = baselines[baseline];
    return this._add('text', a, [toText(str, { what: 'text() content', mode, warn })]);
  }

  _textEl(content, o) {
    const mode = this.doc?.docOptions?.validation ?? 'strict';
    const warn = (m) => this.doc?.warn?.(m);
    // null/undefined/NaN content used to render as the words "null" /
    // "undefined" / "NaN" (via String(str)); coerce or throw instead.
    const clean = (v, what) => toText(v, { what, mode, warn });
    let body;
    if (typeof content === 'string') body = clean(content, 'textBlock content');
    else if (Array.isArray(content)) {
      body = content.map(r => typeof r === 'string' ? clean(r, 'textBlock content') : { ...r, text: clean(r?.text, 'textBlock run text') });
    } else body = clean(content, 'textBlock content');
    const { x = 0, y = 0, width, height, valign, align, ...rest } = o;
    const VALID_ALIGN = ['left', 'center', 'right', 'justify', 'start', 'end'];
    if (align !== undefined && !VALID_ALIGN.includes(align)) throw new FolioDocError('validation', `textBlock align must be one of ${VALID_ALIGN.join(', ')}, got ${JSON.stringify(align)}`);
    const a = { x: '0', y: '0', 'white-space': 'pre-line', ...attrs(rest) };
    if (width > 0) a['inline-size'] = fmt(width);
    if (align) a['text-align'] = align;
    const el = new El('text', a);
    for (const r of Array.isArray(body) ? body : [body]) {
      if (typeof r === 'string') el.children.push(r);
      else { const { text, ...ro } = r; el.children.push(new El('tspan', attrs(ro), [String(text)])); }
    }
    return { el, x, y, width, height, valign };
  }
  /** Measure wrapped text without drawing. Returns { width, height, lines }. */
  measureText(content, o = {}) {
    if (content === null || content === undefined) throw new FolioDocError('validation', `measureText content must be a string or an array of runs, got ${content === null ? 'null' : 'undefined'}`);
    const { el } = this._textEl(content, o);
    const r = this.doc.layout.layoutText(el, this._style(el), null);
    return { width: r.width, height: r.height, lines: r.lines };
  }
  /**
   * Wrapped text block. (x,y) is the TOP-left corner of the block, `width` the wrap width. Optional `height` +
   * `valign` (top|middle|bottom) position the text inside a box — `height` is a MINIMUM: text taller than the
   * box is not clipped, it overflows (and a warning is recorded when valign would push it above the box).
   * `content` may be a string (\n = line break) or an array of runs: ['plain ', {text:'bold', bold:true}].
   * Returns { el, x, y, width, height, bottom, lines, page, pages }.
   *
   * Pagination: with pagination 'auto' (the default) a block that runs past the page bottom is split at a
   * line boundary and continues on fresh page(s); `page` is the last page used. With pagination 'off' the
   * overflow is governed by onOverflow: 'error' throws a FolioDocError, 'warn' renders what fits on this
   * page and marks the document overflowed, 'clip' renders it (the old behaviour, now explicit). A single
   * unbreakable element taller than a page is governed by onOverflow even with pagination on.
   */
  textBlock(content, o = {}) {
    const { el, x, y, width, height, valign } = this._textEl(content, o);
    if (!(width > 0)) throw new FolioDocError('validation', `textBlock requires a positive width, got ${JSON.stringify(width)}`);
    // Documented size guard (P1-16): a single block past maxTextLength is
    // refused rather than producing a multi-MB SVG. Off by default.
    const maxLen = this.doc?.options?.maxTextLength;
    if (maxLen) {
      const len = typeof content === 'string' ? content.length : Array.isArray(content)
        ? content.reduce((a, r) => a + (typeof r === 'string' ? r.length : String(r?.text ?? '').length), 0) : 0;
      if (len > maxLen) throw new FolioDocError('validation', `textBlock content is ${len} characters, over the document's maxTextLength of ${maxLen}`);
    }
    const st = this._style(el);
    const r = this.doc.layout.layoutText(el, st, null);       // measured with first baseline at y=0
    let top = y;
    if (height !== undefined && valign) {
      top = y + (valign === 'middle' ? (height - r.height) / 2 : valign === 'bottom' ? height - r.height : 0);
      if (top < y) {
        // Text taller than its box with valign bottom/middle used to start
        // ABOVE the box (y=53.3 for a box at y=100) with no warning.
        this.doc?.warn?.(`textBlock at (${fmt(x)}, ${fmt(y)}) is ${fmt(r.height)}px tall in a ${height}px box; valign '${valign}' would push it above the box — clamped to the box top (height is a minimum)`);
        top = y;
      }
    } else if (height !== undefined && r.height > height) {
      this.doc?.warn?.(`textBlock at (${fmt(x)}, ${fmt(y)}) is ${fmt(r.height)}px tall in a ${height}px box; height is a minimum, the text overflows the box`);
    }
    const pageBottom = this.page ? this.page.box.bottom : Infinity;
    const bottom = top + r.height;
    const pagination = o.pagination ?? this.doc?.docOptions?.pagination ?? 'auto';
    if (bottom <= pageBottom + 0.01 || !this.page) {
      el.attrs.x = fmt(x); el.attrs.y = fmt(top - r.top);
      this.el.children.push(el);
      if (this.page && this.page._bump) this.page._bump();
      return { el, x, y: top, width, height: r.height, bottom, lines: r.lines, page: this.page, pages: 1 };
    }
    if (pagination === 'auto' && height === undefined && o.paginate !== false && r.lineInfo && r.lineInfo.length > 1) {
      return this._textBlockPaginated(el, r, { x, y: top, width });
    }
    // Pagination off (or a fixed-height box / a block that fits on no
    // single page): governed by onOverflow.
    if (this.doc?._overflowAction) this.doc._overflowAction(`Text block at (${fmt(x)}, ${fmt(y)})`, `needs ${fmt(bottom)}px, the page ends at ${fmt(pageBottom)}px`);
    el.attrs.x = fmt(x); el.attrs.y = fmt(top - r.top);
    this.el.children.push(el);
    if (this.page && this.page._bump) this.page._bump();
    return { el, x, y: top, width, height: r.height, bottom, lines: r.lines, page: this.page, pages: 1, truncated: this.doc?.overflowed };
  }

  /** Split a measured block across pages at line boundaries. `r` is the
   *  layout result measured with first baseline at y=0. Chunk <text>
   *  elements carry pre-resolved tspans (data-pre-resolved), so the export
   *  resolver does not re-wrap them. */
  _textBlockPaginated(el, r, { x, y, width }) {
    const lines = r.lineInfo.map((info, i) => ({ ...info, runs: r.runs.filter(run => run.y === info.baseline) }));
    const usable = (page) => page.box.height;
    const firstAvail = this.page.box.bottom - y;
    const chunks = [];
    let idx = 0, avail = firstAvail, chunkTop = y, page = this.page;
    const lineH = (ln) => ln.above + ln.below;
    while (idx < lines.length) {
      const take = [];
      let used = 0;
      while (idx < lines.length && used + lineH(lines[idx]) <= avail + 0.01) { take.push(lines[idx]); used += lineH(lines[idx]); idx++; }
      if (!take.length) {
        if (page === this.page && chunks.length === 0) {
          // Not even one line fits in the remaining space: move the whole
          // block to a fresh page rather than splitting mid-line.
          page = this.doc.addPage();
          avail = usable(page); chunkTop = page.box.y;
          continue;
        }
        // One line, even if taller than the page itself (unbreakable; the
        // over-tall check below governs it via onOverflow).
        take.push(lines[idx]); used = lineH(lines[idx]); idx++;
      }
      chunks.push({ lines: take, top: chunkTop, page, height: used });
      if (idx < lines.length) {
        page = this.doc.addPage();
        avail = usable(page); chunkTop = page.box.y;
      }
    }
    // A single line taller than a whole page is unbreakable: onOverflow governs.
    const overTall = chunks.some(c => c.lines.some(ln => lineH(ln) > usable(c.page) + 0.01));
    if (overTall && this.doc?._overflowAction) {
      this.doc._overflowAction(`Text block at (${fmt(x)}, ${fmt(y)})`, 'a single line is taller than the page');
    }
    let firstEl = null, lastPage = this.page, lastBottom = y;
    for (const c of chunks) {
      const ce = new El('text', { ...el.attrs, 'data-pre-resolved': 'true' });
      delete ce.attrs['inline-size']; delete ce.attrs.x; delete ce.attrs.y;
      ce.attrs['text-anchor'] = 'start';
      let off = 0;
      for (const ln of c.lines) {
        for (const run of ln.runs) {
          const t = new El('tspan', run.src ? { ...run.src.attrs } : {});
          for (const k of ['x', 'y', 'dx', 'dy', 'inline-size', 'text-anchor', 'dominant-baseline', 'text-align', 'rotate', 'textLength', 'lengthAdjust']) delete t.attrs[k];
          t.attrs.x = fmt(run.x); t.attrs.y = fmt(c.top + off + ln.above);
          if (run.ws) t.attrs['word-spacing'] = fmt(run.ws);
          if (run.face) {
            t.attrs['font-family'] = `'${run.face.family}'`;
            t.attrs['font-weight'] = String(run.face.weight);
            t.attrs['font-style'] = run.face.style;
          }
          t.children = [run.text];
          ce.children.push(t);
        }
        off += lineH(ln);
      }
      c.page.el.children.push(ce);
      if (c.page._bump) c.page._bump();
      if (!firstEl) firstEl = ce;
      lastPage = c.page; lastBottom = c.top + c.height;
    }
    return { el: firstEl, x, y, width, height: r.height, bottom: lastBottom, lines: r.lines, page: lastPage, pages: chunks.length };
  }

  // ---- images --------------------------------------------------------------------------------------
  /** Place an image (PNG/JPEG bytes, data URI or file path). fit: contain | cover | fill. clip: 'circle' | radius number. */
  image(src, x, y, w, h, { fit = 'contain', clip, ...o } = {}) {
    for (const [name, v] of [['x', x], ['y', y]]) if (!Number.isFinite(v)) throw new FolioDocError('validation', `image ${name} must be a finite number, got ${JSON.stringify(v)}`);
    if (w !== undefined && !(Number.isFinite(w) && w > 0)) throw new FolioDocError('validation', `image width must be a positive number, got ${JSON.stringify(w)}`);
    if (h !== undefined && !(Number.isFinite(h) && h > 0)) throw new FolioDocError('validation', `image height must be a positive number, got ${JSON.stringify(h)}`);
    const href = toDataURI(src);
    if (w === undefined || h === undefined) {
      const s = imageSize(href);
      if (s) { if (w === undefined && h === undefined) { w = s.w; h = s.h; } else if (h === undefined) h = w * s.h / s.w; else w = h * s.w / s.h; }
      // A remote URL or an SVG data URI has no measurable size, and the old
      // code emitted width="NaN" height="NaN". Require explicit dimensions.
      else throw imageError('image() requires explicit w and h when the image size cannot be measured (remote URL or SVG source) — pass both dimensions');
    }
    const a = { x: fmt(x), y: fmt(y), width: fmt(w), height: fmt(h), href,
      preserveAspectRatio: fit === 'cover' ? 'xMidYMid slice' : fit === 'fill' ? 'none' : 'xMidYMid meet', ...attrs(o) };
    if (clip) {
      const id = this.doc._uid('cp'), c = new El('clipPath', { id });
      if (clip === 'circle') c.children.push(new El('circle', { cx: fmt(x + w / 2), cy: fmt(y + h / 2), r: fmt(Math.min(w, h) / 2) }));
      else c.children.push(new El('rect', { x: fmt(x), y: fmt(y), width: fmt(w), height: fmt(h), rx: fmt(clip), ry: fmt(clip) }));
      this._defs().children.push(c);
      a['clip-path'] = `url(#${id})`;
    }
    return this._add('image', a);
  }

  table(opts) { return drawTable(this, opts); }
}

export class Layer extends Canvas {
  constructor(doc, page, el, chain, name, order) { super(doc, page, el, chain); this.name = name; this.order = order; }
}

export class Page extends Canvas {
  constructor(doc, { width, height, margin, background, root } = {}) {
    const d = doc.defaults;
    const r = root || new El('svg', { xmlns: 'http://www.w3.org/2000/svg', width: fmt(width), height: fmt(height), viewBox: `0 0 ${fmt(width)} ${fmt(height)}`,
      'font-family': d.fontFamily, 'font-size': fmt(d.fontSize), fill: d.color, 'line-height': String(d.lineHeight) });
    super(doc, null, r, [r]);
    this.page = this;
    this.root = r; this.imported = !!root;
    this.width = width ?? parseFloat(r.attrs.width) ?? 0; this.height = height ?? parseFloat(r.attrs.height) ?? 0;
    this.margin = margin;
    this.defs = new El('defs');
    this.layers = [];
    /** Mutation counter: Folio caches the resolved tree per page and
     *  reuses it while the version is unchanged (P1-16). */
    this._version = 0;
    if (!root) {
      r.children.push(this.defs);
      this.main = new Layer(doc, this, new El('g', { 'data-layer': 'main' }), [r], 'main', 0);
      r.children.push(this.main.el);
      this.layers.push(this.main);
      this.el = this.main.el; this.chain = [r, this.main.el]; // Page draws into its main layer
      if (background) this.background(background);
    } else {
      r.children.unshift(this.defs);
    }
  }
  /** The printable area inside the margins. */
  get box() { const m = this.margin; return { x: m.left, y: m.top, width: this.width - m.left - m.right, height: this.height - m.top - m.bottom, right: this.width - m.right, bottom: this.height - m.bottom }; }
  /** Bump the mutation counter (invalidates Folio's resolved-tree cache). */
  _bump() { this._version++; }
  /** Full-page background (color, gradient url, or pattern url) on the lowest layer. */
  background(fill) {
    let l = this.layers.find(x => x.name === 'background');
    if (!l) l = this.layer('background', { order: -1000 });
    l.el.children.length = 0;
    l.rect(0, 0, this.width, this.height, { fill });
    this._bump();
    return this;
  }
  /** Create a named layer (a <g>). Layers are stacked by `order` (default: creation order after main). */
  layer(name, { order, ...o } = {}) {
    const g = new El('g', { 'data-layer': name, ...attrs(o) });
    this.root.children.push(g);
    const l = new Layer(this.doc, this, g, [this.root, g], name, order ?? this.layers.length);
    this.layers.push(l);
    this._bump();
    return l;
  }
  getLayer(name) { return this.layers.find(l => l.name === name); }
  /** Root element with layers sorted by order (stable). */
  tree() {
    if (this.imported) return this.root;
    const t = new El('svg', { ...this.root.attrs });
    const nonLayers = this.root.children.filter(c => !(c instanceof El && c.attrs['data-layer'] !== undefined));
    const sorted = this.layers.map((l, i) => ({ l, i })).sort((a, b) => a.l.order - b.l.order || a.i - b.i).map(x => x.l.el);
    t.children = [...nonLayers, ...sorted];
    return t;
  }
}
