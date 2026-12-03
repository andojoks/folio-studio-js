import { theme, money, val, valV } from './_kit.js';

const THEMES = {
  teal: { accent: '#0f766e', accent2: '#14b8a6', tint: '#ecfdf5', ink: '#0f172a', muted: '#64748b' },
  indigo: { accent: '#3730a3', accent2: '#6366f1', tint: '#eef2ff', ink: '#0f172a', muted: '#64748b' },
  slate: { accent: '#1e293b', accent2: '#475569', tint: '#f1f5f9', ink: '#0f172a', muted: '#64748b' }
};

export default {
  themes: THEMES,
  title: 'Invoice',
  description: 'Clean invoice with gradient header, status badge, line items, tax and totals. The company logo is a replaceable image asset from the builder gallery. Themes: teal, indigo, slate.',
  docOptions: { size: 'A4', margin: 0, title: 'Invoice' },
  sample: {
    company: 'Savanna Digital Studio', logo: null, companyLines: ['27 Independence Road', 'Yaoundé, Cameroon', 'billing@savanna.example'],
    number: 'INV-2026-0142', issued: 'October 31, 2026', due: 'November 30, 2026', status: 'DUE',
    billTo: { name: 'Meridian Education Network', lines: ['Attn: Accounts Payable', '8 Boulevard de la Liberté', 'Douala, Cameroon'] },
    currency: '$',
    items: [
      { desc: 'Website redesign: discovery, wireframes and UI design', qty: 1, rate: 2400 },
      { desc: 'Front-end development (Nuxt.js) with CMS integration and a very long description to test wrapping across the column', qty: 1, rate: 3800 },
      { desc: 'Learning portal: certificate generation module', qty: 2, rate: 650 },
      { desc: 'Hosting & maintenance, 3 months', qty: 3, rate: 120 }
    ],
    taxRate: 0.0, discount: 200,
    notes: 'Payment is due within 30 days. Bank transfer details are listed below; please quote the invoice number as reference. Thank you for your business!',
    payment: ['Bank: Example Commercial Bank', 'Account name: Savanna Digital Studio', 'IBAN: CM00 0000 0000 0000 0000 0000']
  },
  validate(d, ctx) {
    for (const f of ['company', 'number', 'issued', 'due', 'status', 'currency', 'notes']) {
      d[f] = val(d, f, { kind: 'string', required: true }, ctx);
    }
    d.logo = val(d, 'logo', { allowNull: true }, ctx);
    d.companyLines = val(d, 'companyLines', { kind: 'array', required: true }, ctx)
      .map((c, i) => valV(c, `companyLines[${i}]`, { kind: 'string', required: true }, ctx));
    d.billTo = val(d, 'billTo', { kind: 'object', required: true }, ctx);
    d.billTo.name = val(d.billTo, 'name', { label: 'billTo.name', kind: 'string', required: true }, ctx);
    d.billTo.lines = val(d.billTo, 'lines', { label: 'billTo.lines', kind: 'array', required: true }, ctx)
      .map((l, i) => valV(l, `billTo.lines[${i}]`, { kind: 'string', required: true }, ctx));
    d.payment = val(d, 'payment', { kind: 'array', required: true }, ctx)
      .map((l, i) => valV(l, `payment[${i}]`, { kind: 'string', required: true }, ctx));
    d.taxRate = val(d, 'taxRate', { kind: 'number', required: true }, ctx);
    d.discount = val(d, 'discount', { kind: 'number' }, ctx);
    // A null items list used to throw a raw TypeError reading 'map' of null.
    d.items = val(d, 'items', { kind: 'array', required: true }, ctx);
    d.items = d.items.map((it, i) => {
      const o = typeof it === 'object' && it !== null ? it : {};
      return {
        desc: val(o, 'desc', { label: `items[${i}].desc`, kind: 'string', required: true }, ctx),
        qty: val(o, 'qty', { label: `items[${i}].qty`, kind: 'number', required: true }, ctx),
        rate: val(o, 'rate', { label: `items[${i}].rate`, kind: 'number', required: true }, ctx)
      };
    });
    return d;
  },
  render(doc, d, o = {}) {
    const T = theme(THEMES, o.theme, 'teal');
    let p = doc.addPage();
    const W = p.width, H = p.height, L = 56, R = W - 56;
    p.rect(0, 0, W, 190, { fill: p.linearGradient([T.accent, T.accent2], { angle: 120 }) });
    p.circle(W - 40, 20, 150, { fill: '#fff', opacity: 0.07 });
    p.circle(W - 150, 170, 90, { fill: '#fff', opacity: 0.06 });
    // a logo image asset sits top right, above the company name, when set
    if (d.logo) p.image(d.logo, R - 150, 22, 150, 36, { fit: 'contain' });
    p.text('INVOICE', L, 92, { font: 'Poppins', bold: true, size: 40, color: '#fff', letterSpacing: 6 });
    p.text(d.number, L, 120, { font: 'Poppins', size: 13, color: '#d1fae5', letterSpacing: 1 });
    p.text(d.company, R, 66, { align: 'right', font: 'Playfair Display', bold: true, size: 20, color: '#fff' });
    d.companyLines.forEach((c, i) => p.text(c, R, 88 + i * 15, { align: 'right', font: 'Poppins', size: 9.5, color: '#e6fffa' }));
    const badgeW = 86;
    p.rect(L, 142, badgeW, 26, { rx: 13, fill: '#fff' });
    p.text(d.status, L + badgeW / 2, 159.5, { align: 'center', font: 'Poppins', bold: true, size: 10.5, color: d.status === 'PAID' ? '#047857' : T.accent, letterSpacing: 1.5 });
    // meta + bill to
    let y = 236;
    p.text('BILLED TO', L, y, { font: 'Poppins', bold: true, size: 8.5, color: T.accent2, letterSpacing: 2 });
    p.text(d.billTo.name, L, y + 22, { font: 'Poppins', bold: true, size: 13, color: T.ink });
    d.billTo.lines.forEach((l, i) => p.text(l, L, y + 42 + i * 15, { font: 'Poppins', size: 10, color: T.muted }));
    const mx = W / 2 + 40;
    [['ISSUED', d.issued], ['DUE DATE', d.due]].forEach(([k, v], i) => {
      p.text(k, mx, y + i * 48, { font: 'Poppins', bold: true, size: 8.5, color: T.accent2, letterSpacing: 2 });
      p.text(v, mx, y + 20 + i * 48, { font: 'Poppins', size: 12.5, color: T.ink });
    });
    // items
    const cur = d.currency;
    const rows = d.items.map(it => ({ desc: it.desc, qty: it.qty, rate: money(it.rate, cur), amt: money(it.qty * it.rate, cur) }));
    const t = p.table({ x: L, y: 372, width: R - L, font: 'Poppins', fontSize: 10.5, padding: [10, 10],
      // Leave room for the totals/notes below; past this the table
      // paginates (auto) or is governed by onOverflow (off).
      bottom: H - 210,
      columns: [{ key: 'desc', title: 'Description', width: '1*' }, { key: 'qty', title: 'Qty', width: 50, align: 'center' }, { key: 'rate', title: 'Rate', width: 90, align: 'right' }, { key: 'amt', title: 'Amount', width: 100, align: 'right', style: { bold: true } }],
      rows, headerStyle: { fill: T.accent, color: '#fff', fontSize: 9.5 }, zebra: T.tint, border: '#e2e8f0', outer: false });
    p = t.page; // the table may have paginated: totals/notes go on its last page
    // totals
    const sub = d.items.reduce((a, it) => a + it.qty * it.rate, 0), disc = d.discount || 0, tax = (sub - disc) * (d.taxRate || 0), total = sub - disc + tax;
    let ty = t.y + 22; const tx = R - 230;
    const row = (k, v, strong) => { p.text(k, tx, ty, { font: 'Poppins', size: 10.5, color: T.muted }); p.text(v, R, ty, { align: 'right', font: 'Poppins', size: 10.5, color: T.ink, bold: strong }); ty += 22; };
    row('Subtotal', money(sub, cur));
    if (disc) row('Discount', '− ' + money(disc, cur));
    row(`Tax (${Math.round((d.taxRate || 0) * 100)}%)`, money(tax, cur));
    p.rect(tx - 14, ty - 8, 244, 44, { rx: 8, fill: p.linearGradient([T.accent, T.accent2], { angle: 90 }) });
    p.text('TOTAL DUE', tx, ty + 19, { font: 'Poppins', bold: true, size: 10, color: '#fff', letterSpacing: 1.5 });
    p.text(money(total, cur), R - 10, ty + 20, { align: 'right', font: 'Poppins', bold: true, size: 18, color: '#fff' });
    // notes + payment
    const ny = Math.max(ty + 90, 760);
    p.text('NOTES', L, ny, { font: 'Poppins', bold: true, size: 8.5, color: T.accent2, letterSpacing: 2 });
    p.textBlock(d.notes, { x: L, y: ny + 10, width: 300, font: 'Poppins', size: 9.5, color: T.muted, lineHeight: 1.55 });
    p.text('PAYMENT DETAILS', mx, ny, { font: 'Poppins', bold: true, size: 8.5, color: T.accent2, letterSpacing: 2 });
    d.payment.forEach((l, i) => p.text(l, mx, ny + 22 + i * 16, { font: 'Poppins', size: 9.5, color: T.ink }));
    p.rect(0, H - 10, W, 10, { fill: p.linearGradient([T.accent, T.accent2], { angle: 90 }) });
  }
};
