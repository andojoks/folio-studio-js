# Changelog

## 1.1.0

Production-readiness release. Same option names/values as the builder
(`js/doc-options.js`) and the PHP port — `preset`, `pagination`,
`onOverflow`, `validation`, `missingFont` and the `strict` / `lenient` /
`single-page` / `draft` presets agree across all three.

### New: document options + presets

- `new Folio({ preset })` / `Folio.fromTemplate(name, data, { preset, … })`
  accept `pagination` (`'auto'` | `'off'`, default `'auto'`), `onOverflow`
  (`'error'` | `'warn'` | `'clip'`), `validation` (`'strict'` | `'lenient'`,
  default `'strict'`) and `missingFont` (`'error'` | `'warn'`). Any
  explicitly passed option overrides the preset.
- Presets: `strict` (production default — everything fails loudly),
  `lenient` (coerce + warn), `single-page` (pagination off, overflow is an
  error — certificates, ID cards), `draft` (pagination off, clip silently).
- `textBlock` now flows across pages at line boundaries with pagination
  `'auto'`; tables paginate between rows (header repeated) even without an
  explicit `onOverflow`. With pagination `'off'`, overflow is governed by
  `onOverflow`: `'error'` throws a `FolioDocError` (code `'overflow'`),
  `'warn'` renders what fits and marks `doc.overflowed` / `doc.warnings`,
  `'clip'` renders what fits silently. A single unbreakable element taller
  than a page is governed by `onOverflow` even with pagination on.
- All six bundled templates honour the options. The certificate renders up
  to four signatories (it used to silently drop the third).

### New: Spec (`src/spec.js`)

- The JS engine now owns the declarative document model: `Spec.buildDoc`,
  `Folio.fromSpec`, `newProject` / `newPage` / `newElement`, `getPath`,
  `bindText`, `paintOf`, `drawElement` — the same model as PHP
  `Spec::buildDoc` and the builder's `model.js buildDoc`, so the model no
  longer lives in three places that can diverge.

### Fixes

- `parseXML` can no longer hang on truncated CDATA, and throws named
  `FolioDocError` (`code: 'xml'`) for a lone `<` at EOF, mismatched /
  unclosed tags, unterminated comments / processing instructions and
  invalid character references (`&#x110000;`, lone surrogates).
- Template data is deep-merged (a partial `{ student: { name } }` no longer
  wipes the other student fields) and validated at `fromTemplate` time:
  strict throws a named error for null/undefined/NaN values, missing
  required fields, bad grade codes and zero-credit courses; lenient coerces
  to `''` with a warning on `doc.warnings`. `null` / `undefined` / `NaN`
  are never rendered as text.
- XSS/markup breakout: `<style>` / `<script>` bodies are escaped on
  serialise so they cannot terminate their own element; imported SVG
  (`Canvas.svg`, `addSVGPage`) is sanitised (`<script>`, `<foreignObject>`,
  `on*` attributes, `javascript:`/`data:text/html`/`vbscript:` URIs
  stripped) and its ids are namespaced per document; `link()` rejects
  `javascript:`/`data:`/`vbscript:` hrefs; PDF link annotations only accept
  safe schemes. `{{{raw}}}` is documented as trusted-input-only.
- Non-Latin text: per-character font fallback (a mixed-script run renders
  each character with a font that covers it). When no registered font covers
  a character, strict throws a named `missing-font` error instead of
  silently emitting tofu; lenient warns and renders `.notdef`. Arabic/RTL
  layout and complex shaping (ligatures, ZWJ emoji) are documented as
  unsupported.
- `text()` / `textBlock()` validate `align` (`justify` is rejected for
  single-line `text()`); `_line()` counts lines (including `<br>` breaks)
  and empty text is 0 lines / 0 height in both `_line` and `_block`.
- Missing fonts warn (lenient) or throw (strict) instead of silently
  falling back, including a requested weight/style that is not registered.
- `textBlock` `height` is a minimum: `valign: bottom/middle` in a
  too-short box clamps to the box top and warns instead of starting above
  the box.
- Gradient / pattern / clip ids: caller-supplied ids are namespaced per
  document, and imported SVG ids are rewritten on import, so two `lg1` defs
  can no longer collide; the PDF shading cache is keyed by the gradient
  element, not its id.
- Images: `image()` requires explicit `w`/`h` when the size cannot be
  measured (remote URL, SVG source) instead of emitting `NaN` dimensions;
  broken data URIs throw a named `image` error instead of a raw
  `DOMException`. (PDF export of remote images still throws the clear
  "Remote images are not fetched" error.)
- Tables validate columns / width / `onOverflow` returns with named errors;
  the first row can now paginate; empty `columns: []` is a named error.
- SVG `textMode: 'text'` embeds font **subsets** (only the glyphs used),
  not whole font files; a CFF font falls back to live text for that element
  only instead of flipping the whole document to text mode mid-walk.
- Constructor/option validation: `new Folio(null)`, `fromTemplate(…, null)`,
  bad `size` / `margin` / `orientation` and bad `defaults` throw named
  validation errors instead of producing `NaN` pages.
- Cryptic errors replaced with named ones: `textBlock(null)` /
  `measureText(null)`, `addFont` with garbage bytes, `registerTemplate`
  without a `render` function.
- `bindTemplate`: numeric/date filters return `''` for invalid input
  instead of `"NaN"` / `"$NaN"` / `"Invalid Date"`; `{{#each}}` rejects
  non-array/non-object input; unclosed/mismatched blocks throw;
  `{{constructor}}` no longer leaks via the prototype chain;
  `{{@index}}` values are escaped.
- Truncated JPEG/PNG parsing throws instead of looping forever
  (`parseJPEG` length guard) or dereferencing `null` (palette PNG without
  `PLTE`).
- `addFont` accepts a `data:` URI source, as the README always promised.
- `latin1()` throws on characters outside Latin-1 instead of silently
  truncating them.
- Public API: `toDataURI`, `imageSize`, `TextLayout`, `StyleSheet` /
  `computeStyle`, `exportSVG`, `PDFRenderer`, `drawTable`, `Spec`,
  `FolioDocError`, `resolveDocOptions`, `DOC_PRESETS`, `deepMerge` and
  `serialize` are now exported from the package entry point.
- Performance: resolved trees are cached per page (invalidated on
  mutation), word widths are memoised, and `maxTextLength` is an optional
  documented size guard for very large text blocks.

### Notes

- No `package-lock.json` is shipped (no `npm install` was run for this
  release); the package has zero dependencies.
- `drawTable` still returns the live `Page` object as `result.page` (so the
  result is not JSON-serializable); use `{ y, bottom, height }` for
  serialisable summaries. This is documented in the README.
- Remote images behave differently per renderer by design: SVG passes
  remote URLs through (the browser loads them); PDF throws
  "Remote images are not fetched". Embed images as data URIs for PDF.
