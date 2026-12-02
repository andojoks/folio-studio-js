# folio-studio-js

Folio document engine for JavaScript — build pages programmatically, from SVG templates or library templates, and export PDF + SVG. Zero dependencies. Works in Node and in the browser.

This is the engine behind [Folio Studio](https://github.com/andojoks/folio-studio). The PHP port lives in [`andojoks/folio-studio-php`](https://github.com/andojoks/folio-studio-php).

## Install

```bash
npm install @andojoks/folio-studio-js
```

GitHub Packages (same package, GitHub's npm registry):

```bash
npm install @andojoks/folio-studio-js --registry=https://npm.pkg.github.com
```

Or straight from git, no registry needed:

```bash
npm install github:andojoks/folio-studio-js
```

Requires Node 18+ for the Node API. In the browser, any modern browser with ES modules.

## Quickstart (Node)

```js
import { Folio } from '@andojoks/folio-studio-js';

// 1. A library template, rendered with your data
const invoice = Folio.fromTemplate('invoice', { number: 'INV-1' });
await invoice.savePDF('./inv-1.pdf');           // or .toPDF() -> Uint8Array

// 2. Build a page by hand
const doc = new Folio({ defaultFonts: true, title: 'Hello' });
const page = doc.addPage();                     // A4 portrait, 48px margin
page.text('Hello AV 123', 50, 100, { size: 24, font: 'Poppins', bold: true });
page.textBlock('Wrapped paragraph…', { x: 50, y: 140, width: 400, size: 14 });
page.table({
  x: 50, y: 300, width: 500,
  columns: [{ key: 'item', title: 'Item', width: '2*' }, { key: 'qty', title: 'Qty' }],
  rows: [{ item: 'Widget', qty: 3 }],
});
await doc.savePDF('./hello.pdf');
console.log(doc.toSVG(0));                      // one page as an SVG string

// 3. An SVG template with placeholders (pass defaultFonts so its text has a font)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="794" height="1123">
  <text x="50" y="100" font-size="24">{{name}}</text></svg>`;
const fromSvg = Folio.fromSVG(svg, { name: 'Ando' }, { defaultFonts: true });
await fromSvg.savePDF('./from-svg.pdf');
```

## Quickstart (browser)

```html
<script type="module">
  import { Folio } from './node_modules/@andojoks/folio-studio-js/src/index.js';

  // Fonts are fetched, not bundled: serve the package's fonts/ folder
  // (or any folder with the 16 .ttf files) alongside your app.
  await Folio.loadBundledFonts('/fonts/');

  const doc = new Folio({ defaultFonts: true });
  doc.addPage().text('Hello from the browser', 50, 100, { size: 24 });
  document.getElementById('paper').innerHTML = doc.toSVG(0);
</script>
```

In the browser Folio has no zlib, so PDF streams are written uncompressed (valid, just larger). In Node they are compressed.

## Templates

`Folio.fromTemplate(name, data, options)` renders one of the six bundled templates. `data` is merged over the template's sample data; `options` are Folio constructor options plus template options (e.g. `theme`).

| Name | What it renders |
|---|---|
| `certificate` | Certificate with script title and seal |
| `letter` | Formal letter with header and signature |
| `report-card` | School report card with graded subjects |
| `transcript` | Academic transcript with courses and GPA |
| `invoice` | Invoice with line items and totals |
| `id-card` | ID card, front and back |

```js
Folio.templates;                 // [{ name, title, description }, ...]
Folio.registerTemplate('mine', { // add your own: { title, sample, docOptions?, render(doc, data, options) }
  title: 'Mine',
  sample: { name: 'Ada' },
  render(doc, d) { doc.addPage().text(`Hello ${d.name}`, 50, 100, { size: 24 }); },
});
const mine = Folio.fromTemplate('mine');
```

## Builder API

```js
const doc = new Folio({
  size: 'A4',              // or 'Letter', 'Card', [w, h] in px, { width, height }
  orientation: 'portrait', // or 'landscape'
  margin: 48,              // number, [topBottom, leftRight] or { top, right, bottom, left }
  background: '#ffffff',
  defaults: { fontFamily: 'Poppins', fontSize: 14, color: '#1a1a1a', lineHeight: 1.35 },
  title: 'My document', author: 'Me', // PDF metadata
});
const page = doc.addPage();          // options above can be overridden per page
page.layer('background');            // named layers, drawn in order
page.rect(50, 50, 200, 100, { fill: '#eef', stroke: '#336', rx: 8 });
page.circle(400, 100, 40, { fill: '#fc0' });
page.line(50, 200, 500, 200, { stroke: '#999' });
page.text('Title', 50, 260, { size: 28, font: 'Playfair Display', bold: true, align: 'left' });
page.textBlock('Long wrapped text…', { x: 50, y: 300, width: 400, size: 14 });
page.image(bytesOrDataUriOrPath, 50, 500, 200, 120, { fit: 'cover', clip: 'circle' });
page.table({ x, y, width, columns, rows });
page.svg('<circle cx="10" cy="10" r="5"/>', { x: 0, y: 0, width: 100, height: 100 });
page.linearGradient([{ offset: 0, color: '#fff' }, { offset: 1, color: '#000' }], { angle: 90 });
doc.measureText('Hello', { size: 14 });   // { width, height, lines }
```

Page sizes: A0–A6, B4, B5, Letter, Legal, Tabloid, Executive, Card, ID. `Folio.sizes`, `Folio.mm(10)`, `Folio.cm(2)`, `Folio.inch(1)`, `Folio.pt(12)` convert units to px.

## SVG templates and data binding

```js
import { Folio, bindTemplate } from '@andojoks/folio-studio-js';

const doc = Folio.fromSVG(svgMarkup, {
  name: 'Ada',
  items: [{ label: 'One' }, { label: 'Two' }],
  showTotal: true,
});
// {{name}}, {{name | upper}}, {{#each items}}…{{/each}}, {{#if showTotal}}…{{/if}}
bindTemplate(svgMarkup, data);   // fill placeholders without building a document
```

`FILTERS` is the filter set behind the pipes (`upper`, `lower`, `title`, `fixed`, `number`, `currency`, `date`) — import it to apply one by hand: `FILTERS.upper('abc')`. `toBase64(bytes)` / `fromBase64(str)` convert between byte arrays and base64 strings (handy for custom fonts).

## Fonts

Six bundled OFL families live in `fonts/`: Lora, Poppins, Playfair Display, Cinzel, Great Vibes, Pinyon Script. `new Folio({ defaultFonts: true })` registers them in Node automatically; in the browser call `await Folio.loadBundledFonts(url)` first. Generic families map to them (`serif` → Lora, `sans-serif` → Poppins, `cursive` → Great Vibes, `monospace` → Poppins).

```js
doc.addFont('Brand', './fonts/Brand-Regular.ttf');                    // path (Node), bytes or data URI
doc.addFontFamily('Brand', { regular, bold, italic, boldItalic });   // several files at once
doc.fontAlias('sans-serif', 'Brand');
import { FontRegistry, TTFont } from '@andojoks/folio-studio-js';    // lower-level font tools
```

Custom fonts must be static TrueType (`.ttf`).

## Export

```js
doc.toPDF();                    // Uint8Array — all pages, fonts embedded as subsets
doc.toSVG(0);                   // one page as an SVG string
doc.toSVG(0, { textMode: 'text', embedFonts: true });  // live <text>, selectable
doc.toSVGs();                   // every page as SVG strings
await doc.savePDF('./out.pdf'); // Node: write to disk, returns the path
await doc.saveSVG('./out.svg'); // Node: one page -> path; several -> out-1.svg, out-2.svg…
```

`toSVG` defaults to `textMode: 'path'` — text becomes outlines, identical in every viewer.

## Testing

```bash
npm test   # node test/smoke.mjs — renders a template, the builder API and an SVG template, checks the PDF/SVG output
```

## License

MIT.
