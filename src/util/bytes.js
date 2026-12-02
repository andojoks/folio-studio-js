// Byte helpers: no dependencies, work in Node and browsers.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64R = new Uint8Array(256).fill(255);
for (let i = 0; i < 64; i++) B64R[B64.charCodeAt(i)] = i;

export function toU8(x) {
  if (x instanceof Uint8Array) return x.constructor === Uint8Array ? x : new Uint8Array(x.buffer, x.byteOffset, x.byteLength); // Buffer -> plain view
  if (x instanceof ArrayBuffer) return new Uint8Array(x);
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  throw new TypeError('Expected Uint8Array, ArrayBuffer or Buffer');
}

export function toBase64(u8) {
  let out = '';
  const n = u8.length;
  for (let i = 0; i < n; i += 3) {
    const a = u8[i], b = i + 1 < n ? u8[i + 1] : 0, c = i + 2 < n ? u8[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] +
      (i + 1 < n ? B64[((b & 15) << 2) | (c >> 6)] : '=') +
      (i + 2 < n ? B64[c & 63] : '=');
  }
  return out;
}

export function fromBase64(str) {
  str = str.replace(/[^A-Za-z0-9+/]/g, '');
  const n = Math.floor(str.length * 3 / 4);
  const out = new Uint8Array(n);
  let o = 0;
  for (let i = 0; i < str.length; i += 4) {
    const a = B64R[str.charCodeAt(i)], b = B64R[str.charCodeAt(i + 1)];
    const c = i + 2 < str.length ? B64R[str.charCodeAt(i + 2)] : 0;
    const d = i + 3 < str.length ? B64R[str.charCodeAt(i + 3)] : 0;
    if (o < n) out[o++] = (a << 2) | (b >> 4);
    if (o < n) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (o < n) out[o++] = ((c & 3) << 6) | d;
  }
  return out;
}

export function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const enc = new TextEncoder();
export const utf8 = (s) => enc.encode(s);
export function latin1(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
}
export function hex(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
  return s;
}

/** Tiny FNV-1a hash of a string or bytes (used for de-duplicating images). */
export function hash(x) {
  let h = 0x811c9dc5;
  const n = x.length;
  for (let i = 0; i < n; i++) {
    h ^= typeof x === 'string' ? x.charCodeAt(i) : x[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16) + ':' + n;
}

/** Get a Node built-in module synchronously, or null in browsers. */
export function nodeModule(name) {
  try {
    const p = globalThis.process;
    if (p && p.getBuiltinModule) return p.getBuiltinModule(name);
  } catch { /* ignore */ }
  return null;
}
