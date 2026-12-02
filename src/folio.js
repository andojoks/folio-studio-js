// Folio: the document class. Build pages with the builder API (or import SVG templates),
// register fonts, then export to SVG (one per page) or a single PDF.
import { FontRegistry } from './font/registry.js';
import { TextLayout, resolveTree } from './layout.js';
import { StyleSheet, rootStyle, length } from './style.js';
import { parseXML } from './dom.js';
import { Page } from './builder.js';
import { PDFRenderer } from './render/pdf.js';
import { exportSVG } from './render/svg.js';
import { bindTemplate } from './bind.js';
import { nodeModule } from './util/bytes.js';
import { templates } from '../templates/index.js';

const mm = (v) => v * 96 / 25.4;
/** Page sizes in CSS px (96 dpi). A4 = 793.7 x 1122.5. */
export const SIZES = {
  A0: [mm(841), mm(1189)], A1: [mm(594), mm(841)], A2: [mm(420), mm(594)], A3: [mm(297), mm(420)], A4: [mm(210), mm(297)],
  A5: [mm(148), mm(210)], A6: [mm(105), mm(148)], B4: [mm(250), mm(353)], B5: [mm(176), mm(250)],
  Letter: [816, 1056], Legal: [816, 1344], Tabloid: [1056, 1632], Executive: [696, 1008],
  Card: [336, 192], ID: [324, 204]
};

function normMargin(m = 48) {
  if (typeof m === 'number') return { top: m, right: m, bottom: m, left: m };
  if (Array.isArray(m)) return m.length === 2 ? { top: m[0], right: m[1], bottom: m[0], left: m[1] } : { top: m[0], right: m[1], bottom: m[2], left: m[3] };
  return { top: 0, right: 0, bottom: 0, left: 0, ...m };
}

// Sequence number for Folio documents in this runtime. Gradient / pattern /
// clip ids must be unique across documents, not just within one: the Library
// shows several SVGs on one page (main preview + thumbnails), and the browser
// resolves url(#id) to the first definition in the document — so two docs
// both defining lg1 made every header pick up the first doc's gradient
// (the certificate's gold) instead of its own theme colours.
let docSeq = 0;

export class Folio {
  /**
   * @param {object} [o]
   * @param {string|number[]|{width,height}} [o.size='A4']  Named size, [w,h] in px, or {width,height}
   * @param {'portrait'|'landscape'} [o.orientation]
   * @param {number|number[]|object} [o.margin=48]
   * @param {string} [o.background]            Default page background (color / url(#..))
   * @param {object} [o.defaults]              { fontFamily, fontSize, color, lineHeight } inherited by all text
   * @param {boolean} [o.kerning=true]
   * @param {boolean} [o.defaultFonts]         Register the bundled fonts (Node only)
   * @param {string} [o.title|author|subject|keywords]  PDF metadata
   */
  constructor(o = {}) {
    this.options = o;
    this.fonts = o.fontRegistry || new FontRegistry();   // pass a shared registry to avoid re-parsing fonts per document
    this.layout = new TextLayout(this.fonts, { kerning: o.kerning !== false });
    this.defaults = { fontFamily: 'sans-serif', fontSize: 14, color: '#1a1a1a', lineHeight: 1.35, ...(o.defaults || {}) };
    this.info = { title: o.title, author: o.author, subject: o.subject, keywords: o.keywords, creator: o.creator };
    this.pages = [];
    this._id = 0;
    this._docId = ++docSeq;
    if (o.defaultFonts && !this.fonts.faces.length) this.useDefaultFonts();
  }
  static get sizes() { return SIZES; }
  static mm(v) { return mm(v); }
  static cm(v) { return mm(v * 10); }
  static inch(v) { return v * 96; }
  static pt(v) { return v * 96 / 72; }

  _uid(p) { return `${p}${this._docId}-${++this._id}`; }

  // ---- fonts ------------------------------------------------------------------------------------
  /** Register one font file. `source`: file path (Node), Uint8Array, ArrayBuffer or Buffer. */
  addFont(family, source, { weight, style } = {}) { this.fonts.add(family, source, { weight, style }); return this; }
  /** Register a family from several files: { regular, bold, italic, boldItalic, light, medium, semibold, black }. */
  addFontFamily(family, files) {
    const map = { thin: [100], extralight: [200], light: [300], regular: [400], medium: [500], semibold: [600], bold: [700], extrabold: [800], black: [900],
      italic: [400, 'italic'], lightItalic: [300, 'italic'], mediumItalic: [500, 'italic'], boldItalic: [700, 'italic'], blackItalic: [900, 'italic'] };
    for (const [k, src] of Object.entries(files)) {
      if (!map[k]) throw new Error(`Unknown font slot "${k}"`);
      this.fonts.add(family, src, { weight: map[k][0], style: map[k][1] || 'normal' });
    }
    return this;
  }
  /** Map a generic CSS family name (serif, sans-serif, cursive, monospace...) to a registered family. */
  fontAlias(generic, family) { this.fonts.alias(generic, family); return this; }
  /** Register the bundled OFL fonts: Lora, Poppins, Playfair Display, Cinzel, Great Vibes, Pinyon Script. */
  useDefaultFonts() {
    const url = nodeModule('url'), path = nodeModule('path');
    let f;
    if (url && path) { const dir = path.dirname(url.fileURLToPath(import.meta.url)) + '/../fonts/'; f = (n) => dir + n; }
    else if (Folio.bundledFonts) f = (n) => { if (!Folio.bundledFonts[n]) throw new Error('Missing bundled font ' + n); return Folio.bundledFonts[n]; };
    else throw new Error('In browsers call `await Folio.loadBundledFonts(baseUrl)` before useDefaultFonts(), or register your own fonts with addFont().');
    this.addFontFamily('Lora', { regular: f('Lora-Regular.ttf'), bold: f('Lora-Bold.ttf'), italic: f('Lora-Italic.ttf'), boldItalic: f('Lora-BoldItalic.ttf') });
    this.addFontFamily('Poppins', { light: f('Poppins-Light.ttf'), regular: f('Poppins-Regular.ttf'), medium: f('Poppins-Medium.ttf'), bold: f('Poppins-Bold.ttf'), italic: f('Poppins-Italic.ttf') });
    this.addFontFamily('Playfair Display', { regular: f('PlayfairDisplay-Regular.ttf'), bold: f('PlayfairDisplay-Bold.ttf'), italic: f('PlayfairDisplay-Italic.ttf') });
    this.addFontFamily('Cinzel', { regular: f('Cinzel-Regular.ttf'), bold: f('Cinzel-Bold.ttf') });
    this.addFont('Great Vibes', f('GreatVibes-Regular.ttf'));
    this.addFont('Pinyon Script', f('PinyonScript-Regular.ttf'));
    for (const [g, fam] of [['serif', 'Lora'], ['sans-serif', 'Poppins'], ['system-ui', 'Poppins'], ['cursive', 'Great Vibes'], ['monospace', 'Poppins']]) this.fontAlias(g, fam);
    if (this.defaults.fontFamily === 'sans-serif') this.defaults.fontFamily = 'Poppins, sans-serif';
    return this;
  }

  /** Browser helper: fetch the bundled font files from `baseUrl` (a folder URL) so useDefaultFonts() works. */
  static async loadBundledFonts(baseUrl) {
    const names = ['Lora-Regular', 'Lora-Bold', 'Lora-Italic', 'Lora-BoldItalic', 'Poppins-Light', 'Poppins-Regular', 'Poppins-Medium', 'Poppins-Bold', 'Poppins-Italic',
      'PlayfairDisplay-Regular', 'PlayfairDisplay-Bold', 'PlayfairDisplay-Italic', 'Cinzel-Regular', 'Cinzel-Bold', 'GreatVibes-Regular', 'PinyonScript-Regular'].map(n => n + '.ttf');
    const out = {};
    await Promise.all(names.map(async (n) => { const r = await fetch(baseUrl.replace(/\/?$/, '/') + n); if (!r.ok) throw new Error('Cannot load font ' + n); out[n] = new Uint8Array(await r.arrayBuffer()); }));
    Folio.bundledFonts = out;
    return out;
  }

  // ---- pages --------------------------------------------------------------------------------------
  /** Add a blank page. Options override the document-level size/orientation/margin/background. */
  addPage(o = {}) {
    const opt = { ...this.options, ...o };
    let size = opt.size ?? 'A4', w, h;
    if (typeof size === 'string') { if (!SIZES[size]) throw new Error(`Unknown page size "${size}". Known: ${Object.keys(SIZES).join(', ')}`); [w, h] = SIZES[size]; }
    else if (Array.isArray(size)) [w, h] = size;
    else ({ width: w, height: h } = size);
    if (opt.orientation === 'landscape' && w < h) [w, h] = [h, w];
    if (opt.orientation === 'portrait' && w > h) [w, h] = [h, w];
    const page = new Page(this, { width: w, height: h, margin: normMargin(opt.margin), background: opt.background });
    this.pages.push(page);
    return page;
  }
  /** Add a page from SVG markup. With `data`, {{placeholders}} / {{#each}} / {{#if}} blocks are filled in first. */
  addSVGPage(svg, data) {
    const root = parseXML(data ? bindTemplate(svg, data) : svg);
    if (root.tag !== 'svg') throw new Error('Root element must be <svg>');
    const vb = root.attrs.viewBox ? root.attrs.viewBox.trim().split(/[\s,]+/).map(Number) : null;
    const width = root.attrs.width ? length(root.attrs.width, { percentOf: vb ? vb[2] : 794 }) : vb ? vb[2] : 794;
    const height = root.attrs.height ? length(root.attrs.height, { percentOf: vb ? vb[3] : 1123 }) : vb ? vb[3] : 1123;
    root.attrs.xmlns = 'http://www.w3.org/2000/svg';
    const page = new Page(this, { width, height, margin: normMargin(this.options.margin), root });
    this.pages.push(page);
    return page;
  }
  static fromSVG(svg, data, options = {}) { const d = new Folio(options); d.addSVGPage(svg, data); return d; }
  page(i) { return this.pages[i]; }
  eachPage(fn) { this.pages.forEach((p, i) => fn(p, i, this.pages.length)); return this; }
  /** Measure wrapped text with the document's fonts (no page needed). */
  measureText(text, o = {}) { const p = this.pages[0] || this.addPage(); return p.measureText(text, o); }

  // ---- export ---------------------------------------------------------------------------------------
  _resolved(page) {
    const tree = page.tree();
    return resolveTree(tree, rootStyle(), new StyleSheet(tree), this.layout);
  }
  /**
   * Export one page as an SVG string.
   * @param {number} [index=0]
   * @param {{textMode?:'path'|'text', embedFonts?:boolean, pretty?:boolean}} [o]
   *   textMode 'path' (default): text becomes outlines, identical in every viewer.
   *   textMode 'text': live <text> with the used fonts embedded (selectable, editable, larger file).
   */
  toSVG(index = 0, o = {}) {
    const page = this.pages[index];
    if (!page) throw new Error(`No page ${index}`);
    return exportSVG(this._resolved(page), { fonts: this.fonts, layout: this.layout, ...o });
  }
  toSVGs(o = {}) { return this.pages.map((_, i) => this.toSVG(i, o)); }
  /** Export all pages as one PDF (Uint8Array). Fonts are embedded as subsets. */
  toPDF(o = {}) {
    if (!this.pages.length) throw new Error('Document has no pages');
    const r = new PDFRenderer({ fonts: this.fonts, layout: this.layout, info: { ...this.info, ...o } });
    return r.render(this.pages.map(p => this._resolved(p)));
  }
  /** Node: write the PDF to disk. */
  async savePDF(path, o) { const fs = await import('node:fs/promises'); await fs.writeFile(path, this.toPDF(o)); return path; }
  /** Node: write SVGs. Single page -> `path`; several -> `name-1.svg`, `name-2.svg`... */
  async saveSVG(path, o) {
    const fs = await import('node:fs/promises');
    const out = [];
    for (let i = 0; i < this.pages.length; i++) {
      const p = this.pages.length === 1 ? path : path.replace(/(\.svg)?$/, `-${i + 1}.svg`);
      await fs.writeFile(p, this.toSVG(i, o)); out.push(p);
    }
    return out;
  }

  // ---- templates ------------------------------------------------------------------------------------
  /** Register (or override) a template: { title, description, sample, size?, render(doc, data, options) }. */
  static registerTemplate(name, def) { templates[name] = def; }
  static get templates() { return Object.entries(templates).map(([name, t]) => ({ name, title: t.title, description: t.description })); }
  static template(name) { if (!templates[name]) throw new Error(`Unknown template "${name}". Available: ${Object.keys(templates).join(', ')}`); return templates[name]; }
  /**
   * Render a library template to a new document.
   * @param {string} name   e.g. 'certificate', 'letter', 'report-card', 'transcript', 'invoice'
   * @param {object} [data] Overrides merged over the template's sample data
   * @param {object} [options] Folio constructor options (size, margin, title...) plus template options (theme, ...)
   */
  static fromTemplate(name, data = {}, options = {}) {
    const t = Folio.template(name);
    const doc = new Folio({ ...(t.docOptions || {}), defaultFonts: options.fonts !== false, ...options });
    t.render(doc, { ...t.sample, ...data }, options);
    return doc;
  }
}
export default Folio;
