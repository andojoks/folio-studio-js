// Table drawing with measured row heights, flex column widths, zebra rows, spans and pagination.
export function drawTable(cv, o) {
  const { x = 0, width, columns, rows = [], fontSize = 11, padding = [6, 8], header = true, headerStyle = {}, zebra,
    border = '#d9d9d9', borderWidth = 0.75, vertical = false, outer = true, minRowHeight = 0, bottom, onOverflow,
    repeatHeader = true, color, font, lineHeight, rowStyle = {} } = o;
  const [padV, padH] = Array.isArray(padding) ? padding : [padding, padding];
  const fixed = columns.map(c => typeof c.width === 'number' ? c.width : 0);
  const flex = columns.map(c => typeof c.width === 'number' ? 0 : (parseFloat(c.width ?? '1') || 1));
  const unit = (width - fixed.reduce((a, b) => a + b, 0)) / (flex.reduce((a, b) => a + b, 0) || 1);
  const colW = columns.map((c, i) => fixed[i] || flex[i] * unit);
  const colX = []; { let a = x; for (const w of colW) { colX.push(a); a += w; } }
  const base = { fontSize, ...(color ? { fill: color } : {}), ...(font ? { fontFamily: font } : {}), ...(lineHeight ? { lineHeight } : {}) };
  let target = cv, y = o.y, segTop = y, onPage = 0;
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
    return { ...n, text: n.text == null ? '' : String(n.text) };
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
  rows.forEach((row, ri) => {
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
    if (bottom !== undefined && y + h + keep > bottom && onPage > (hasHeader ? 1 : 0) && onOverflow) {
      finishSegment(y);
      const next = onOverflow(target);
      target = next.page || target; y = next.y; segTop = y; onPage = 0;
      if (hasHeader && repeatHeader) headerRow();
    }
    const fill = row._fill ?? (zebra && ri % 2 === 1 ? zebra : undefined);
    // per-cell fills are painted over the row fill
    if (!isSpan && cells.some(c => c.fill)) {
      if (fill) target.rect(x, y, width, h, { fill });
      for (const c of cells) if (c.fill) target.rect(c.x, y, c.w, h, { fill: c.fill });
      drawRow(cells, null, h, false);
    } else drawRow(cells, fill, h, isSpan);
  });
  finishSegment(y);
  return { page: target, y, bottom: y, height: y - startY };
}
