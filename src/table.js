// Table drawing with measured row heights, flex column widths, zebra rows, spans and pagination.
import { FolioDocError } from './options.js';

const tableError = (message) => new FolioDocError('validation', 'table: ' + message);

export function drawTable(cv, o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw tableError('options must be an object');
  const { x = 0, width, columns, rows = [], fontSize = 11, padding = [6, 8], header = true, headerStyle = {}, zebra,
    border = '#d9d9d9', borderWidth = 0.75, vertical = false, outer = true, minRowHeight = 0, bottom, onOverflow,
    repeatHeader = true, color, font, lineHeight, rowStyle = {} } = o;
  if (!Number.isFinite(x)) throw tableError(`x must be a finite number, got ${JSON.stringify(x)}`);
  if (!(Number.isFinite(width) && width > 0)) throw tableError(`width is required and must be a positive number, got ${JSON.stringify(width)}`);
  if (!Array.isArray(columns) || !columns.length) throw tableError('columns must be a non-empty array of { key, title, width? }');
  if (!Array.isArray(rows)) throw tableError(`rows must be an array, got ${typeof rows}`);
  if (onOverflow !== undefined && typeof onOverflow !== 'function') throw tableError(`onOverflow must be a function returning { page, y }, got ${typeof onOverflow}`);
  if (bottom !== undefined && !(Number.isFinite(bottom) && bottom > 0)) throw tableError(`bottom must be a positive number, got ${JSON.stringify(bottom)}`);
  columns.forEach((c, i) => {
    if (!c || typeof c !== 'object') throw tableError(`columns[${i}] must be an object with a key`);
    if (c.key === undefined && c.title === undefined) throw tableError(`columns[${i}] needs a key (and usually a title)`);
    if (c.width !== undefined) {
      if (typeof c.width === 'number' && !(c.width > 0)) throw tableError(`columns[${i}] width must be a positive number, got ${JSON.stringify(c.width)}`);
      if (typeof c.width === 'string' && !/^\s*\d+(\.\d+)?\s*\*?\s*$/.test(c.width)) throw tableError(`columns[${i}] width must be a number or a flex value like '2*', got ${JSON.stringify(c.width)}`);
      if (typeof c.width !== 'number' && typeof c.width !== 'string') throw tableError(`columns[${i}] width must be a number or a flex value like '2*', got ${JSON.stringify(c.width)}`);
    }
  });
  const [padV, padH] = Array.isArray(padding) ? padding : [padding, padding];
  const fixed = columns.map(c => typeof c.width === 'number' ? c.width : 0);
  const flex = columns.map(c => typeof c.width === 'number' ? 0 : (parseFloat(c.width ?? '1') || 1));
  const fixedSum = fixed.reduce((a, b) => a + b, 0);
  if (fixedSum >= width) throw tableError(`fixed column widths sum to ${fixedSum}, which leaves no room in a table ${width} wide`);
  const unit = (width - fixedSum) / (flex.reduce((a, b) => a + b, 0) || 1);
  const colW = columns.map((c, i) => fixed[i] || flex[i] * unit);
  const colX = []; { let a = x; for (const w of colW) { colX.push(a); a += w; } }
  const base = { fontSize, ...(color ? { fill: color } : {}), ...(font ? { fontFamily: font } : {}), ...(lineHeight ? { lineHeight } : {}) };
  const doc = cv.doc;
  // Pagination: with pagination 'auto' and a bottom limit, a table with no
  // explicit onOverflow paginates itself onto fresh pages (header
  // repeated). With pagination 'off' the overflow is governed by
  // onOverflow: 'error' throws, 'warn'/'clip' stop after the rows that fit.
  const autoPaginate = doc?.docOptions?.pagination === 'auto';
  let target = cv, y = o.y, segTop = y, onPage = 0;
  let truncated = false;
  const startY = y;

  const cellOpts = (c, extra) => {
    const st = { ...base, ...(c.style || {}), ...extra };
    const out = {};
    for (const [k, v] of Object.entries(st)) out[k] = v;
    if (c.align && !out.align) out.align = c.align;
    return out;
  };
  const norm = (v) => (v && typeof v === 'object' && !Array.isArray(v) && 'text' in v) ? v : { text: v };
  const textOf = (c, row, i) => {
    let v = Array.isArray(row) ? row[i] : row[c.key];
    if (c.format && !(v && typeof v === 'object' && 'text' in v)) v = c.format(v, row);
    const n = norm(v);
    let text = n.text;
    if (text === null || text === undefined) text = '';
    else if (typeof text === 'number' && !Number.isFinite(text)) {
      // A NaN cell used to render as the word "NaN".
      if (doc?.docOptions?.validation === 'strict') throw tableError(`cell "${c.key}" is NaN (validation 'strict')`);
      doc?.warn?.(`table cell "${c.key}" is NaN; rendered as ""`);
      text = '';
    } else text = String(text);
    return { ...n, text };
  };
  const measure = (text, opts, w) => target.measureText(text, { width: w, ...opts }).height;

  const finishSegment = (endY) => {
    if (endY <= segTop) return;
    if (vertical) for (let i = 1; i < colX.length; i++) target.line(colX[i], segTop, colX[i], endY, { stroke: border, strokeWidth: borderWidth });
    if (outer) target.rect(x, segTop, width, endY - segTop, { fill: 'none', stroke: border, strokeWidth: borderWidth });
  };
  const drawRow = (cells, rowFill, h, span) => {
    if (rowFill) target.rect(x, y, width, h, { fill: rowFill });
    for (const c of cells) {
      target.textBlock(c.text, { x: c.x + padH, y: y + padV, width: c.w - 2 * padH, height: h - 2 * padV, valign: c.valign || 'middle', ...c.opts });
    }
    if (border && !span) target.line(x, y + h, x + width, y + h, { stroke: border, strokeWidth: borderWidth });
    y += h;
    onPage++;
  };
  const headerRow = () => {
    const hs = { bold: true, color: '#ffffff', ...headerStyle };
    const fill = hs.fill ?? '#222222'; delete hs.fill;
    const cells = columns.map((c, i) => ({ text: c.title ?? '', x: colX[i], w: colW[i], opts: cellOpts(c, { ...hs, color: hs.color, align: c.headerAlign || c.align }) }));
    const h = Math.max(minRowHeight, ...cells.map(c => measure(c.text, c.opts, c.w - 2 * padH))) + 2 * padV;
    drawRow(cells, fill, h, true);
  };
  const hasHeader = header && columns.some(c => c.title);
  if (hasHeader) headerRow();
  // Move to a fresh page for the next rows. Returns false when pagination
  // is off and the table must stop (rows that fit have been rendered).
  const nextPage = () => {
    if (!autoPaginate) {
      if (doc?._overflowAction) doc._overflowAction('Table', `more rows remain below y=${y} but the page ends at bottom=${bottom}`);
      truncated = true;
      return false;
    }
    finishSegment(y);
    let next;
    if (onOverflow) {
      next = onOverflow(target);
      if (!next || typeof next !== 'object' || !Number.isFinite(next.y)) {
        throw tableError('onOverflow must return { page, y } with a finite y — got ' + JSON.stringify(next));
      }
      target = next.page || target; y = next.y;
    } else {
      const np = doc.addPage();
      target = np; y = np.box.y;
    }
    segTop = y; onPage = 0;
    if (hasHeader && repeatHeader) headerRow();
    return true;
  };
  for (let ri = 0; ri < rows.length; ri++) {
    const row = rows[ri];
    const isSpan = row && row._span !== undefined;
    const rs = { ...rowStyle, ...(row._style || {}) };
    let cells;
    if (isSpan) cells = [{ text: String(row._span), x, w: width, opts: { ...base, bold: true, ...rs, align: rs.align || 'left' } }];
    else cells = columns.map((c, i) => {
      const t = textOf(c, row, i), { text, fill, valign, ...own } = t;
      return { text, x: colX[i], w: colW[i], valign, fill, opts: cellOpts(c, { ...rs, ...own }) };
    });
    const h = Math.max(minRowHeight, ...cells.map(c => measure(c.text, c.opts, c.w - 2 * padH))) + 2 * padV;
    const keep = isSpan ? Math.round(fontSize * 1.4 + 2 * padV) : 0; // keep section headings with their first row
    // The old guard (onPage > (hasHeader ? 1 : 0)) skipped pagination for
    // the first row, so it could overflow the page even with `bottom` set.
    if (bottom !== undefined && y + h + keep > bottom && (onOverflow || autoPaginate || doc?._overflowAction)) {
      if (!nextPage()) break;
    }
    const fill = row._fill ?? (zebra && ri % 2 === 1 ? zebra : undefined);
    // per-cell fills are painted over the row fill
    if (!isSpan && cells.some(c => c.fill)) {
      if (fill) target.rect(x, y, width, h, { fill });
      for (const c of cells) if (c.fill) target.rect(c.x, y, c.w, h, { fill: c.fill });
      drawRow(cells, null, h, false);
    } else drawRow(cells, fill, h, isSpan);
  }
  finishSegment(y);
  // NOTE: `page` is the live Page object (the last page the table drew on),
  // so this result is not JSON-serializable — use { y, bottom, height } for
  // serialisable summaries, and `page` when you need to keep drawing.
  return { page: target, y, bottom: y, height: y - startY, truncated };
}
