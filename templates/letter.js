import { theme, val, valV } from './_kit.js';

const THEMES = {
  classic: { accent: '#1f3a5f', accent2: '#c8a24a', text: '#262626', muted: '#6b7280' },
  forest: { accent: '#1d4d3a', accent2: '#b08d57', text: '#222', muted: '#6b7280' },
  plum: { accent: '#4b2a63', accent2: '#d08c60', text: '#242424', muted: '#6b7280' }
};

export default {
  themes: THEMES,
  title: 'Business letter',
  description: 'Formal letter with letterhead, recipient block, subject line, justified body, handwritten signature and footer. The letterhead logo and the signature are replaceable image assets from the builder gallery. Themes: classic, forest, plum.',
  docOptions: { size: 'A4', margin: 0, title: 'Letter' },
  sample: {
    org: 'Northfield Academy', logo: null, tagline: 'EDUCATION · RESEARCH · COMMUNITY',
    contact: ['12 Garden Avenue, Bonanjo', 'Douala, Cameroon', '+237 600 000 000', 'office@northfield.example'],
    date: 'October 31, 2026',
    recipient: ['Mr. & Mrs. Tabi Ewane', '45 Rue des Palmiers', 'Akwa, Douala'],
    reference: 'Ref: NA/ADM/2026/118',
    subject: 'Admission offer for the 2026–2027 academic year',
    salutation: 'Dear Mr. and Mrs. Ewane,',
    paragraphs: [
      'It is with great pleasure that we write to confirm that your daughter, Naomi Ewane, has been offered a place in Form Three at Northfield Academy for the 2026–2027 academic year. Her entrance assessment results and the interview with our admissions panel were both exceptional.',
      'To secure the place, please complete the enrolment form enclosed with this letter and settle the registration fee no later than November 20, 2026. Our bursar will be glad to discuss instalment plans or scholarship options should you need them.',
      'Orientation for new students takes place on the first Monday of January. Parents are warmly invited to join us for a short welcome session at 9:00 a.m. in the main hall, followed by a tour of the science and arts buildings.',
      'We look forward to welcoming Naomi to our community and thank you for the confidence you have placed in us.'
    ],
    closing: 'Yours sincerely,',
    signature: 'Helena Okoro', signatureImage: null, signer: 'Dr. Helena Okoro', signerTitle: 'Principal',
    enclosures: 'Enclosures: Enrolment form, fee schedule, school calendar',
    footer: 'Northfield Academy · Registered institution No. 0417 · www.northfield.example'
  },
  validate(d, ctx) {
    for (const f of ['org', 'tagline', 'date', 'reference', 'subject', 'salutation', 'closing', 'signer', 'signerTitle', 'footer']) {
      d[f] = val(d, f, { kind: 'string', required: true }, ctx);
    }
    d.enclosures = val(d, 'enclosures', { kind: 'string' }, ctx);
    d.signature = val(d, 'signature', { kind: 'string' }, ctx);
    d.logo = val(d, 'logo', { allowNull: true }, ctx);
    d.signatureImage = val(d, 'signatureImage', { allowNull: true }, ctx);
    // A null recipient / paragraphs used to throw a raw TypeError inside
    // render (reading 'forEach'/'map' of null).
    d.contact = val(d, 'contact', { kind: 'array', required: true }, ctx)
      .map((c, i) => valV(c, `contact[${i}]`, { kind: 'string', required: true }, ctx));
    d.recipient = val(d, 'recipient', { kind: 'array', required: true }, ctx)
      .map((r, i) => valV(r, `recipient[${i}]`, { kind: 'string', required: true }, ctx));
    d.paragraphs = val(d, 'paragraphs', { kind: 'array', required: true }, ctx)
      .map((para, i) => valV(para, `paragraphs[${i}]`, { kind: 'string', required: true }, ctx));
    return d;
  },
  render(doc, d, o = {}) {
    const T = theme(THEMES, o.theme, 'classic');
    let p = doc.addPage();
    const W = p.width, H = p.height, L = 72, R = W - 72;
    p.rect(0, 0, W, 14, { fill: p.linearGradient([T.accent, T.accent, T.accent2], { angle: 90 }) });
    // letterhead — a logo image sits left of the organisation name when set
    const headX = d.logo ? L + 126 : L;
    if (d.logo) p.image(d.logo, L, 36, 110, 34, { fit: 'contain' });
    p.text(d.org, headX, 74, { font: 'Playfair Display', size: 28, bold: true, color: T.accent });
    p.text(d.tagline, headX, 94, { font: 'Poppins', size: 8.5, letterSpacing: 2.2, color: T.accent2, bold: true });
    d.contact.forEach((c, i) => p.text(c, R, 56 + i * 15, { align: 'right', font: 'Poppins', size: 9.5, color: T.muted }));
    p.line(L, 124, R, 124, { stroke: T.accent, strokeWidth: 1.2 });
    p.line(L, 128, R, 128, { stroke: T.accent2, strokeWidth: 0.6 });
    let y = 168;
    p.text(d.date, R, y, { align: 'right', font: 'Lora', size: 12, color: T.text });
    d.recipient.forEach((r, i) => { p.text(r, L, y + i * 18, { font: 'Lora', size: 12.5, bold: i === 0, color: T.text }); });
    y += d.recipient.length * 18 + 8;
    p.text(d.reference, L, y + 6, { font: 'Poppins', size: 9.5, color: T.muted });
    y += 40;
    const sub = p.textBlock(d.subject, { x: L, y, width: R - L, font: 'Playfair Display', bold: true, size: 15.5, color: T.accent, lineHeight: 1.3 });
    p = sub.page; // a long subject/body can paginate: keep drawing on the last page used
    p.line(L, sub.bottom + 8, L + 60, sub.bottom + 8, { stroke: T.accent2, strokeWidth: 2 });
    y = sub.bottom + 32;
    p.text(d.salutation, L, y, { font: 'Lora', size: 12.5, color: T.text });
    y += 18;
    for (const para of d.paragraphs) {
      const t = p.textBlock(para, { x: L, y, width: R - L, font: 'Lora', size: 12.5, lineHeight: 1.6, align: 'justify', color: T.text });
      p = t.page;
      y = t.bottom + 12;
    }
    y += 14;
    p.text(d.closing, L, y, { font: 'Lora', size: 12.5, color: T.text });
    // a signature image asset replaces the script signature when set
    if (d.signatureImage) p.image(d.signatureImage, L, y + 14, 150, 44, { fit: 'contain' });
    else p.text(d.signature, L, y + 58, { font: 'Pinyon Script', size: 42, color: T.accent });
    p.text(d.signer, L, y + 86, { font: 'Lora', bold: true, size: 12.5, color: T.text });
    p.text(d.signerTitle, L, y + 103, { font: 'Lora', size: 11.5, color: T.muted });
    if (d.enclosures) p.text(d.enclosures, L, y + 140, { font: 'Poppins', size: 9, italic: true, color: T.muted });
    // footer
    p.line(L, H - 66, R, H - 66, { stroke: '#d4d4d8', strokeWidth: 0.8 });
    p.text(d.footer, W / 2, H - 46, { align: 'center', font: 'Poppins', size: 8.5, color: T.muted, letterSpacing: 0.3 });
    p.rect(0, H - 8, W, 8, { fill: T.accent });
  }
};
