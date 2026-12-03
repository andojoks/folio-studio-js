// Designer document model + the renderer that turns a declarative project
// spec into a Folio document. The JS engine owns this model (it is the
// same model the builder's js/model.js buildDoc and PHP Spec::buildDoc
// implement — all three agree on element types, field names and defaults).
//
// A project is a plain object:
//   { name, width, height, pages: [
//     { id, background: { type: 'solid', color: '#fff' }, elements: [
//       { id, type: 'rect', x, y, w, h, fill, stroke, ... } ] } ],
//     data: {...}, fonts: [], preset: 'strict', docOptions: {} }
//
// Element types: rect, ellipse, line, polygon, path, text, image, table.
// Text/image/table content may use {{path | filter}} bindings against
// `data` (same dialect as Folio SVG templates).
import { Folio } from './folio.js';
import { FILTERS } from './bind.js';
import { fmt } from './layout.js';
import { resolveDocOptions, FolioDocError } from './options.js';

export const PAGE_PRESETS = {
  A4: [793.7, 1122.5], 'A4 landscape': [1122.5, 793.7], A5: [559.4, 793.7],
  A6: [396.9, 559.4], Letter: [816, 1056], 'Letter landscape': [1056, 816],
  'ID card': [324, 204], 'Business card': [336, 192], 'Square 1080': [1080, 1080],
  'Slide 16:9': [1280, 720]
};

const NAMES = {
  rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', polygon: 'Polygon',
  path: 'Path', text: 'Text', image: 'Image', table: 'Table'
};

export const solid = (color) => ({ type: 'solid', color });

export function getPath(data, path) {
  let cur = data;
  for (const m of String(path).matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
    if (cur == null) return undefined;
    cur = cur[m[1] ?? m[2]];
  }
  return cur;
}

/** {{path | filter arg}} substitution (same dialect as Folio SVG templates). */
export function bindText(str, data) {
  return String(str).replace(/\{\{\s*([^}|]+?)\s*(?:\|\s*([^}]+?))?\s*\}\}/g, (m, p, f) => {
    let v = getPath(data, p.trim());
    if (f) for (const part of f.split('|')) { const [n, ...a] = part.trim().split(/\s+/); if (FILTERS[n]) v = FILTERS[n](v ?? '', ...a); }
    return v == null ? '' : String(v);
  });
}

const DEFAULTS = {
  rect: () => ({ w: 220, h: 130, fill: solid('#4f46e5'), stroke: null, radius: 0 }),
  ellipse: () => ({ w: 160, h: 160, fill: solid('#f59e0b'), stroke: null }),
  line: () => ({ w: 240, h: 0, fill: null, stroke: { color: '#111827', width: 3, dash: '' } }),
  polygon: () => ({ w: 160, h: 160, fill: solid('#10b981'), stroke: null, sides: 5, inner: 1 }),
  path: () => ({ w: 120, h: 120, d: '', ow: 120, oh: 120, fill: solid('#111827'), stroke: null }),
  text: () => ({
    w: 320, h: 40, autoH: true, fill: solid('#111827'),
    text: { content: 'Your text here', font: 'Poppins', size: 26, weight: 400, italic: false, align: 'left', lineHeight: 1.3, letterSpacing: 0, transform: 'none', underline: false, valign: 'top' }
  }),
  image: () => ({ w: 240, h: 180, src: null, fit: 'contain', clip: 0 }),
  table: () => ({
    w: 480, h: 120,
    columns: [
      { key: 'a', title: 'Item', width: '2*', align: 'left' },
      { key: 'b', title: 'Qty', width: '60', align: 'center' },
      { key: 'c', title: 'Price', width: '80', align: 'right' }
    ],
    rows: [{ a: 'First item', b: '2', c: '$10.00' }, { a: 'Second item', b: '1', c: '$24.50' }],
    rowsKey: '', font: 'Poppins', fontSize: 11, color: '#111827',
    headerFill: '#1e293b', headerColor: '#ffffff', zebra: '#f3f4f6', border: '#e5e7eb', padding: 7
  })
};

export function newElement(type, over = {}) {
  const base = (DEFAULTS[type] || (() => {}))();
  // Merge a nested `text` override instead of replacing the whole text
  // object, so callers can pass just { content, size } and keep the rest.
  const text = base.text && over.text ? { ...base.text, ...over.text } : undefined;
  return { id: uid(), type, name: NAMES[type] ?? type, x: 80, y: 80, rotate: 0, opacity: 1, locked: false, hidden: false, ...base, ...over, ...(text ? { text } : {}) };
}

export const newPage = (bg = '#ffffff') => ({ id: uid(), background: solid(bg), elements: [] });

export function newProject(w = 793.7, h = 1122.5, over = {}) {
  return {
    name: 'Untitled design', width: w, height: h, pages: [newPage()],
    data: { name: 'Ada Lovelace', title: 'Mathematician' }, fonts: [],
    preset: 'strict', docOptions: {}, ...over
  };
}

export function uid() {
  return Math.random().toString(36).slice(2, 9);
}

export function clone(o) {
  return JSON.parse(JSON.stringify(o) ?? 'null');
}

export function polyPoints(x, y, w, h, n, inner) {
  const cx = x + w / 2, cy = y + h / 2, star = inner < 0.999, N = star ? n * 2 : n, pts = [];
  for (let i = 0; i < N; i++) {
    const a = -Math.PI / 2 + 2 * Math.PI * i / N, r = star && i % 2 ? inner : 1;
    pts.push([+(cx + w / 2 * r * Math.cos(a)).toFixed(2), +(cy + h / 2 * r * Math.sin(a)).toFixed(2)]);
  }
  return pts;
}

export const dashArr = (d) => String(d || '').split(/[\s,]+/).map(Number).filter(n => n > 0);

/** Replay one captured pattern-tile shape onto the tile canvas. */
function drawTileItem(t, item) {
  const a = item.attrs || {};
  const fill = a.fill && a.fill !== 'none' ? a.fill : 'none';
  const stroke = a.stroke && a.stroke !== 'none' ? a.stroke : undefined;
  const sw = a['stroke-width'] !== undefined ? +a['stroke-width'] : undefined;
  const so = a['stroke-opacity'] !== undefined ? +a['stroke-opacity'] : undefined;
  const o = { fill, ...(stroke ? { stroke } : {}), ...(sw !== undefined ? { strokeWidth: sw } : {}), ...(so !== undefined ? { strokeOpacity: so } : {}) };
  switch (item.tag) {
    case 'path': t.path(a.d || '', o); break;
    case 'rect': t.rect(+a.x || 0, +a.y || 0, +a.width || 0, +a.height || 0, o); break;
    case 'circle': t.circle(+a.cx || 0, +a.cy || 0, +a.r || 0, o); break;
    case 'ellipse': t.ellipse(+a.cx || 0, +a.cy || 0, +a.rx || 0, +a.ry || 0, o); break;
    case 'polygon': {
      const raw = String(a.points || '').trim().split(/[\s,]+/).map(Number).filter(n => Number.isFinite(n));
      const pts = [];
      for (let i = 0; i + 1 < raw.length; i += 2) pts.push([raw[i], raw[i + 1]]);
      t.polygon(pts, o); break;
    }
    case 'line': t.line(+a.x1 || 0, +a.y1 || 0, +a.x2 || 0, +a.y2 || 0, { stroke: stroke || '#000', strokeWidth: sw || 1 }); break;
    default: break;
  }
}

export function paintOf(c, pt) {
  if (!pt) return 'none';
  if (pt.type === 'solid') return pt.color;
  if (pt.type === 'pattern') {
    return c.pattern(pt.w, pt.h, (t) => { for (const item of pt.items || []) drawTileItem(t, item); });
  }
  const stops = pt.stops.map(s => [s.o, s.c, s.a ?? 1]);
  if (pt.type === 'linear') return c.linearGradient(stops, { angle: pt.angle ?? 180 });
  if (pt.type === 'radial') {
    const o = {};
    if (pt.cx !== undefined) o.cx = pt.cx;
    if (pt.cy !== undefined) o.cy = pt.cy;
    if (pt.r !== undefined) o.r = pt.r;
    return c.radialGradient(stops, o);
  }
  return pt.color || 'none';
}

/**
 * Draw one element onto page `p`. Returns its measured {w,h}.
 * `pageHeight` (the project page height) bounds tables so they paginate
 * instead of running off the page.
 */
export function drawElement(p, e, data, raw = false, pageHeight = null) {
  const needG = e.rotate || e.opacity < 1;
  const g = needG ? p.group(e.opacity < 1 ? { opacity: e.opacity } : {}) : p;
  const st = e.stroke && e.stroke.width > 0
    ? { stroke: e.stroke.color, strokeWidth: e.stroke.width, dash: dashArr(e.stroke.dash).length ? dashArr(e.stroke.dash) : undefined }
    : {};
  const fill = () => paintOf(g, e.fill);
  let h = e.h;
  switch (e.type) {
    case 'rect': g.rect(e.x, e.y, e.w, e.h, { fill: fill(), radius: e.radius || undefined, ...st }); break;
    case 'ellipse': g.ellipse(e.x + e.w / 2, e.y + e.h / 2, e.w / 2, e.h / 2, { fill: fill(), ...st }); break;
    case 'line':
      g.line(e.x, e.y, e.x + e.w, e.y, { stroke: e.stroke?.color || '#000', strokeWidth: e.stroke?.width || 1, dash: dashArr(e.stroke?.dash).length ? dashArr(e.stroke.dash) : undefined, strokeLinecap: 'round' });
      h = 0; break;
    case 'polygon': {
      if (e.points) {
        const ig = g.group({ transform: `translate(${fmt(e.x)} ${fmt(e.y)}) scale(${fmt(e.w / (e.ow || e.w))} ${fmt(e.h / (e.oh || e.h))})` });
        ig.polygon(e.points, { fill: fill(), strokeLinejoin: 'round', ...st });
      } else g.polygon(polyPoints(e.x, e.y, e.w, e.h, Math.max(3, e.sides | 0), e.inner ?? 1), { fill: fill(), strokeLinejoin: 'round', ...st });
      break;
    }
    case 'path': {
      const ig = g.group({ transform: `translate(${fmt(e.x)} ${fmt(e.y)}) scale(${fmt(e.w / (e.ow || e.w))} ${fmt(e.h / (e.oh || e.h))})` });
      ig.path(e.d || '', { fill: fill(), ...st });
      break;
    }
    case 'text': {
      const t = e.text, content = raw ? t.content : bindText(t.content, data);
      const r = g.textBlock(content, {
        x: e.x, y: e.y, width: Math.max(8, e.w), height: e.autoH ? undefined : e.h, valign: e.autoH ? undefined : t.valign, align: t.align,
        font: t.font, size: t.size, weight: t.weight, italic: t.italic, color: fill(), lineHeight: t.lineHeight, letterSpacing: t.letterSpacing,
        textTransform: t.transform !== 'none' ? t.transform : undefined, underline: t.underline
      });
      h = e.autoH ? r.height : e.h; break;
    }
    case 'image': {
      let src = e.src;
      if (src && /^\{\{/.test(src)) src = raw ? null : bindText(src, data);
      if (src) g.image(src, e.x, e.y, e.w, e.h, { fit: e.fit, clip: e.clip === 'circle' ? 'circle' : (+e.clip > 0 ? +e.clip : undefined) });
      break;
    }
    case 'table': {
      const rows = e.rowsKey ? (getPath(data, e.rowsKey) || []) : e.rows;
      const r = g.table({
        x: e.x, y: e.y, width: e.w, rows: Array.isArray(rows) ? rows : [],
        columns: e.columns.map(c => ({ key: c.key, title: c.title, align: c.align, width: /^\d+(\.\d+)?$/.test(String(c.width)) ? +c.width : (c.width || '1*') })),
        font: e.font, fontSize: e.fontSize, color: e.color, padding: [e.padding, e.padding + 3],
        headerStyle: { fill: e.headerFill, color: e.headerColor }, zebra: e.zebra || undefined, border: e.border,
        ...(pageHeight ? { bottom: pageHeight } : {})
      });
      h = r.height; break;
    }
    default: break;
  }
  if (e.rotate) g.el.attrs.transform = `rotate(${e.rotate} ${+(e.x + e.w / 2).toFixed(2)} ${+(e.y + h / 2).toFixed(2)})`;
  return { w: e.w, h };
}

/** Validate a designer project shape. Throws a FolioDocError (code
 *  'project') when the shape cannot be rendered at all. */
export function validateProjectShape(project, what = 'Project') {
  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    throw new FolioDocError('project', `${what} must be a JSON object with a "pages" array`);
  }
  if (!Array.isArray(project.pages)) throw new FolioDocError('project', `${what} must have a "pages" array`);
  if (project.pages.length === 0) throw new FolioDocError('project', `${what} has no pages — a document needs at least one page`);
  project.pages.forEach((pg, i) => {
    if (!pg || typeof pg !== 'object' || !Array.isArray(pg.elements)) {
      throw new FolioDocError('project', `${what} page ${i + 1} must have an "elements" array`);
    }
  });
  return project;
}

const truthy = (v) => !(v === null || v === false || v === 0 || v === '' || (typeof v === 'number' && Number.isNaN(v)));

/** Validate the data values a project's text elements actually bind to.
 *  In strict mode a missing/null/NaN bound value — or a grade code that
 *  is not a letter grade — throws a FolioDocError naming the field;
 *  in lenient mode it is coerced to '' with a warning. A null bound only
 *  to an image (logo/photo/signature) is intentional — "no image" — and
 *  never throws. Returns the (possibly coerced) data object. */
function validateBoundData(P, data, options, warnings) {
  const textPaths = new Set(), imagePaths = new Set();
  const collect = (str, into) => {
    if (typeof str !== 'string') return;
    for (const m of str.matchAll(/\{\{\s*([^}|]+?)\s*(?:\|[^}]*)?\}\}/g)) into.add(m[1].trim());
  };
  for (const pg of P.pages) for (const e of pg.elements || []) {
    if (e.type === 'text') collect(e.text?.content, textPaths);
    if (e.type === 'image' && typeof e.src === 'string') collect(e.src, imagePaths);
    if (e.type === 'table' && e.rowsKey) textPaths.add(e.rowsKey);
  }
  const clean = clone(data);
  const setPath = (obj, path, value) => {
    const segs = [...path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)].map(m => m[1] ?? m[2]);
    let cur = obj;
    for (let i = 0; i < segs.length - 1; i++) { if (cur[segs[i]] == null) return; cur = cur[segs[i]]; }
    if (cur) cur[segs[segs.length - 1]] = value;
  };
  for (const path of textPaths) {
    if (imagePaths.has(path)) continue; // bound to an image slot: null is "no image"
    const v = getPath(clean, path);
    const bad = v === undefined || v === null || (typeof v === 'number' && Number.isNaN(v));
    const gradeBad = typeof v === 'string' && /grade/i.test(path.split('.').pop()) && !/^[A-F][+-]?$/.test(v.trim());
    if (bad || gradeBad) {
      const what = bad
        ? `Data field "{{${path}}}" is ${v === undefined ? 'missing' : v === null ? 'null' : 'NaN'}`
        : `Grade code "{{${path}}}" is "${v}" (expected a letter grade A–F)`;
      if (options.validation === 'strict') throw new FolioDocError('validation', `${what} (validation 'strict') — fix the data, or use the lenient preset`);
      warnings.push(`${what}; coerced to ""`);
      setPath(clean, path, '');
    }
  }
  return clean;
}

/**
 * Build a Folio document from a project. raw=true keeps {{placeholders}}
 * in text (for SVG template export). Returns { doc, measured, warnings,
 * overflowed, options }. `o.folioClass` (or an existing `o.doc`) supplies
 * the document class; by default this module's Folio import is used.
 * Pagination: with pagination 'auto', a text block that runs past the page
 * bottom splits at a line boundary onto fresh pages and a table splits
 * between rows (header repeated); with pagination 'off' an overflowing
 * element is governed by onOverflow.
 */
export function buildDoc(P, data = {}, o = {}) {
  validateProjectShape(P);
  // Only document-option keys reach resolveDocOptions; folioClass/doc/
  // defaultFonts/raw are buildDoc's own arguments, not options.
  const picked = {};
  for (const k of ['preset', 'pagination', 'onOverflow', 'validation', 'missingFont']) if (o[k] !== undefined) picked[k] = o[k];
  const options = resolveDocOptions(P, picked);
  const warnings = [];
  let overflowed = false;
  const cleanData = validateBoundData(P, data || {}, options, warnings);
  const FolioClass = o.folioClass || Folio;
  const doc = o.doc || new FolioClass({ size: [P.width, P.height], margin: 0, title: P.name, ...options });
  if (o.defaultFonts && !doc.fonts.faces.length) doc.useDefaultFonts();
  const measured = {};
  for (const pg of P.pages) {
    const p = doc.addPage();
    if (truthy(pg.background)) p.background(paintOf(p, pg.background));
    for (const e of pg.elements) {
      if (truthy(e.hidden)) continue;
      measured[e.id] = drawElement(p, e, cleanData, o.raw, P.height);
    }
  }
  // Warnings raised while drawing (lenient coercions, missing-font
  // fallbacks, overflows) live on the document; mirror them here.
  for (const w of doc.warnings) if (!warnings.includes(w)) warnings.push(w);
  overflowed = doc.overflowed;
  return { doc, measured, warnings, overflowed, options };
}

export const Spec = {
  PAGE_PRESETS, solid, getPath, bindText, newElement, newPage, newProject,
  uid, clone, polyPoints, dashArr, paintOf, drawElement, validateProjectShape, buildDoc
};
export default Spec;
