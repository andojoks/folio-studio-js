import { theme, goldGradient, starPoints, initials, val } from './_kit.js';
import { FolioDocError } from '../src/options.js';

const THEMES = {
  navy: { paper: '#fdfaf0', ink: '#1b2a49', accent: '#1b2a49', soft: '#e8dfc2', edge: '#e6d9a8', ribbon: '#8c1c2b' },
  emerald: { paper: '#f7fbf8', ink: '#0e3b2e', accent: '#0e5a43', soft: '#cfe6d8', edge: '#bfdcca', ribbon: '#0e3b2e' },
  burgundy: { paper: '#fcf7f4', ink: '#4a1020', accent: '#7b1e3a', soft: '#ead2cc', edge: '#e5c6bd', ribbon: '#1b2a49' }
};

function corner(c, gold) {
  for (const [r, w] of [[34, 2.6], [50, 1.4], [66, 0.8]]) c.path(`M${44 + r} 44 A${r} ${r} 0 0 1 44 ${44 + r}`, { fill: 'none', stroke: gold, strokeWidth: w });
  c.polygon([[44, 28], [50, 44], [44, 60], [38, 44]], { fill: gold });
  c.polygon([[28, 44], [44, 38], [60, 44], [44, 50]], { fill: gold });
}

export default {
  themes: THEMES,
  title: 'Certificate',
  description: 'Landscape award certificate with ornate border, seal, script recipient name and signature lines. The school logo, seal and signatories\' signatures are replaceable image assets from the builder gallery. Themes: navy, emerald, burgundy.',
  docOptions: { size: 'A4', orientation: 'landscape', margin: 0, title: 'Certificate' },
  sample: {
    organization: 'Northfield Academy of Sciences',
    logo: null, sealImage: null,
    title: 'Certificate',
    subtitle: 'of Achievement',
    presentedTo: 'This certificate is proudly presented to',
    recipient: 'Amara Nkemelu',
    reason: 'for outstanding performance and dedication in the Advanced Mathematics Programme, achieving the highest distinction in the class of 2026.',
    date: 'June 14, 2026',
    certificateNo: 'NAS-2026-00417',
    signatories: [{ name: 'Dr. Helena Okoro', role: 'Principal', signature: 'Helena Okoro', signatureImage: null }, { name: 'Prof. Daniel Mbeki', role: 'Head of Mathematics', signature: 'D. Mbeki', signatureImage: null }]
  },
  validate(d, ctx) {
    for (const f of ['organization', 'title', 'subtitle', 'presentedTo', 'recipient', 'reason', 'date', 'certificateNo']) {
      d[f] = val(d, f, { kind: 'string', required: true }, ctx);
    }
    // Image slots: null means "no image" and never throws.
    for (const f of ['logo', 'sealImage']) d[f] = val(d, f, { allowNull: true }, ctx);
    d.signatories = val(d, 'signatories', { kind: 'array', required: true }, ctx);
    d.signatories = d.signatories.map((s, i) => {
      const o = typeof s === 'object' && s !== null ? s : {};
      return {
        name: val(o, 'name', { label: `signatories[${i}].name`, kind: 'string', required: true }, ctx),
        role: val(o, 'role', { label: `signatories[${i}].role`, kind: 'string', required: true }, ctx),
        signature: val(o, 'signature', { label: `signatories[${i}].signature`, kind: 'string' }, ctx),
        signatureImage: val(o, 'signatureImage', { label: `signatories[${i}].signatureImage`, allowNull: true }, ctx)
      };
    });
    // The old code silently dropped every signatory past the second
    // (sigs.slice(0, 2)). Up to four now render, spread across the page;
    // more than that does not fit the layout.
    if (d.signatories.length > 4) {
      if (ctx.mode === 'strict') throw new FolioDocError('validation', `Template data field "signatories" has ${d.signatories.length} entries; at most 4 fit on a certificate (validation 'strict')`);
      ctx.doc.warn(`Certificate has ${d.signatories.length} signatories; only the first 4 fit and the rest were dropped`);
      d.signatories = d.signatories.slice(0, 4);
    }
    if (!d.signatories.length) {
      if (ctx.mode === 'strict') throw new FolioDocError('validation', 'Template data field "signatories" must be a non-empty array (validation \'strict\')');
      ctx.doc.warn('Certificate has no signatories; the signature block was left empty');
    }
    return d;
  },
  render(doc, d, o = {}) {
    const T = theme(THEMES, o.theme, 'navy');
    const p = doc.addPage({ background: T.paper });
    const W = p.width, H = p.height, cx = W / 2;
    const gold = goldGradient(p);
    // --- texture + vignette
    const tex = p.layer('texture', { order: -900 });
    const tile = tex.pattern(14, 14, (t) => { t.path('M0 7 L7 0 L14 7 L7 14 Z', { fill: 'none', stroke: T.ink, strokeWidth: 0.4, strokeOpacity: 0.07 }); });
    tex.rect(0, 0, W, H, { fill: tile });
    tex.rect(0, 0, W, H, { fill: tex.radialGradient([[0, '#ffffff', 0], [0.65, '#ffffff', 0], [1, T.edge, 0.55]], { r: '75%' }) });
    // --- frame
    p.rect(26, 26, W - 52, H - 52, { fill: 'none', stroke: gold, strokeWidth: 6 });
    p.rect(40, 40, W - 80, H - 80, { fill: 'none', stroke: T.accent, strokeWidth: 1.2 });
    p.rect(46, 46, W - 92, H - 92, { fill: 'none', stroke: gold, strokeWidth: 0.8 });
    corner(p, gold);
    corner(p.group({ transform: `translate(${W} 0) scale(-1 1)` }), gold);
    corner(p.group({ transform: `translate(0 ${H}) scale(1 -1)` }), gold);
    corner(p.group({ transform: `translate(${W} ${H}) scale(-1 -1)` }), gold);
    // --- heading
    if (d.logo) p.image(d.logo, cx - 60, 52, 120, 44, { fit: 'contain' });
    p.text(d.organization.toUpperCase(), cx, 118, { align: 'center', font: 'Cinzel', size: 15, letterSpacing: 5, color: T.accent, bold: true });
    p.text(d.title, cx, 196, { align: 'center', font: 'Cinzel', size: 70, bold: true, color: T.ink, letterSpacing: 3 });
    p.text(d.subtitle.toUpperCase(), cx, 240, { align: 'center', font: 'Cinzel', size: 21, letterSpacing: 11, bold: true, color: '#b8890f' });
    // divider
    p.line(cx - 170, 268, cx - 18, 268, { stroke: '#b8890f', strokeWidth: 1.2 });
    p.line(cx + 18, 268, cx + 170, 268, { stroke: '#b8890f', strokeWidth: 1.2 });
    p.polygon([[cx, 260], [cx + 8, 268], [cx, 276], [cx - 8, 268]], { fill: gold });
    p.text(d.presentedTo, cx, 312, { align: 'center', font: 'Lora', italic: true, size: 17, color: '#555' });
    // recipient
    p.text(d.recipient, cx, 392, { align: 'center', font: 'Great Vibes', size: 80, color: T.accent });
    p.line(cx - 250, 408, cx + 250, 408, { stroke: '#b8890f', strokeWidth: 1.4 });
    p.textBlock(d.reason, { x: cx - 330, y: 428, width: 660, align: 'center', font: 'Lora', size: 16, lineHeight: 1.6, color: '#333' });
    // --- seal with ribbons (a seal image asset replaces the drawn seal)
    const sy = 596;
    if (d.sealImage) {
      p.image(d.sealImage, cx - 62, sy - 62, 124, 124, { fit: 'contain' });
    } else {
      p.polygon([[cx - 34, sy + 30], [cx - 6, sy + 36], [cx - 22, sy + 108], [cx - 36, sy + 92], [cx - 56, sy + 98]], { fill: T.ribbon });
      p.polygon([[cx + 34, sy + 30], [cx + 6, sy + 36], [cx + 22, sy + 108], [cx + 36, sy + 92], [cx + 56, sy + 98]], { fill: T.ribbon, opacity: 0.92 });
      p.polygon(starPoints(cx, sy, 62, 55, 30), { fill: gold, stroke: '#8f6a0a', strokeWidth: 0.6 });
      p.circle(cx, sy, 46, { fill: 'none', stroke: '#fff', strokeWidth: 1.6, strokeOpacity: 0.85 });
      p.circle(cx, sy, 40, { fill: 'none', stroke: '#fff', strokeWidth: 0.8, strokeOpacity: 0.7, dash: [2, 3] });
      p.text(initials(d.organization), cx, sy + 10, { align: 'center', font: 'Cinzel', size: 28, bold: true, color: '#fff', opacity: 0.95 });
    }
    // --- signatures (a signature image asset replaces the script text)
    const sigs = d.signatories || [];
    const slots = sigs.length === 1 ? [cx - 120]
      : sigs.length === 2 ? [150, W - 150 - 240]
      : sigs.map((_, i) => 60 + i * (W - 120 - 240) / (sigs.length - 1));
    sigs.forEach((s, i) => {
      const x = slots[i] ?? slots[0];
      if (s.signatureImage) p.image(s.signatureImage, x + 40, 610, 160, 38, { fit: 'contain' });
      else if (s.signature) p.text(s.signature, x + 120, 640, { align: 'center', font: 'Pinyon Script', size: 38, color: T.accent });
      p.line(x, 652, x + 240, 652, { stroke: T.ink, strokeWidth: 0.9 });
      p.text(s.name, x + 120, 672, { align: 'center', font: 'Poppins', bold: true, size: 12.5, color: T.ink });
      p.text(s.role, x + 120, 689, { align: 'center', font: 'Poppins', size: 10.5, color: '#666' });
    });
    p.text(`Awarded ${d.date}   ·   No. ${d.certificateNo}`, cx, H - 62, { align: 'center', font: 'Poppins', size: 9.5, color: '#777', letterSpacing: 0.6 });
  }
};
