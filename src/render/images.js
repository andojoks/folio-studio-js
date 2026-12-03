// JPEG / PNG parsing for PDF embedding. Everything pure JS (PNG with alpha needs inflate: see util/zlib.js).
import { toU8, fromBase64, concat, hex, nodeModule } from '../util/bytes.js';
import { inflate, deflate } from '../util/zlib.js';

/** Load bytes from a data: URI, or (Node) a file path. */
export function loadImageBytes(href) {
  if (href.startsWith('data:')) {
    const comma = href.indexOf(',');
    const meta = href.slice(5, comma), body = href.slice(comma + 1);
    return /;base64/i.test(meta) ? fromBase64(body) : new TextEncoder().encode(decodeURIComponent(body));
  }
  if (/^https?:/i.test(href)) throw new Error('Remote images are not fetched. Pass the image bytes or a data: URI: ' + href.slice(0, 60));
  const fs = nodeModule('fs');
  if (!fs) throw new Error('Cannot load image from path in this environment: ' + href);
  return new Uint8Array(fs.readFileSync(href));
}

export function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  const head = new TextDecoder().decode(b.subarray(0, 200)).toLowerCase();
  if (head.includes('<svg') || head.includes('<?xml')) return 'svg';
  return null;
}

export function parseJPEG(b) {
  let i = 2, adobe = false;
  while (i < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    // A truncated marker used to yield len = NaN, then i += 2 + len kept i
    // NaN forever (an infinite loop, same class as the parseXML hang).
    if (i + 3 >= b.length) throw new Error('Invalid JPEG: truncated marker at offset ' + i);
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (!Number.isFinite(len) || len < 2) throw new Error('Invalid JPEG: bad segment length at offset ' + i);
    if (m === 0xee && i + 5 < b.length && b[i + 4] === 0x41 && b[i + 5] === 0x64) adobe = true;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (i + 9 >= b.length) throw new Error('Invalid JPEG: truncated frame header');
      return { kind: 'jpeg', height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9], adobe, data: b };
    }
    i += 2 + len;
  }
  throw new Error('Invalid JPEG');
}

const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

export function parsePNG(b) {
  let o = 8, ihdr = null, plte = null, trns = null;
  const idat = [];
  while (o < b.length) {
    if (o + 8 > b.length) throw new Error('Invalid PNG: truncated chunk header');
    const len = be32(b, o), type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
    if (len > b.length - o - 12) throw new Error(`Invalid PNG: ${type} chunk length ${len} overruns the file`);
    const d = b.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') ihdr = { w: be32(d, 0), h: be32(d, 4), depth: d[8], ctype: d[9], interlace: d[12] };
    else if (type === 'PLTE') plte = d;
    else if (type === 'tRNS') trns = d;
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (!ihdr) throw new Error('Invalid PNG');
  if (ihdr.interlace) throw new Error('Interlaced PNG is not supported; re-save the image as non-interlaced');
  // A palette PNG with no PLTE chunk used to dereference plte.length on null.
  if (ihdr.ctype === 3 && !plte) throw new Error('Invalid PNG: palette image (colour type 3) without a PLTE chunk');
  return { kind: 'png', width: ihdr.w, height: ihdr.h, ...ihdr, plte, trns, idat: concat(idat) };
}

/** Convert a parsed PNG into PDF image parts: { dict, data, smask? } (data already Flate-encoded). */
export function pngToPDF(p) {
  const { w, h, depth, ctype, plte, trns } = p;
  const chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  const needDecode = ctype === 4 || ctype === 6 || (ctype === 3 && trns);
  if (!needDecode) {
    const dict = { Width: w, Height: h, BitsPerComponent: depth, Filter: '/FlateDecode',
      DecodeParms: { Predictor: 15, Colors: chans, BitsPerComponent: depth, Columns: w } };
    if (ctype === 0) dict.ColorSpace = '/DeviceGray';
    else if (ctype === 2) dict.ColorSpace = '/DeviceRGB';
    else dict.ColorSpace = ['/Indexed', '/DeviceRGB', plte.length / 3 - 1, { raw: '<' + hex(plte) + '>' }];
    if (trns && ctype === 0) { const v = (trns[0] << 8) | trns[1]; dict.Mask = [v, v]; }
    if (trns && ctype === 2) { const r = (trns[0] << 8) | trns[1], g = (trns[2] << 8) | trns[3], bl = (trns[4] << 8) | trns[5]; dict.Mask = [r, r, g, g, bl, bl]; }
    return { dict, data: p.idat, compressed: true };
  }
  // decode scanlines
  const raw = inflate(p.idat);
  const bpp = Math.max(1, (chans * depth) >> 3), rowBytes = Math.ceil(w * chans * depth / 8);
  const pix = new Uint8Array(rowBytes * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (rowBytes + 1)], src = y * (rowBytes + 1) + 1, dst = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const a = x >= bpp ? pix[dst + x - bpp] : 0, up = y ? pix[dst - rowBytes + x] : 0, c = x >= bpp && y ? pix[dst - rowBytes + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      pix[dst + x] = v & 255;
    }
  }
  const color = new Uint8Array(w * h * (ctype === 4 ? 1 : 3)), alpha = new Uint8Array(w * h);
  const step = depth === 16 ? 2 : 1;
  for (let i = 0; i < w * h; i++) {
    if (ctype === 6) { const o = i * 4 * step; color[i * 3] = pix[o]; color[i * 3 + 1] = pix[o + step]; color[i * 3 + 2] = pix[o + 2 * step]; alpha[i] = pix[o + 3 * step]; }
    else if (ctype === 4) { const o = i * 2 * step; color[i] = pix[o]; alpha[i] = pix[o + step]; }
    else { // palette + tRNS
      const y = (i / w) | 0, x = i % w, bit = x * depth, byte = pix[y * rowBytes + (bit >> 3)];
      const idx = depth === 8 ? byte : (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
      color[i * 3] = plte[idx * 3]; color[i * 3 + 1] = plte[idx * 3 + 1]; color[i * 3 + 2] = plte[idx * 3 + 2];
      alpha[i] = idx < trns.length ? trns[idx] : 255;
    }
  }
  return {
    dict: { Width: w, Height: h, BitsPerComponent: 8, ColorSpace: ctype === 4 ? '/DeviceGray' : '/DeviceRGB', Filter: '/FlateDecode' },
    data: deflate(color), compressed: true,
    smask: { dict: { Width: w, Height: h, BitsPerComponent: 8, ColorSpace: '/DeviceGray', Filter: '/FlateDecode' }, data: deflate(alpha), compressed: true }
  };
}
export { toU8 };
