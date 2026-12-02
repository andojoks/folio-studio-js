// Smoke test for @andojoks/folio-studio-js — renders a template, the builder
// API and an SVG template, and checks the PDF/SVG output. Run: npm test
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Folio } from '../src/index.js';

const out = await mkdtemp(join(tmpdir(), 'folio-smoke-'));

// 1. Library template -> PDF + SVG
const invoice = Folio.fromTemplate('invoice', { number: 'INV-TEST-1' });
const pdf = invoice.toPDF();
assert(pdf instanceof Uint8Array && pdf.length > 1000, 'invoice PDF should be non-empty');
assert(Buffer.from(pdf.subarray(0, 5)).toString() === '%PDF-', 'invoice PDF should start with %PDF-');
const svg0 = invoice.toSVG(0);
assert(svg0.includes('<svg') && svg0.includes('</svg>'), 'invoice SVG should be a complete <svg>');
assert(Folio.templates.map((t) => t.name).sort().join(',') ===
  'certificate,id-card,invoice,letter,report-card,transcript', 'all six templates should be registered');

// 2. Builder API -> PDF + SVG + files on disk
const doc = new Folio({ defaultFonts: true, title: 'Smoke' });
const page = doc.addPage();
page.text('Hello AV 123', 50, 100, { size: 24, font: 'Poppins', bold: true });
page.textBlock('Wrapped paragraph for the smoke test.', { x: 50, y: 140, width: 400, size: 14 });
page.table({
  x: 50, y: 300, width: 500,
  columns: [{ key: 'item', title: 'Item', width: '2*' }, { key: 'qty', title: 'Qty' }],
  rows: [{ item: 'Widget', qty: 3 }],
});
const pdfPath = await doc.savePDF(join(out, 'hello.pdf'));
assert((await stat(pdfPath)).size > 1000, 'saved PDF should be non-empty');
assert((await readFile(pdfPath)).subarray(0, 5).toString() === '%PDF-', 'saved PDF should start with %PDF-');
const svgPaths = await doc.saveSVG(join(out, 'hello.svg'));
assert(svgPaths.length === 1 && (await readFile(svgPaths[0])).toString().includes('<svg'), 'saved SVG should exist');
assert(doc.toSVG(0, { textMode: 'text' }).includes('Hello AV 123'), 'builder SVG in text mode should contain the text');

// 3. SVG template with placeholders
const fromSvg = Folio.fromSVG(
  '<svg xmlns="http://www.w3.org/2000/svg" width="794" height="1123">' +
  '<text x="50" y="100" font-size="24">{{name | upper}}</text></svg>',
  { name: 'ando' },
  { defaultFonts: true },   // fromSVG does not register fonts unless asked
);
assert(fromSvg.toSVG(0, { textMode: 'text' }).includes('ANDO'), 'fromSVG should fill {{name | upper}}');

// 4. Fonts registered
const families = new Folio({ defaultFonts: true }).fonts.families();
for (const fam of ['Poppins', 'Lora', 'Playfair Display', 'Cinzel']) {
  assert(families.includes(fam), `bundled family ${fam} should be registered`);
}

console.log(`smoke OK — PDF ${pdf.length} bytes, files in ${out}`);
