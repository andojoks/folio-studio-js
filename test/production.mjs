// Production-readiness tests for @andojoks/folio-studio-js 1.1.0 —
// one test per audit fix (P0/P1) plus the new document options/presets
// and auto-pagination. Run: npm test (smoke first, then this file).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  Folio, FontRegistry, bindTemplate, FILTERS, El, parseXML, serialize,
  toDataURI, imageSize, TextLayout, StyleSheet, computeStyle, exportSVG,
  PDFRenderer, drawTable, Spec, buildDoc, newProject, newElement,
  DOC_PRESETS, resolveDocOptions, FolioDocError
} from '../src/index.js';
import { parseJPEG, parsePNG } from '../src/render/images.js';
import * as idx from '../src/index.js';

const queue = [];
let passed = 0, failed = 0;
function test(name, fn) { queue.push([name, fn]); }
const throwsNamed = (fn, code, re) => assert.throws(fn, (e) => e instanceof FolioDocError && (!code || e.code === code) && (!re || re.test(e.message)));
const doc = (o = {}) => new Folio({ defaultFonts: true, ...o });
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const LONG = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(20);

// ---- document options / presets ---------------------------------------------------------
test('options: default preset is strict with the documented values', () => {
  assert.deepEqual(resolveDocOptions({}), { preset: 'strict', validation: 'strict', pagination: 'auto', onOverflow: 'error', missingFont: 'error' });
  assert.deepEqual(DOC_PRESETS.lenient, { validation: 'lenient', pagination: 'auto', onOverflow: 'warn', missingFont: 'warn' });
  assert.deepEqual(DOC_PRESETS['single-page'], { validation: 'strict', pagination: 'off', onOverflow: 'error', missingFont: 'error' });
  assert.deepEqual(DOC_PRESETS.draft, { validation: 'lenient', pagination: 'off', onOverflow: 'clip', missingFont: 'warn' });
});
test('options: explicit options override the preset; unknown preset/value throws a named error', () => {
  assert.equal(resolveDocOptions({}, { preset: 'draft', pagination: 'auto' }).pagination, 'auto');
  assert.equal(resolveDocOptions({ preset: 'lenient' }).validation, 'lenient');
  throwsNamed(() => resolveDocOptions({}, { preset: 'nope' }), 'validation', /Unknown document preset/);
  throwsNamed(() => resolveDocOptions({}, { pagination: 'sometimes' }), 'validation', /Invalid document option pagination/);
  throwsNamed(() => new Folio({ preset: 'nope' }), 'validation', /Unknown document preset/);
});
test('options: Folio exposes docOptions, warnings and overflowed', () => {
  const d = doc({ preset: 'draft' });
  assert.equal(d.docOptions.preset, 'draft');
  assert.deepEqual(d.warnings, []);
  assert.equal(d.overflowed, false);
});

// ---- P0-4 parseXML -----------------------------------------------------------------------
test('P0-4: truncated CDATA throws a named XML error instead of hanging', () => {
  throwsNamed(() => parseXML('<svg><text><![CDATA[never closed</text></svg>'), 'xml', /CDATA/);
});
test('P0-4: lone < at EOF, mismatched/unclosed tags and bad code points throw named XML errors', () => {
  throwsNamed(() => parseXML('<svg><'), 'xml', /end of input/);
  throwsNamed(() => parseXML('<svg><g></svg>'), 'xml', /Mismatched closing tag/);
  throwsNamed(() => parseXML('<svg><g>'), 'xml', /Unclosed element/);
  throwsNamed(() => parseXML('<svg><text>&#x110000;</text></svg>'), 'xml', /Invalid character reference/);
  throwsNamed(() => parseXML('<svg><!-- never closed'), 'xml', /Unterminated comment/);
  assert.equal(parseXML('<svg><g><circle/></g></svg>').tag, 'svg');
});

// ---- P0-5 template-data validation + deep merge -------------------------------------------
test('P0-5: certificate with recipient null throws in strict, coerces in lenient', () => {
  throwsNamed(() => Folio.fromTemplate('certificate', { recipient: null }), 'validation', /recipient.*null/);
  const d = Folio.fromTemplate('certificate', { recipient: null }, { preset: 'lenient' });
  assert(d.warnings.some(w => w.includes('recipient')), 'lenient should record a warning');
  assert(!d.toSVG(0).includes('null'), 'lenient must not render the word null');
});
test('P0-5: partial nested student data deep-merges (no "undefined" fields)', () => {
  const d = Folio.fromTemplate('report-card', { student: { name: 'X' } });
  const svg = d.toSVG(0, { textMode: 'text' });
  assert(svg.includes('NA-2024-0381'), 'sample student id should survive a partial override');
  assert(svg.includes('Form 4 Science'), 'sample student class should survive a partial override');
  assert(!svg.includes('undefined'), 'no field should render as undefined');
});
test('P0-5: transcript with empty semesters throws in strict, shows 0.00 in lenient', () => {
  throwsNamed(() => Folio.fromTemplate('transcript', { semesters: [] }), 'validation', /semesters.*non-empty/);
  const d = Folio.fromTemplate('transcript', { semesters: [] }, { preset: 'lenient' });
  assert(d.toSVG(0, { textMode: 'text' }).includes('0.00 / 4.00'), 'lenient empty transcript should show 0.00 GPA, not NaN');
});
test('P0-5: transcript with unknown grade Z and zero-credit courses throw in strict, never render NaN', () => {
  const bad = { semesters: [{ name: 'Fall', courses: [['CSC101', 'Intro', 4, 'Z']] }] };
  throwsNamed(() => Folio.fromTemplate('transcript', bad), 'validation', /grade code "Z"/);
  const d = Folio.fromTemplate('transcript', bad, { preset: 'lenient' });
  assert(!d.toSVG(0, { textMode: 'text' }).includes('NaN'), 'lenient unknown grade must not render NaN');
  const zero = { semesters: [{ name: 'Fall', courses: [['CSC101', 'Intro', 0, 'A']] }] };
  throwsNamed(() => Folio.fromTemplate('transcript', zero), 'validation', /credits must be positive/);
});
test('P0-5: certificate renders all three signatories instead of dropping the third', () => {
  const sigs = [
    { name: 'One A', role: 'Principal', signature: 'One' },
    { name: 'Two B', role: 'Deputy', signature: 'Two' },
    { name: 'Three C', role: 'Registrar', signature: 'Three' }
  ];
  const d = Folio.fromTemplate('certificate', { signatories: sigs });
  const svg = d.toSVG(0, { textMode: 'text' });
  for (const s of sigs) assert(svg.includes(s.name), `signatory ${s.name} should render`);
});
test('P0-5: invoice with items null and letter with recipient/paragraphs null throw named errors', () => {
  throwsNamed(() => Folio.fromTemplate('invoice', { items: null }), 'validation', /items/);
  throwsNamed(() => Folio.fromTemplate('letter', { recipient: null }), 'validation', /recipient/);
  throwsNamed(() => Folio.fromTemplate('letter', { paragraphs: null }), 'validation', /paragraphs/);
});

// ---- P0-6 XSS / markup breakout -----------------------------------------------------------
test('P0-6: escaped {{name}} cannot inject a live <script>', () => {
  const out = bindTemplate('<svg><text>{{name}}</text></svg>', { name: '</text><script>alert(1)</script>' });
  assert(!out.includes('<script>'), 'escaped binding must not emit a live script tag');
  assert(out.includes('&lt;script&gt;'), 'the payload should be escaped');
});
test('P0-6: serialising a <style> body cannot break out with </style><script>', () => {
  const out = serialize(new El('style', { type: 'text/css' }, ['a{}</style><script>alert(1)</script>']));
  assert.equal((out.match(/<\/style>/g) || []).length, 1, 'only the real closing tag should appear');
  assert(!out.includes('</script>'), 'the injected closing script tag must be escaped');
});
test('P0-6: imported SVG is sanitised (script, on*, javascript: removed)', () => {
  const d = doc();
  d.addSVGPage('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><script>alert(1)</script><rect onclick="evil()" width="10" height="10"/><a href="javascript:alert(1)"><text x="0" y="10">x</text></a><foreignObject><p>hi</p></foreignObject></svg>');
  const svg = d.toSVG(0);
  assert(!svg.includes('<script'), 'imported <script> must be stripped');
  assert(!svg.includes('onclick'), 'on* attributes must be stripped');
  assert(!svg.includes('javascript:'), 'javascript: URIs must be stripped');
  assert(!svg.includes('foreignObject'), 'foreignObject must be stripped');
});
test('P0-6: link() rejects javascript: URIs with a named error', () => {
  const d = doc(); const p = d.addPage();
  throwsNamed(() => p.link('javascript:alert(1)', 0, 0, 10, 10), 'validation', /forbidden scheme/);
  p.link('https://example.com', 0, 0, 10, 10);
  assert(d.toSVG(0).includes('https://example.com'), 'an https link should be kept');
});

// ---- P0-7 non-Latin / per-character fallback ----------------------------------------------
test('P0-7: CJK/Arabic/emoji with no covering font throw a named error in strict', () => {
  throwsNamed(() => doc().measureText('你好', { width: 200 }), 'missing-font', /U\+4F60|U\+597D/);
  throwsNamed(() => doc().measureText('مرحبا', { width: 200 }), 'missing-font', /No registered font covers character/);
  throwsNamed(() => doc().measureText('😀', { width: 200 }), 'missing-font', /U\+1F600/);
});
test('P0-7: lenient mode warns and renders instead of throwing for uncovered characters', () => {
  const d = doc({ preset: 'lenient' });
  const r = d.measureText('你好', { width: 200 });
  assert(r.lines >= 1, 'lenient CJK should still measure');
  assert(d.warnings.some(w => w.includes('not covered by any registered font')), 'lenient should warn about uncovered characters');
});

// ---- P1-1 align validation -----------------------------------------------------------------
test('P1-1: invalid align throws in text() and textBlock(); justify is rejected for single-line text()', () => {
  const d = doc(); const p = d.addPage();
  throwsNamed(() => p.text('x', 0, 0, { align: 'justify' }), 'validation', /align must be one of/);
  throwsNamed(() => p.text('x', 0, 0, { align: 'bogus' }), 'validation', /align must be one of/);
  throwsNamed(() => p.textBlock('x', { x: 0, y: 0, width: 100, align: 'bogus' }), 'validation', /align must be one of/);
  p.text('x', 0, 0, { align: 'center' });
  p.textBlock('x', { x: 0, y: 0, width: 100, align: 'justify' });
});

// ---- P1-2 line counting ----------------------------------------------------------------------
test('P1-2: _line counts <br> breaks; empty text is 0 lines / 0 height in both modes', () => {
  const d = doc(); const p = d.addPage();
  const m = p.measureText('a\nb\nc');
  assert.equal(m.lines, 3, 'a\\nb\\nc should be 3 lines');
  assert(Math.abs(m.height - 3 * 14 * 1.35) < 0.01, 'height should be 3 line heights');
  assert.deepEqual([p.measureText('').lines, p.measureText('').height], [0, 0]);
  const tb = p.textBlock('', { x: 0, y: 0, width: 100 });
  assert.deepEqual([tb.lines, tb.height], [0, 0]);
});

// ---- P1-3 missing font -----------------------------------------------------------------------
test('P1-3: unknown family and unregistered weight warn in lenient, throw in strict', () => {
  const strict = doc();
  throwsNamed(() => strict.fonts.resolve('NoSuchFont', 400, 'normal'), 'missing-font', /not registered/);
  throwsNamed(() => strict.fonts.resolve('Poppins', 600, 'normal'), 'missing-font', /no 600 normal face/);
  const lenient = doc({ preset: 'lenient' });
  const face = lenient.fonts.resolve('NoSuchFont', 400, 'normal');
  assert(face, 'lenient should fall back to a registered face');
  assert(lenient.warnings.some(w => w.includes('NoSuchFont')), 'lenient should record the fallback warning');
});

// ---- P1-4 textBlock height/valign -------------------------------------------------------------
test('P1-4: valign bottom in a too-short box clamps to the box top and warns', () => {
  const d = doc(); const p = d.addPage();
  const r = p.textBlock('a\nb\nc', { x: 50, y: 100, width: 200, height: 10, valign: 'bottom' });
  assert.equal(r.y, 100, 'text must not start above its box');
  assert(d.warnings.some(w => w.includes('above the box')), 'clamping should warn');
});

// ---- P1-5 gradient ids -------------------------------------------------------------------------
test('P1-5: two gradients with the same explicit id get distinct namespaced ids', () => {
  const d = doc(); const p = d.addPage();
  const a = p.linearGradient(['#fff', '#000'], { id: 'lg1' });
  const b = p.linearGradient(['#f00', '#00f'], { id: 'lg1' });
  assert.notEqual(a, b, 'explicit ids must be namespaced per call');
  p.rect(0, 0, 10, 10, { fill: a });
  p.rect(20, 0, 10, 10, { fill: b });
  const svg = d.toSVG(0);
  assert.equal((svg.match(/id="lg1[^"]*"/g) || []).length, 2, 'both defs should exist with distinct ids');
  assert(d.toPDF().length > 1000, 'PDF with duplicate explicit ids should render');
});

// ---- P1-6 images ----------------------------------------------------------------------------------
test('P1-6: remote/SVG images without w/h throw a named error; broken data URIs throw a named error', () => {
  const d = doc(); const p = d.addPage();
  throwsNamed(() => p.image('https://example.com/logo.png', 10, 10), 'image', /explicit w and h/);
  throwsNamed(() => imageSize('data:image/png;base64,!!!not-base64!!!'), 'image', /Cannot read image data/);
  const svgUri = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>').toString('base64');
  assert.equal(imageSize(svgUri), null, 'an SVG data URI has no measurable size');
  throwsNamed(() => p.image(svgUri, 10, 10), 'image', /explicit w and h/);
  assert.equal(imageSize(PIXEL).w, 1, 'a PNG data URI still measures');
});

// ---- P1-7 table validation + pagination ---------------------------------------------------------
test('P1-7: table validates columns/width/onOverflow with named errors', () => {
  const d = doc(); const p = d.addPage();
  throwsNamed(() => p.table({ x: 0, y: 0, width: 100, rows: [] }), 'validation', /columns must be a non-empty array/);
  throwsNamed(() => p.table({ x: 0, y: 0, width: 100, columns: [] }), 'validation', /columns must be a non-empty array/);
  throwsNamed(() => p.table({ x: 0, y: 0, columns: [{ key: 'a' }], rows: [] }), 'validation', /width is required/);
  throwsNamed(() => p.table({ x: 0, y: 0, width: 100, columns: [{ key: 'a', width: 60 }, { key: 'b', width: 60 }], rows: [] }), 'validation', /leaves no room/);
  throwsNamed(() => p.table({ x: 0, y: 0, width: 100, columns: [{ key: 'a' }], rows: [{ a: 'x' }], bottom: 10, onOverflow: () => ({}) }), 'validation', /onOverflow must return \{ page, y \}/);
});
test('P1-7: a table paginates itself with pagination auto and no onOverflow; the first row can paginate', () => {
  const d = doc(); const p = d.addPage();
  const rows = Array.from({ length: 20 }, (_, i) => ({ item: `Item ${i}`, qty: i }));
  const r = p.table({
    x: 50, y: 1000, width: 500, bottom: 1074, fontSize: 11,
    columns: [{ key: 'item', title: 'Item', width: '2*' }, { key: 'qty', title: 'Qty' }], rows
  });
  assert.equal(d.pages.length, 2, 'the table should continue onto a second page');
  assert.equal(r.page, d.pages[1], 'the result page should be the last page used');
});
test('P1-7: pagination off + error throws on table overflow; warn truncates and marks overflowed', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ item: `Item ${i}`, qty: i }));
  const cols = [{ key: 'item', title: 'Item', width: '2*' }, { key: 'qty', title: 'Qty' }];
  const errDoc = doc({ preset: 'single-page' });
  throwsNamed(() => errDoc.addPage().table({ x: 50, y: 1000, width: 500, bottom: 1074, columns: cols, rows }), 'overflow', /Table.*exceeds|more rows remain/);
  const warnDoc = doc({ pagination: 'off', onOverflow: 'warn' });
  const r = warnDoc.addPage().table({ x: 50, y: 1000, width: 500, bottom: 1074, columns: cols, rows });
  assert(r.truncated, 'warn mode should stop after the rows that fit');
  assert.equal(warnDoc.overflowed, true, 'warn mode should mark the document overflowed');
  assert(warnDoc.warnings.length > 0, 'warn mode should record a warning');
});

// ---- P1-8 SVG font embedding -----------------------------------------------------------------------
test('P1-8: text-mode SVG embeds font subsets, not whole files', () => {
  const cert = Folio.fromTemplate('certificate', {});
  const svg = cert.toSVG(0, { textMode: 'text' });
  assert(svg.includes('@font-face'), 'text mode should embed fonts');
  assert(svg.length < 500000, `subset-embedded certificate SVG should be well under the old 1.71 MB (got ${svg.length} bytes)`);
});

// ---- P1-9 constructor / option validation ----------------------------------------------------------
test('P1-9: Folio/addPage/margin validate with named errors instead of NaN pages', () => {
  throwsNamed(() => new Folio(null), 'validation', /Folio options must be an object/);
  throwsNamed(() => Folio.fromTemplate('invoice', {}, null), 'validation', /options must be an object/);
  throwsNamed(() => doc().addPage({ size: [100] }), 'validation', /size array must be/);
  throwsNamed(() => doc().addPage({ size: 100 }), 'validation', /size must be a size name/);
  throwsNamed(() => doc().addPage({ margin: [10, 20, 30] }), 'validation', /margin must be/);
  throwsNamed(() => doc().addPage({ margin: '48' }), 'validation', /margin must be/);
  throwsNamed(() => doc().addPage({ orientation: 'sideways' }), 'validation', /orientation must be/);
  const p = doc().addPage({ size: [200, 300], margin: [10, 20] });
  assert.deepEqual([p.width, p.height, p.margin.top, p.margin.left], [200, 300, 10, 20]);
});

// ---- P1-10 cryptic errors ----------------------------------------------------------------------------
test('P1-10: null content, garbage fonts and broken templates throw named errors', () => {
  const d = doc(); const p = d.addPage();
  throwsNamed(() => p.textBlock(null), 'validation', /textBlock content must be/);
  throwsNamed(() => p.measureText(null), 'validation', /measureText content must be/);
  throwsNamed(() => p.text(null, 0, 0), 'validation', /text\(\) content must be/);
  throwsNamed(() => d.addFont('Garbage', new Uint8Array([1, 2, 3, 4])), 'font', /not a valid TrueType/);
  throwsNamed(() => Folio.registerTemplate('broken', { title: 'Broken' }), 'validation', /must provide a render/);
  assert.throws(() => Folio.fromTemplate('broken'), /Unknown template "broken"/);
  Folio.registerTemplate('broken', { title: 'Fixed', sample: {}, render(doc2) { doc2.addPage().text('fixed', 10, 10); } });
  assert.equal(Folio.fromTemplate('broken').pages.length, 1, 'a valid template registers and renders');
});

// ---- P1-11 bindTemplate --------------------------------------------------------------------------------
test('P1-11: filters return empty for bad input instead of NaN / Invalid Date', () => {
  assert.equal(FILTERS.fixed('abc'), '');
  assert.equal(FILTERS.currency('abc'), '');
  assert.equal(FILTERS.number('abc'), '');
  assert.equal(FILTERS.date('not-a-date'), '');
  assert.equal(bindTemplate('{{v | fixed}}', { v: 'abc' }), '');
  assert.equal(bindTemplate('{{v | currency}}', { v: 'abc' }), '');
});
test('P1-11: #each rejects strings, unclosed/mismatched blocks throw, {{constructor}} does not leak', () => {
  throwsNamed(() => bindTemplate('{{#each v}}[{{this}}]{{/each}}', { v: 'ab' }), 'validation', /requires an array or an object/);
  throwsNamed(() => bindTemplate('{{#each v}}x', { v: [1] }), 'validation', /unclosed block/);
  throwsNamed(() => bindTemplate('{{#if v}}x{{/each}}', { v: true }), 'validation', /mismatched closing/);
  assert.equal(bindTemplate('{{constructor}}', {}), '', 'prototype properties must not leak');
  assert.equal(bindTemplate('{{#each v}}[{{this}}]{{/each}}', { v: ['a', 'b'] }), '[a][b]');
  assert.equal(bindTemplate('{{#each v}}[{{@index}}]{{/each}}', { v: { a: 1, b: 2 } }), '[0][1]', 'objects iterate over values');
});

// ---- P1-12 truncated images --------------------------------------------------------------------------------
test('P1-12: truncated JPEG/PNG throw instead of looping or dereferencing null', () => {
  assert.throws(() => parseJPEG(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00])), /truncated marker/);
  assert.throws(() => parseJPEG(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46])), /truncated|Invalid JPEG/);
  // Minimal palette PNG (IHDR colour type 3) with no PLTE chunk + IEND.
  const ihdrData = new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 3, 0, 0, 0]);
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set([...type].map(c => c.charCodeAt(0)), 4);
    out.set(data, 8);
    return out;
  };
  const sig = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  const png = new Uint8Array([...sig, ...chunk('IHDR', ihdrData), ...chunk('IEND', new Uint8Array(0))]);
  assert.throws(() => parsePNG(png), /without a PLTE chunk/);
});

// ---- P1-13 addFont data URI ----------------------------------------------------------------------------------
test('P1-13: addFont accepts a data URI font source', async () => {
  const bytes = await readFile(new URL('../fonts/Lora-Regular.ttf', import.meta.url));
  const uri = 'data:font/ttf;base64,' + Buffer.from(bytes).toString('base64');
  const d = new Folio();
  d.addFont('LoraCopy', uri);
  assert(d.fonts.families().includes('LoraCopy'), 'a data-URI font should register');
});

// ---- P1-14 Spec ----------------------------------------------------------------------------------------------
test('P1-14: Spec.buildDoc renders a project (and Folio.fromSpec works); bad shapes throw named errors', () => {
  const P = newProject();
  P.pages[0].elements = [
    newElement('rect', { x: 10, y: 10, w: 100, h: 50 }),
    newElement('text', { x: 10, y: 80, w: 300, text: { content: 'Hello {{name | upper}}' } })
  ];
  const { doc: d, measured } = buildDoc(P, { name: 'ada' }, { defaultFonts: true });
  assert.equal(d.pages.length, 1);
  assert(Object.keys(measured).length === 2, 'both elements should be measured');
  assert(d.toSVG(0, { textMode: 'text' }).includes('Hello ADA'), 'Spec text should bind {{name | upper}}');
  const viaFolio = Folio.fromSpec(P, { name: 'ada' }, { defaultFonts: true });
  assert.equal(viaFolio.doc.pages.length, 1);
  throwsNamed(() => buildDoc({}), 'project', /must have a "pages" array/);
  throwsNamed(() => buildDoc({ pages: [] }), 'project', /has no pages/);
});

// ---- P1-15 public API -------------------------------------------------------------------------------------------
test('P1-15: builders actually need are exported; drawTable result has a documented live page field', () => {
  for (const name of ['toDataURI', 'imageSize', 'TextLayout', 'StyleSheet', 'computeStyle', 'exportSVG', 'PDFRenderer', 'drawTable', 'Spec', 'FolioDocError', 'resolveDocOptions', 'DOC_PRESETS', 'deepMerge']) {
    assert(idx[name] !== undefined, `${name} should be exported from the package entry point`);
  }
  const d = doc(); const p = d.addPage();
  const r = p.table({ x: 0, y: 0, width: 200, columns: [{ key: 'a', title: 'A' }], rows: [{ a: 1 }] });
  assert.equal(r.page, p, 'drawTable result.page is the live page (documented, not JSON)');
  assert.equal(JSON.stringify({ y: r.y, bottom: r.bottom, height: r.height }).includes('NaN'), false);
});

// ---- P1-16 resolved-tree cache + word-width memo ------------------------------------------------------------------
test('P1-16: resolved trees are cached per page and invalidated on mutation', () => {
  const d = doc(); const p = d.addPage();
  p.text('Hello', 50, 100, { size: 20 });
  const a = d.toSVG(0), b = d.toSVG(0);
  assert.equal(a, b, 'unchanged page should reuse the cached resolution');
  assert(d.layout._wordCache.size > 0, 'word widths should be memoised');
  p.text('World', 50, 140, { size: 20 });
  assert.notEqual(d.toSVG(0), a, 'a mutation must invalidate the cache');
});

// ---- P1-17 PDF links + latin1 --------------------------------------------------------------------------------------
test('P1-17: PDF link annotations only accept safe schemes; latin1 rejects non-Latin-1', async () => {
  const { latin1 } = await import('../src/util/bytes.js');
  assert.throws(() => latin1('€'), /cannot be represented in Latin-1/);
  const d = doc();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><a href="https://example.com"><rect x="0" y="0" width="50" height="20"/></a></svg>';
  const f = Folio.fromSVG(svg, null, { defaultFonts: true });
  assert(f.toPDF().length > 500, 'a safe link should export to PDF');
});

// ---- auto-pagination + overflow contract (P0-3 / feature) ------------------------------------------------------------
test('pagination auto: a long textBlock splits across pages at line boundaries', () => {
  const d = doc();
  const p = d.addPage();
  const r = p.textBlock(LONG, { x: 50, y: 1000, width: 400, size: 14 });
  assert.equal(d.pages.length, 2, 'the block should continue onto a second page');
  assert.equal(r.pages, 2, 'the result should report 2 pages');
  const all = d.toSVG(0, { textMode: 'text' }) + d.toSVG(1, { textMode: 'text' });
  assert(all.includes('Lorem ipsum'), 'the text should survive the split');
  assert(!d.toSVG(0).includes('NaN'), 'no NaN coordinates in the output');
});
test('pagination off + onOverflow error throws; warn renders what fits and marks overflowed; clip is silent', () => {
  const errDoc = doc({ preset: 'single-page' });
  throwsNamed(() => errDoc.addPage().textBlock(LONG, { x: 50, y: 1000, width: 400, size: 14 }), 'overflow', /exceeds the page/);
  const warnDoc = doc({ pagination: 'off', onOverflow: 'warn' });
  const r = warnDoc.addPage().textBlock(LONG, { x: 50, y: 1000, width: 400, size: 14 });
  assert.equal(warnDoc.pages.length, 1, 'warn mode should not add pages');
  assert.equal(warnDoc.overflowed, true, 'warn mode should mark the document overflowed');
  assert(warnDoc.warnings.some(w => w.includes('exceeds the page')), 'warn mode should record a warning');
  assert(r.truncated, 'warn mode should report truncation');
  const clipDoc = doc({ preset: 'draft' });
  clipDoc.addPage().textBlock(LONG, { x: 50, y: 1000, width: 400, size: 14 });
  assert.equal(clipDoc.pages.length, 1, 'clip mode should not add pages');
  assert.equal(clipDoc.warnings.length, 0, 'clip mode should stay silent');
  assert.equal(clipDoc.overflowed, true, 'clip mode still marks the document overflowed');
});
test('pagination: a long letter paginates with auto and throws with single-page', () => {
  const paras = Array.from({ length: 8 }, (_, i) => `Paragraph ${i + 1}. ` + 'This is a long body paragraph that keeps going with enough words to fill several lines of the letter. '.repeat(6));
  const auto = Folio.fromTemplate('letter', { paragraphs: paras });
  assert(auto.pages.length >= 2, 'a long letter should paginate onto more pages');
  throwsNamed(() => Folio.fromTemplate('letter', { paragraphs: paras }, { preset: 'single-page' }), 'overflow', /exceeds the page/);
});
test('pagination: a transcript paginates with auto and throws with single-page', () => {
  const auto = Folio.fromTemplate('transcript', {});
  assert(auto.pages.length >= 2, 'the sample transcript spans several pages');
  throwsNamed(() => Folio.fromTemplate('transcript', {}, { preset: 'single-page' }), 'overflow', /exceeds the page/);
});
test('pagination: maxTextLength guard refuses an over-long block', () => {
  const d = doc({ maxTextLength: 100 });
  throwsNamed(() => d.addPage().textBlock('x'.repeat(101), { x: 0, y: 0, width: 100 }), 'validation', /over the document's maxTextLength/);
});

// Sequential runner: every queued test runs in order (async tests awaited);
// failures are reported, not swallowed, and the process exits non-zero.
for (const [name, fn] of queue) {
  try {
    await fn();
    passed++;
    console.log(`ok ${passed} - ${name}`);
  } catch (e) {
    failed++;
    console.error(`FAIL - ${name}\n  ${e.message}`);
  }
}
if (failed) {
  console.error(`\nproduction FAILED — ${failed} of ${queue.length} tests failed, ${passed} passed`);
  process.exitCode = 1;
} else {
  console.log(`\nproduction OK — ${passed} tests passed`);
}
