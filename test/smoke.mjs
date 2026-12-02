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

// 3b. Array-index paths in bindings (signatories[0].name, companyLines[0]).
// lookup() must split dotted keys AND [index] parts; a plain split('.') left
// 'signatories[0]' as one key, which never exists, so the value came out empty.
const fromSvgArr = Folio.fromSVG(
  '<svg xmlns="http://www.w3.org/2000/svg" width="794" height="1123">' +
  '<text x="50" y="100" font-size="24">{{signatories[0].name}}</text>' +
  '<text x="50" y="140" font-size="24">{{signatories[1].role}}</text>' +
  '<text x="50" y="180" font-size="24">{{companyLines[0]}}</text>' +
  '<text x="50" y="220" font-size="24">{{billTo.lines[2]}}</text></svg>',
  {
    signatories: [{ name: 'Dr. Helena Okoro', role: 'Principal' }, { name: 'Prof. Daniel Mbeki', role: 'Head of Mathematics' }],
    companyLines: ['27 Independence Road', 'Yaoundé, Cameroon'],
    billTo: { lines: ['Meridian Education Network', 'Attn: Accounts Payable', '8 Boulevard de la Liberté'] },
  },
  { defaultFonts: true },
);
const svgArr = fromSvgArr.toSVG(0, { textMode: 'text' });
for (const v of ['Dr. Helena Okoro', 'Head of Mathematics', '27 Independence Road', '8 Boulevard de la Liberté']) {
  assert(svgArr.includes(v), `fromSVG should fill array-index binding for ${JSON.stringify(v)}`);
}

// 4. Fonts registered
const families = new Folio({ defaultFonts: true }).fonts.families();
for (const fam of ['Poppins', 'Lora', 'Playfair Display', 'Cinzel']) {
  assert(families.includes(fam), `bundled family ${fam} should be registered`);
}

// 5. Gradient / pattern / clip ids are unique across documents. The Library
// shows several SVGs on one page (main preview + thumbnails); the browser
// resolves url(#id) to the first definition in the document, so two docs
// both defining lg1 made every header pick up the certificate's gold
// gradient instead of its own theme colours.
{
  const cert = Folio.fromTemplate('certificate', Folio.template('certificate').sample, {});
  const card = Folio.fromTemplate('report-card', Folio.template('report-card').sample, {});
  const svgCert = cert.toSVG(0), svgCard = card.toSVG(0);
  const ids = (s) => [...new Set([...s.matchAll(/id="(lg\d+-\d+|rg\d+-\d+|pt\d+-\d+|cp\d+-\d+)"/g)].map(m => m[1]))];
  const certIds = ids(svgCert), cardIds = ids(svgCard);
  assert(certIds.length > 0 && cardIds.length > 0, 'both docs should define gradients');
  for (const id of certIds) assert(!cardIds.includes(id), `gradient id ${id} must not appear in both documents`);
  // The report-card header must reference its own gradient (royal blues),
  // not the certificate's gold one.
  const header = svgCard.match(/<rect[^>]*fill="url\(#(lg[0-9-]+)\)"[^>]*>/);
  assert(header, 'report-card header should fill from a gradient');
  const def = svgCard.match(new RegExp(`<linearGradient id="${header[1]}"[^>]*>([\\s\\S]*?)</linearGradient>`));
  assert(def && def[1].includes('#1d3a8a') && def[1].includes('#3b82f6'), 'report-card header gradient should hold the royal theme blues');
}

// 6. Image asset slots: an embedded data: URI logo and an external URL logo
// both render, and a custom theme object merges over the preset.
// (1x1 PNG, used as a stand-in asset.)
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
{
  // embedded logo + signature image on the certificate, and a custom theme
  const cert = Folio.fromTemplate('certificate', {
    logo: PIXEL, sealImage: PIXEL,
    signatories: [{ name: 'Dr. Helena Okoro', role: 'Principal', signature: 'Helena Okoro', signatureImage: PIXEL }],
  }, { theme: { paper: '#fdfaf0', ink: '#1b2a49', accent: '#123456', soft: '#e8dfc2', edge: '#e6d9a8', ribbon: '#8c1c2b' } });
  const svg = cert.toSVG(0);
  const imgs = [...svg.matchAll(/<image[^>]*href="([^"]+)"/g)].map(m => m[1]);
  assert(imgs.length === 3, `certificate with logo+seal+signatureImage should emit 3 <image> elements, got ${imgs.length}`);
  assert(imgs.every(h => h === PIXEL), 'certificate images should carry the embedded data URI');
  assert(svg.includes('#123456'), 'a custom theme object should override the preset accent');
  const certPdf = cert.toPDF();
  assert(certPdf instanceof Uint8Array && certPdf.length > 1000, 'certificate PDF with embedded images should be non-empty');
  // an external URL logo passes through into the SVG (the browser loads it);
  // PDF export still needs bytes, so it throws a clear error instead.
  const idUrl = Folio.fromTemplate('id-card', { logo: 'https://example.com/logo.png', photo: 'https://example.com/photo.jpg' });
  const idSvg = idUrl.toSVG(0);
  assert(idSvg.includes('href="https://example.com/logo.png"'), 'an external logo URL should pass through into the SVG');
  assert(idSvg.includes('href="https://example.com/photo.jpg"'), 'an external photo URL should pass through into the SVG');
  assert.throws(() => idUrl.toPDF(), /Remote images are not fetched/, 'PDF export of a remote image should fail with a clear error');
  // no assets: the ID card still renders its placeholders, and the
  // certificate still draws its seal and script signatures.
  const idPlain = Folio.fromTemplate('id-card', {});
  assert(idPlain.toSVG(0).includes('<svg'), 'ID card without assets should still render');
  assert(!Folio.fromTemplate('certificate', {}).toSVG(0).includes('<image'), 'certificate without assets should emit no <image> elements');
}

console.log(`smoke OK — PDF ${pdf.length} bytes, files in ${out}`);
