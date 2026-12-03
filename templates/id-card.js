import { theme, initials, val } from './_kit.js';

const THEMES = {
  azure: { a: '#0b3c8a', b: '#1ea0f2', ink: '#0f172a', muted: '#64748b' },
  amber: { a: '#7c2d12', b: '#f59e0b', ink: '#1c1917', muted: '#78716c' }
};
function bars(p, x, y, w, h, str) {
  let seed = 7; for (const ch of str) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  let cx = x; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
  while (cx < x + w - 3) { const bw = 1 + Math.floor(rnd() * 3); p.rect(cx, y, bw, h, { fill: '#111' }); cx += bw + 1 + Math.floor(rnd() * 2); }
}

export default {
  themes: THEMES,
  title: 'Student / staff ID card',
  description: 'CR80 two-sided ID card (front and back) with a school logo, profile photo, holder signature and issuing-authority signature — all replaceable image assets from the builder gallery — plus a decorative bar pattern. Themes: azure, amber.',
  docOptions: { size: 'ID', orientation: 'landscape', margin: 0, title: 'ID Card' },
  sample: { org: 'Northfield Academy', role: 'STUDENT', name: 'Naomi Ewane', id: 'NA-2024-0381', cls: 'Form 4 Science', valid: '07 / 2027', blood: 'O+', phone: '+237 600 000 000',
    address: '12 Garden Avenue, Bonanjo, Douala', back: 'This card is the property of Northfield Academy. If found, please return it to the address above. Not transferable.',
    logo: null, photo: null, signatureImage: null, authoritySignatureImage: null, authorityName: 'Dr. Helena Okoro' },
  validate(d, ctx) {
    for (const f of ['org', 'role', 'name', 'id', 'cls', 'valid', 'blood', 'phone', 'address', 'back', 'authorityName']) {
      d[f] = val(d, f, { kind: 'string', required: true }, ctx);
    }
    for (const f of ['logo', 'photo', 'signatureImage', 'authoritySignatureImage']) d[f] = val(d, f, { allowNull: true }, ctx);
    return d;
  },
  render(doc, d, o = {}) {
    const T = theme(THEMES, o.theme, 'azure');
    // ---- front
    let p = doc.addPage(); const W = p.width, H = p.height;
    p.rect(0, 0, W, H, { fill: '#ffffff' });
    p.rect(0, 0, W, 62, { fill: p.linearGradient([T.a, T.b], { angle: 100 }) });
    p.circle(W - 10, -8, 60, { fill: '#fff', opacity: 0.1 });
    // logo in the header: a real logo image when one is set, the school
    // initial in a circle otherwise.
    if (d.logo) {
      p.rect(10, 11, 40, 40, { rx: 8, fill: '#fff' });
      p.image(d.logo, 13, 14, 34, 34, { fit: 'contain' });
    } else {
      p.circle(30, 31, 17, { fill: '#fff' });
      p.text(initials(d.org)[0], 30, 39, { align: 'center', font: 'Playfair Display', bold: true, size: 22, color: T.a });
    }
    p.text(d.org, 56, 30, { font: 'Playfair Display', bold: true, size: 15, color: '#fff' });
    p.text(d.role + ' IDENTITY CARD', 56, 46, { font: 'Poppins', size: 6.5, letterSpacing: 1.8, color: '#dbeafe' });
    // photo with a gradient frame, then the holder's signature below it
    const px = 22, py = 76, pw = 80, ph = 92;
    p.rect(px - 3, py - 3, pw + 6, ph + 6, { rx: 8, fill: p.linearGradient([T.a, T.b], { angle: 135 }) });
    if (d.photo) p.image(d.photo, px, py, pw, ph, { fit: 'cover', clip: 6 });
    else {
      p.rect(px, py, pw, ph, { rx: 6, fill: '#e2e8f0' });
      p.circle(px + pw / 2, py + 34, 18, { fill: '#94a3b8' });
      p.path(`M${px + 8} ${py + ph} C${px + 10} ${py + 60} ${px + pw - 10} ${py + 60} ${px + pw - 8} ${py + ph} Z`, { fill: '#94a3b8' });
    }
    if (d.signatureImage) p.image(d.signatureImage, px, 170, pw, 16, { fit: 'contain' });
    p.line(px, 188, px + pw, 188, { stroke: '#94a3b8', strokeWidth: 0.7 });
    p.text('HOLDER', px + pw / 2, 195, { align: 'center', font: 'Poppins', size: 5, letterSpacing: 1, color: T.muted });
    // details, to the right of the photo
    const x = px + pw + 16;
    p.text(d.name, x, 96, { font: 'Poppins', bold: true, size: 15, color: T.ink });
    p.line(x, 104, x + 62, 104, { stroke: T.b, strokeWidth: 1.6 });
    [['ID NO.', d.id], ['CLASS', d.cls], ['VALID UNTIL', d.valid], ['BLOOD GROUP', d.blood]].forEach(([k, v], i) => {
      p.text(k, x, 118 + i * 14, { font: 'Poppins', bold: true, size: 6, letterSpacing: 1.2, color: T.b });
      p.text(v, x + 62, 118 + i * 14, { font: 'Poppins', size: 8.5, color: T.ink });
    });
    // a small diamond accent, bottom right
    p.polygon([[W - 22, 178], [W - 16, 184], [W - 22, 190], [W - 28, 184]], { fill: T.b, opacity: 0.3 });
    p.polygon([[W - 34, 186], [W - 30, 190], [W - 34, 194], [W - 38, 190]], { fill: T.a, opacity: 0.25 });
    p.rect(0, H - 6, W, 6, { fill: p.linearGradient([T.a, T.b], { angle: 90 }) });
    // ---- back
    p = doc.addPage();
    p.rect(0, 0, W, H, { fill: '#f8fafc' });
    p.rect(0, 22, W, 30, { fill: '#111827' });
    p.textBlock(d.back, { x: 22, y: 66, width: W - 44, font: 'Poppins', size: 7.5, lineHeight: 1.5, color: T.muted, align: 'center' });
    p.text('EMERGENCY CONTACT', 22, 128, { font: 'Poppins', bold: true, size: 6.5, letterSpacing: 1.6, color: T.b });
    p.text(d.phone, 22, 142, { font: 'Poppins', size: 10, bold: true, color: T.ink });
    p.textBlock(d.address, { x: 22, y: 150, width: 120, font: 'Poppins', size: 7.5, color: T.muted });
    p.rect(W - 170, 118, 148, 52, { rx: 6, fill: '#fff', stroke: '#e2e8f0' });
    bars(p, W - 160, 126, 128, 26, d.id);
    p.text(d.id, W - 96, 164, { align: 'center', font: 'Poppins', size: 7, letterSpacing: 2, color: T.ink });
    // issuing-authority signature at the bottom
    if (d.authoritySignatureImage) p.image(d.authoritySignatureImage, 22, 172, 110, 16, { fit: 'contain' });
    p.line(22, 188, 132, 188, { stroke: '#94a3b8', strokeWidth: 0.7 });
    p.text('AUTHORISED SIGNATORY', 77, 195, { align: 'center', font: 'Poppins', size: 5, letterSpacing: 1, color: T.muted });
    p.rect(0, H - 6, W, 6, { fill: p.linearGradient([T.a, T.b], { angle: 90 }) });
  }
};
