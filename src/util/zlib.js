// zlib deflate/inflate. Uses Node's built-in zlib when present (fast); otherwise falls back
// to a pure-JS inflater and "stored" (uncompressed) deflate blocks, so it works in any runtime.
import { nodeModule, concat } from './bytes.js';

const nz = () => nodeModule('zlib');

function adler32(d) {
  let a = 1, b = 0;
  for (let i = 0; i < d.length; i++) { a = (a + d[i]) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

export function deflate(data, forcePure = false) {
  const z = nz();
  if (z && !forcePure) return new Uint8Array(z.deflateSync(data, { level: 9 }));
  const parts = [new Uint8Array([0x78, 0x01])];
  for (let i = 0; i < data.length || i === 0; i += 65535) {
    const chunk = data.subarray(i, Math.min(i + 65535, data.length));
    const last = i + 65535 >= data.length ? 1 : 0;
    const h = new Uint8Array(5);
    h[0] = last; h[1] = chunk.length & 255; h[2] = chunk.length >> 8;
    h[3] = ~chunk.length & 255; h[4] = (~chunk.length >> 8) & 255;
    parts.push(h, chunk);
    if (last) break;
  }
  const ad = adler32(data);
  parts.push(new Uint8Array([ad >>> 24, (ad >> 16) & 255, (ad >> 8) & 255, ad & 255]));
  return concat(parts);
}

export function inflate(data, forcePure = false) {
  const z = nz();
  if (z && !forcePure) return new Uint8Array(z.inflateSync(data));
  return inflatePure(data);
}

const LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LEXT = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DEXT = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CLORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

function huff(lengths, n) {
  const count = new Uint16Array(16), symbol = new Uint16Array(n), offs = new Uint16Array(16);
  for (let i = 0; i < n; i++) count[lengths[i]]++;
  for (let l = 1; l < 15; l++) offs[l + 1] = offs[l] + count[l];
  for (let i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
  return { count, symbol };
}

let FIXED = null;
function fixedTables() {
  if (FIXED) return FIXED;
  const l = new Uint8Array(288);
  for (let i = 0; i < 144; i++) l[i] = 8;
  for (let i = 144; i < 256; i++) l[i] = 9;
  for (let i = 256; i < 280; i++) l[i] = 7;
  for (let i = 280; i < 288; i++) l[i] = 8;
  FIXED = [huff(l, 288), huff(new Uint8Array(30).fill(5), 30)];
  return FIXED;
}

function inflatePure(src) {
  let pos = 2; // skip zlib header
  let bitBuf = 0, bitCnt = 0;
  let out = new Uint8Array(Math.max(1024, src.length * 4)), op = 0;
  const need = (n) => {
    if (op + n > out.length) { const o = new Uint8Array(Math.max(out.length * 2, op + n)); o.set(out); out = o; }
  };
  const bits = (n) => {
    while (bitCnt < n) {
      if (pos >= src.length) throw new Error('inflate: unexpected end of data');
      bitBuf |= src[pos++] << bitCnt; bitCnt += 8;
    }
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n; bitCnt -= n;
    return v;
  };
  const sym = (h) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len <= 15; len++) {
      code |= bits(1);
      const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error('inflate: bad code');
  };
  const codes = (lh, dh) => {
    for (;;) {
      let s = sym(lh);
      if (s < 256) { need(1); out[op++] = s; }
      else if (s === 256) return;
      else {
        s -= 257;
        const len = LBASE[s] + bits(LEXT[s]);
        const ds = sym(dh);
        const dist = DBASE[ds] + bits(DEXT[ds]);
        need(len);
        for (let i = 0; i < len; i++) { out[op] = out[op - dist]; op++; }
      }
    }
  };
  let last;
  do {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0; bitCnt = 0;
      const len = src[pos] | (src[pos + 1] << 8);
      pos += 4;
      need(len);
      out.set(src.subarray(pos, pos + len), op);
      op += len; pos += len;
    } else if (type === 1) {
      const [l, d] = fixedTables();
      codes(l, d);
    } else if (type === 2) {
      const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
      const lengths = new Uint8Array(19);
      for (let i = 0; i < ncode; i++) lengths[CLORDER[i]] = bits(3);
      const ch = huff(lengths, 19);
      const ll = new Uint8Array(nlen + ndist);
      let idx = 0;
      while (idx < nlen + ndist) {
        const s = sym(ch);
        if (s < 16) ll[idx++] = s;
        else {
          let prev = 0, rep;
          if (s === 16) { prev = ll[idx - 1]; rep = 3 + bits(2); }
          else if (s === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          while (rep--) ll[idx++] = prev;
        }
      }
      codes(huff(ll.subarray(0, nlen), nlen), huff(ll.subarray(nlen), ndist));
    } else throw new Error('inflate: bad block type');
  } while (!last);
  return out.slice(0, op);
}
