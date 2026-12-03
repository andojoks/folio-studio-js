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
  // Only assign SVG you generated yourself (or sanitised first) to
  // innerHTML: Folio sanitises SVG it *imports*, but a document built
  // from untrusted data can still carry attacker-controlled text. If the
  // data is untrusted, prefer creating the element with DOMParser and
  // appending it, or run the string through a sanitiser first.
  document.getElementById('paper').innerHTML = doc.toSVG(0);
</script>
```

In the browser Folio has no zlib, so PDF streams are written uncompressed (valid, just larger). In Node they are compressed.

## Templates

`Folio.fromTemplate(name, data, options)` renders one of the six bundled templates. `data` is deep-merged over the template's sample data (a partial nested object such as `{ student: { name: 'X' } }` keeps the sample's other fields); `options` are Folio constructor options plus template options (e.g. `theme`).

### Document options and presets

The same option names and values as the builder and the PHP port:

```js
const doc = Folio.fromTemplate('letter', data, { preset: 'single-page' });
const doc2 = new Folio({ preset: 'lenient', pagination: 'off', onOverflow: 'warn' });
```

| Option | Values | Default |
|---|---|---|
| `preset` | `'strict'` \| `'lenient'` \| `'single-page'` \| `'draft'` | `'strict'` |
| `pagination` | `'auto'` \| `'off'` | `'auto'` |
| `onOverflow` | `'error'` \| `'warn'` \| `'clip'` | per preset |
| `validation` | `'strict'` \| `'lenient'` | `'strict'` |
| `missingFont` | `'error'` \| `'warn'` | per preset |

An explicitly passed option always overrides the preset. Unknown preset
names and out-of-range values throw a `FolioDocError`.

- `pagination: 'auto'` — content overflowing a page continues onto a new
  page: text blocks split at line boundaries, tables split between rows
  (header repeated). `'off'` — no automatic pagination; overflow is
  governed by `onOverflow`.
- `onOverflow: 'error'` — throw a named `FolioDocError` (`code:
  'overflow'`). `'warn'` — render what fits, record a warning on
  `doc.warnings` and set `doc.overflowed = true`. `'clip'` — render what
  fits silently (the old behaviour, now explicit and only when chosen). A
  single unbreakable element taller than a page is governed by `onOverflow`
  even with pagination on.
- `validation: 'strict'` — throw named errors on null/undefined/NaN
  template data, missing required fields, bad grade codes and wrong types.
  `'lenient'` — coerce null/undefined to `''` (NaN to `''` with a warning)
  and continue; warnings land on `doc.warnings`.
- `missingFont: 'error'` — throw when the requested family/weight/style is
  not registered. `'warn'` — fall back to a registered font and warn.

Presets:

| Preset | `validation` | `pagination` | `onOverflow` | `missingFont` | Use for |
|---|---|---|---|---|---|
| `strict` | strict | auto | error | error | Production default |
| `lenient` | lenient | auto | warn | warn | Forgiving imports |
| `single-page` | strict | off | error | error | Certificates, ID cards — overflow fails loudly instead of silently clipping |
| `draft` | lenient | off | clip | warn | Drafts / previews |

`doc.warnings` collects the non-fatal warnings from a build (lenient
coercions, missing-font fallbacks, overflows with `onOverflow: 'warn'`);
`doc.overflowed` is true once content overflowed a page.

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
page.table({ x, y, width, columns, rows });   // returns { page, y, bottom, height, truncated };
                                             // `page` is the live Page object (the last page drawn on),
                                             // so use { y, bottom, height } for serialisable summaries
page.svg('<circle cx="10" cy="10" r="5"/>', { x: 0, y: 0, width: 100, height: 100 });  // imported SVG is sanitised
page.linearGradient([{ offset: 0, color: '#fff' }, { offset: 1, color: '#000' }], { angle: 90 });
doc.measureText('Hello', { size: 14 });   // { width, height, lines }
```

Page sizes: A0–A6, B4, B5, Letter, Legal, Tabloid, Executive, Card, ID. `Folio.sizes`, `Folio.mm(10)`, `Folio.cm(2)`, `Folio.inch(1)`, `Folio.pt(12)` convert units to px.

- `textBlock` pagination: with `pagination: 'auto'` a block that runs past
  the page bottom splits at a line boundary onto fresh pages (the result's
  `page` is the last page used); with `'off'` it is governed by
  `onOverflow`. `textBlock`'s `height` is a minimum: text taller than the
  box overflows it (a warning is recorded when `valign` would push text
  above the box).
- `image()` requires explicit `w` and `h` when the size cannot be measured
  (a remote URL or an SVG source). Remote URLs pass through into SVG
  output (the browser loads them), but PDF export throws
  "Remote images are not fetched" — embed images as data URIs for PDF.
- Gradient / pattern / clip ids are namespaced per document (an explicit
  `id` is namespaced too), so two documents or imports can never collide
  on an id like `lg1`.
- `new Folio({ maxTextLength: 200000 })` is an optional size guard: a
  `textBlock` longer than that throws instead of producing a multi-MB SVG.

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

`FILTERS` is the filter set behind the pipes (`upper`, `lower`, `title`, `fixed`, `number`, `currency`, `date`) — import it to apply one by hand: `FILTERS.upper('abc')`. Numeric/date filters return `''` for invalid input instead of `"NaN"` / `"Invalid Date"`. `toBase64(bytes)` / `fromBase64(str)` convert between byte arrays and base64 strings (handy for custom fonts).

> `{{{raw}}}` inserts its value **unescaped** and is trusted-input-only:
> never feed it untrusted data — a value such as
> `</text><script>alert(1)</script>` lands in the output as live markup.
> Plain `{{value}}` is escaped. Imported SVG is sanitised on import, but
> `{{{raw}}}` bypasses that: the trust decision is yours.

## Spec (declarative documents)

`Spec.buildDoc(project, data, options)` builds a document from a designer
project — the same model the builder and the PHP port (`Spec::buildDoc`)
use, so the three agree on element types (`rect`, `ellipse`, `line`,
`polygon`, `path`, `text`, `image`, `table`), field names and defaults:

```js
import { Folio, Spec, newProject, newElement } from '@andojoks/folio-studio-js';

const project = newProject();                       // { name, width, height, pages, data, preset: 'strict', docOptions: {} }
project.pages[0].elements = [
  newElement('rect', { x: 10, y: 10, w: 100, h: 50 }),
  newElement('text', { x: 10, y: 80, w: 300, text: { content: 'Hello {{name | upper}}' } }),
];
const { doc, measured, warnings, overflowed, options } = Spec.buildDoc(project, { name: 'Ada' }, { defaultFonts: true });
const same = Folio.fromSpec(project, { name: 'Ada' }, { defaultFonts: true });   // { doc, measured, … }
```

`Spec.buildDoc` validates the project shape (a `FolioDocError` with code
`'project'` for a missing/empty `pages` array), resolves the document
options from the project's `preset`/`docOptions` plus overrides, validates
bound `{{…}}` values (strict throws on a missing/null/NaN value or a bad
grade code; lenient coerces with a warning — a null bound only to an image
slot means "no image" and never throws), and honours pagination the same
way the builder API does.

## Fonts

Six bundled OFL families live in `fonts/`: Lora, Poppins, Playfair Display, Cinzel, Great Vibes, Pinyon Script. `new Folio({ defaultFonts: true })` registers them in Node automatically; in the browser call `await Folio.loadBundledFonts(url)` first. Generic families map to them (`serif` → Lora, `sans-serif` → Poppins, `cursive` → Great Vibes, `monospace` → Poppins).

```js
doc.addFont('Brand', './fonts/Brand-Regular.ttf');                    // path (Node), bytes or data URI
doc.addFontFamily('Brand', { regular, bold, italic, boldItalic });   // several files at once
doc.fontAlias('sans-serif', 'Brand');
import { FontRegistry, TTFont } from '@andojoks/folio-studio-js';    // lower-level font tools
```

Custom fonts must be static TrueType (`.ttf`).

A requested family/weight/style that is not registered falls back with a
warning (`missingFont: 'warn'`) or throws a named `FolioDocError`
(`missingFont: 'error'`, the strict default). Text is rendered
per-character: when a string mixes scripts, each character uses a font
that covers it. When **no** registered font covers a character, strict
throws a named `missing-font` error instead of silently emitting a tofu
box; lenient warns and renders `.notdef`.

Non-Latin scripts: no CJK/Arabic font is bundled, so CJK/Arabic text
requires registering a font that covers it first. Arabic/RTL text is laid
out left-to-right in logical order with unshaped glyphs, and complex
shaping (ligatures, ZWJ emoji sequences) is unsupported — `direction` is
parsed but has no layout effect.

## Export

```js
doc.toPDF();                    // Uint8Array — all pages, fonts embedded as subsets
doc.toSVG(0);                   // one page as an SVG string
doc.toSVG(0, { textMode: 'text', embedFonts: true });  // live <text>, selectable
doc.toSVGs();                   // every page as SVG strings
await doc.savePDF('./out.pdf'); // Node: write to disk, returns the path
await doc.saveSVG('./out.svg'); // Node: one page -> path; several -> out-1.svg, out-2.svg…
```

`toSVG` defaults to `textMode: 'path'` — text becomes outlines, identical in every viewer. In `textMode: 'text'` the used fonts are embedded as **subsets** (only the glyphs the document uses), so a certificate that used to be 1.71 MB in text mode is now a fraction of that; CFF fonts cannot be subset and are embedded whole. A CFF font falls back to live text for that element only (the rest of the document stays in path mode).

## Testing

```bash
npm test   # node test/smoke.mjs && node test/production.mjs — renders a template, the builder API and an SVG template, checks the PDF/SVG output, then runs the production-readiness suite (42 tests: document options/presets, pagination, XML hardening, template validation, XSS sanitising, non-Latin fallback, and every P1 fix)
```

## License

MIT.
