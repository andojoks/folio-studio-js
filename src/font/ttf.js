// TrueType / OpenType (glyf) font parser: metrics, cmap, kerning (kern + GPOS), outlines, subsetting.
// OpenType fonts with CFF outlines are parsed for metrics and can be embedded in PDF whole.
import { toU8, concat } from '../util/bytes.js';

const fmt = (n) => { const s = n.toFixed(2); return s.indexOf('.') < 0 ? s : s.replace(/0+$/, '').replace(/\.$/, ''); };

export class TTFont {
  constructor(data) {
    this.data = toU8(data);
    this.v = new DataView(this.data.buffer, this.data.byteOffset, this.data.byteLength);
    let base = 0;
    const tag0 = this.tag(0);
    if (tag0 === 'ttcf') base = this.v.getUint32(12);
    else if (tag0 === 'wOFF' || tag0 === 'wOF2') throw new Error('WOFF fonts are not supported; supply the .ttf/.otf file');
    const numTables = this.v.getUint16(base + 4);
    this.tables = {};
    for (let i = 0; i < numTables; i++) {
      const o = base + 12 + i * 16;
      this.tables[this.tag(o)] = { offset: this.v.getUint32(o + 8), length: this.v.getUint32(o + 12) };
    }
    this.isCFF = !!this.tables['CFF '] && !this.tables.glyf;
    for (const t of ['head', 'hhea', 'hmtx', 'maxp', 'cmap']) if (!this.tables[t]) throw new Error('Font is missing required table: ' + t);
    this._parseHead(); this._parseNames(); this._parseMetrics();
    this.numGlyphs = this.v.getUint16(this.tables.maxp.offset + 4);
    this._cmap = this._buildCmap();
    this._cmapCache = new Map();
    this._kern = null;
  }
  tag(o) { return String.fromCharCode(this.data[o], this.data[o + 1], this.data[o + 2], this.data[o + 3]); }
  u16(o) { return this.v.getUint16(o); }
  i16(o) { return this.v.getInt16(o); }
  u32(o) { return this.v.getUint32(o); }

  _parseHead() {
    const o = this.tables.head.offset;
    this.unitsPerEm = this.u16(o + 18);
    this.bbox = [this.i16(o + 36), this.i16(o + 38), this.i16(o + 40), this.i16(o + 42)];
    this.macStyle = this.u16(o + 44);
    this.locaFormat = this.i16(o + 50);
  }
  _parseNames() {
    this.names = {};
    const t = this.tables.name;
    if (!t) return;
    const count = this.u16(t.offset + 2), so = t.offset + this.u16(t.offset + 4);
    for (let i = 0; i < count; i++) {
      const r = t.offset + 6 + i * 12;
      const pid = this.u16(r), id = this.u16(r + 6), len = this.u16(r + 8), off = this.u16(r + 10);
      if (this.names[id] && pid !== 3) continue;
      let s = '';
      const b = so + off;
      if (pid === 3 || pid === 0) for (let k = 0; k < len; k += 2) s += String.fromCharCode(this.u16(b + k));
      else for (let k = 0; k < len; k++) s += String.fromCharCode(this.data[b + k]);
      if (pid === 3 || !this.names[id]) this.names[id] = s;
    }
    this.familyName = this.names[16] || this.names[1] || 'Unknown';
    this.fullName = this.names[4] || this.familyName;
    this.postscriptName = (this.names[6] || this.fullName).replace(/[^\x21-\x7e]/g, '').replace(/[\[\](){}<>/%]/g, '') || 'Font';
  }
  _parseMetrics() {
    const hh = this.tables.hhea.offset;
    let asc = this.i16(hh + 4), desc = this.i16(hh + 6), gap = this.i16(hh + 8);
    this.numHMetrics = this.u16(hh + 34);
    this.weightClass = 400; this.capHeight = 0; this.xHeight = 0;
    let italicSel = false;
    const os = this.tables['OS/2'];
    if (os) {
      const o = os.offset, ver = this.u16(o);
      this.weightClass = this.u16(o + 4);
      const sel = this.u16(o + 62);
      italicSel = !!(sel & 1);
      if ((sel & 128) || (!asc && !desc)) { // USE_TYPO_METRICS or hhea empty
        const ta = this.i16(o + 68), td = this.i16(o + 70), tg = this.i16(o + 72);
        if (ta || td) { asc = ta; desc = td; gap = tg; }
        if (!asc && !desc) { asc = this.u16(o + 74); desc = -this.u16(o + 76); }
      }
      if (ver >= 2 && os.length >= 90) { this.xHeight = this.i16(o + 86); this.capHeight = this.i16(o + 88); }
    }
    this.ascent = asc; this.descent = Math.abs(desc); this.lineGap = gap;
    if (!this.capHeight) this.capHeight = Math.round(asc * 0.7);
    if (!this.xHeight) this.xHeight = Math.round(asc * 0.5);
    this.italicAngle = 0; this.underlinePosition = -this.unitsPerEm * 0.1; this.underlineThickness = this.unitsPerEm * 0.05;
    const post = this.tables.post;
    if (post) {
      this.italicAngle = this.i16(post.offset + 4) + this.u16(post.offset + 6) / 65536;
      this.underlinePosition = this.i16(post.offset + 8);
      this.underlineThickness = this.i16(post.offset + 10) || this.underlineThickness;
    }
    this.isItalic = italicSel || !!(this.macStyle & 2) || this.italicAngle !== 0;
    this.isBold = this.weightClass >= 600 || !!(this.macStyle & 1);
  }

  // ---- cmap -------------------------------------------------------------------------------
  _buildCmap() {
    const t = this.tables.cmap.offset, n = this.u16(t + 2);
    let best = null, bestScore = -1;
    for (let i = 0; i < n; i++) {
      const pid = this.u16(t + 4 + i * 8), eid = this.u16(t + 6 + i * 8), off = t + this.u32(t + 8 + i * 8);
      const format = this.u16(off);
      let score = -1;
      if (pid === 3 && eid === 10 && format === 12) score = 6;
      else if (pid === 0 && format === 12) score = 5;
      else if (pid === 3 && eid === 1 && format === 4) score = 4;
      else if (pid === 0 && format === 4) score = 3;
      else if (pid === 3 && eid === 0) score = 2;
      else if (pid === 1 && eid === 0) score = 1;
      if (score > bestScore && [0, 4, 6, 12].includes(format)) { best = { off, format, symbol: pid === 3 && eid === 0 }; bestScore = score; }
    }
    if (!best) throw new Error('Font has no usable cmap subtable');
    return best;
  }
  _lookup(cp) {
    const { off, format } = this._cmap;
    if (format === 12) {
      let lo = 0, hi = this.u32(off + 12) - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1, g = off + 16 + mid * 12;
        const s = this.u32(g), e = this.u32(g + 4);
        if (cp < s) hi = mid - 1; else if (cp > e) lo = mid + 1; else return this.u32(g + 8) + (cp - s);
      }
      return 0;
    }
    if (format === 4) {
      if (cp > 0xffff) return 0;
      const segX2 = this.u16(off + 6), segs = segX2 / 2;
      const endO = off + 14, startO = endO + segX2 + 2, deltaO = startO + segX2, rangeO = deltaO + segX2;
      let lo = 0, hi = segs - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const e = this.u16(endO + mid * 2);
        if (cp > e) lo = mid + 1;
        else {
          const s = this.u16(startO + mid * 2);
          if (cp < s) hi = mid - 1;
          else {
            const delta = this.i16(deltaO + mid * 2), ro = this.u16(rangeO + mid * 2);
            if (!ro) return (cp + delta) & 0xffff;
            const g = this.u16(rangeO + mid * 2 + ro + (cp - s) * 2);
            return g ? (g + delta) & 0xffff : 0;
          }
        }
      }
      return 0;
    }
    if (format === 0) return cp < 256 ? this.data[off + 6 + cp] : 0;
    if (format === 6) {
      const first = this.u16(off + 6), cnt = this.u16(off + 8);
      return cp >= first && cp < first + cnt ? this.u16(off + 10 + (cp - first) * 2) : 0;
    }
    return 0;
  }
  /** Glyph id for a code point (0 = .notdef). */
  glyphIndex(cp) {
    let g = this._cmapCache.get(cp);
    if (g === undefined) {
      g = this._lookup(cp);
      if (!g && this._cmap.symbol) g = this._lookup(0xf000 + cp);
      this._cmapCache.set(cp, g);
    }
    return g;
  }
  has(cp) { return this.glyphIndex(cp) !== 0; }

  // ---- metrics ----------------------------------------------------------------------------
  advance(gid) {
    const t = this.tables.hmtx.offset;
    return this.u16(t + 4 * (gid < this.numHMetrics ? gid : this.numHMetrics - 1));
  }
  lsb(gid) {
    const t = this.tables.hmtx.offset;
    return gid < this.numHMetrics ? this.i16(t + 4 * gid + 2) : this.i16(t + 4 * this.numHMetrics + 2 * (gid - this.numHMetrics));
  }

  // ---- kerning ----------------------------------------------------------------------------
  /** Kerning adjustment (font units, usually negative) between two glyphs. */
  kerning(l, r) {
    if (!this._kern) this._kern = this._parseKerning();
    const key = l * 65536 + r;
    let v = this._kern.cache.get(key);
    if (v !== undefined) return v;
    v = this._kern.pairs.get(key) || 0;
    for (const lookup of this._kern.gpos) {
      for (const st of lookup) {
        const val = st.get(l, r);
        if (val !== null) { v += val; break; }
      }
    }
    this._kern.cache.set(key, v);
    return v;
  }
  _parseKerning() {
    const pairs = new Map(), gpos = [], cache = new Map();
    const k = this.tables.kern;
    if (k) {
      try {
        let o = k.offset;
        if (this.u16(o) === 0) {
          const n = this.u16(o + 2); o += 4;
          for (let i = 0; i < n; i++) {
            const len = this.u16(o + 2), cov = this.u16(o + 4);
            if ((cov >> 8) === 0 && (cov & 1)) {
              const np = this.u16(o + 6);
              for (let p = 0; p < np; p++) { const q = o + 14 + p * 6; pairs.set(this.u16(q) * 65536 + this.u16(q + 2), this.i16(q + 4)); }
            }
            o += len;
          }
        }
      } catch { /* ignore malformed kern */ }
    }
    if (this.tables.GPOS) { try { this._parseGPOS(gpos); } catch { /* ignore malformed GPOS */ } }
    return { pairs, gpos, cache };
  }
  _coverage(o) {
    const m = new Map(), f = this.u16(o);
    if (f === 1) { const n = this.u16(o + 2); for (let i = 0; i < n; i++) m.set(this.u16(o + 4 + i * 2), i); }
    else { const n = this.u16(o + 2); for (let i = 0; i < n; i++) { const r = o + 4 + i * 6, s = this.u16(r), e = this.u16(r + 2), c = this.u16(r + 4); for (let g = s; g <= e; g++) m.set(g, c + g - s); } }
    return m;
  }
  _classDef(o) {
    const m = new Map(), f = this.u16(o);
    if (f === 1) { const s = this.u16(o + 2), n = this.u16(o + 4); for (let i = 0; i < n; i++) m.set(s + i, this.u16(o + 6 + i * 2)); }
    else { const n = this.u16(o + 2); for (let i = 0; i < n; i++) { const r = o + 4 + i * 6, s = this.u16(r), e = this.u16(r + 2), c = this.u16(r + 4); for (let g = s; g <= e; g++) m.set(g, c); } }
    return m;
  }
  _parseGPOS(out) {
    const g = this.tables.GPOS.offset;
    const fl = g + this.u16(g + 6), ll = g + this.u16(g + 8);
    const want = new Set();
    const nf = this.u16(fl);
    for (let i = 0; i < nf; i++) {
      if (this.tag(fl + 2 + i * 6) !== 'kern') continue;
      const f = fl + this.u16(fl + 6 + i * 6), nl = this.u16(f + 2);
      for (let j = 0; j < nl; j++) want.add(this.u16(f + 4 + j * 2));
    }
    const nLookups = this.u16(ll);
    for (const li of want) {
      if (li >= nLookups) continue;
      const lo = ll + this.u16(ll + 2 + li * 2);
      let type = this.u16(lo);
      const ns = this.u16(lo + 4), subs = [];
      for (let s = 0; s < ns; s++) {
        let so = lo + this.u16(lo + 6 + s * 2), t = type;
        if (type === 9) { t = this.u16(so + 2); so = so + this.u32(so + 4); }
        if (t === 2) subs.push(this._pairPos(so));
      }
      if (subs.length) out.push(subs);
    }
  }
  _pairPos(o) {
    const fmt1 = this.u16(o), cov = this._coverage(o + this.u16(o + 2));
    const vf1 = this.u16(o + 4), vf2 = this.u16(o + 6);
    const size = (f) => { let n = 0; for (let b = 0; b < 8; b++) if (f & (1 << b)) n++; return n * 2; };
    const s1 = size(vf1), s2 = size(vf2);
    const xAdvIdx = (vf1 & 4) ? ((vf1 & 1 ? 1 : 0) + (vf1 & 2 ? 1 : 0)) * 2 : -1;
    const val = (p) => xAdvIdx < 0 ? 0 : this.i16(p + xAdvIdx);
    if (fmt1 === 1) {
      const n = this.u16(o + 8), offs = [];
      for (let i = 0; i < n; i++) offs.push(o + this.u16(o + 10 + i * 2));
      return {
        get: (l, r) => {
          const ci = cov.get(l);
          if (ci === undefined) return null;
          const ps = offs[ci], cnt = this.u16(ps), rec = 2 + s1 + s2;
          let lo = 0, hi = cnt - 1;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1, p = ps + 2 + mid * rec, sg = this.u16(p);
            if (sg === r) return val(p + 2);
            if (sg < r) lo = mid + 1; else hi = mid - 1;
          }
          return null;
        }
      };
    }
    const cd1 = this._classDef(o + this.u16(o + 8)), cd2 = this._classDef(o + this.u16(o + 10));
    const c1n = this.u16(o + 12), c2n = this.u16(o + 14), rec = s1 + s2;
    return {
      get: (l, r) => {
        if (!cov.has(l)) return null;
        const c1 = cd1.get(l) || 0, c2 = cd2.get(r) || 0;
        if (c1 >= c1n || c2 >= c2n) return null;
        return val(o + 16 + (c1 * c2n + c2) * rec);
      }
    };
  }

  // ---- outlines ---------------------------------------------------------------------------
  _glyphRange(gid) {
    const loca = this.tables.loca.offset, g = this.tables.glyf;
    let a, b;
    if (this.locaFormat === 0) { a = this.u16(loca + gid * 2) * 2; b = this.u16(loca + gid * 2 + 2) * 2; }
    else { a = this.u32(loca + gid * 4); b = this.u32(loca + gid * 4 + 4); }
    return b > a ? [g.offset + a, g.offset + b] : null;
  }
  /** Contours of a glyph in font units (y up): array of arrays of {x,y,on}. */
  contours(gid, depth = 0) {
    if (this.isCFF) throw new Error('Outlines of CFF-based OpenType fonts are not supported (use textMode "text" or a TrueType font)');
    if (gid >= this.numGlyphs || depth > 6) return [];
    const r = this._glyphRange(gid);
    if (!r) return [];
    let o = r[0];
    const nc = this.i16(o);
    o += 10;
    if (nc >= 0) {
      const ends = []; for (let i = 0; i < nc; i++) { ends.push(this.u16(o)); o += 2; }
      const np = nc ? ends[nc - 1] + 1 : 0;
      o += 2 + this.u16(o);
      const flags = [];
      while (flags.length < np) {
        const f = this.data[o++]; flags.push(f);
        if (f & 8) { let rep = this.data[o++]; while (rep--) flags.push(f); }
      }
      const xs = new Array(np), ys = new Array(np);
      let v = 0;
      for (let i = 0; i < np; i++) {
        const f = flags[i];
        if (f & 2) { const d = this.data[o++]; v += (f & 16) ? d : -d; } else if (!(f & 16)) { v += this.i16(o); o += 2; }
        xs[i] = v;
      }
      v = 0;
      for (let i = 0; i < np; i++) {
        const f = flags[i];
        if (f & 4) { const d = this.data[o++]; v += (f & 32) ? d : -d; } else if (!(f & 32)) { v += this.i16(o); o += 2; }
        ys[i] = v;
      }
      const out = []; let s = 0;
      for (const e of ends) {
        const c = [];
        for (let i = s; i <= e; i++) c.push({ x: xs[i], y: ys[i], on: !!(flags[i] & 1) });
        out.push(c); s = e + 1;
      }
      return out;
    }
    const out = [];
    for (;;) {
      const fl = this.u16(o), gi = this.u16(o + 2); o += 4;
      let dx, dy;
      if (fl & 1) { dx = this.i16(o); dy = this.i16(o + 2); o += 4; } else { dx = this.v.getInt8(o); dy = this.v.getInt8(o + 1); o += 2; }
      if (!(fl & 2)) { dx = 0; dy = 0; }
      let a = 1, b = 0, c = 0, d = 1;
      const f2 = (p) => this.i16(p) / 16384;
      if (fl & 8) { a = d = f2(o); o += 2; }
      else if (fl & 0x40) { a = f2(o); d = f2(o + 2); o += 4; }
      else if (fl & 0x80) { a = f2(o); b = f2(o + 2); c = f2(o + 4); d = f2(o + 6); o += 8; }
      for (const ct of this.contours(gi, depth + 1)) {
        out.push(ct.map(p => ({ x: a * p.x + c * p.y + dx, y: b * p.x + d * p.y + dy, on: p.on })));
      }
      if (!(fl & 0x20)) break;
    }
    return out;
  }
  /** SVG path data for a glyph. (x0,y0)=baseline origin, size in user units; y axis flipped to SVG. */
  glyphPath(gid, size, x0 = 0, y0 = 0) {
    const k = size / this.unitsPerEm;
    const X = (p) => fmt(x0 + p.x * k), Y = (p) => fmt(y0 - p.y * k);
    let d = '';
    for (const pts of this.contours(gid)) {
      const n = pts.length;
      if (n < 2) continue;
      let start, seq;
      if (pts[0].on) { start = pts[0]; seq = pts.slice(1); }
      else if (pts[n - 1].on) { start = pts[n - 1]; seq = pts.slice(0, n - 1); }
      else { start = { x: (pts[0].x + pts[n - 1].x) / 2, y: (pts[0].y + pts[n - 1].y) / 2 }; seq = pts; }
      d += `M${X(start)} ${Y(start)}`;
      let ctrl = null;
      for (const p of seq) {
        if (p.on) { d += ctrl ? `Q${X(ctrl)} ${Y(ctrl)} ${X(p)} ${Y(p)}` : `L${X(p)} ${Y(p)}`; ctrl = null; }
        else {
          if (ctrl) { const m = { x: (ctrl.x + p.x) / 2, y: (ctrl.y + p.y) / 2 }; d += `Q${X(ctrl)} ${Y(ctrl)} ${X(m)} ${Y(m)}`; }
          ctrl = p;
        }
      }
      if (ctrl) d += `Q${X(ctrl)} ${Y(ctrl)} ${X(start)} ${Y(start)}`;
      d += 'Z';
    }
    return d;
  }

  // ---- subsetting (TrueType only) ---------------------------------------------------------
  /** Build a minimal TrueType font containing only `gids` (glyph ids are preserved). */
  subset(gids) {
    if (this.isCFF) throw new Error('Cannot subset CFF fonts');
    const used = new Set([0]);
    const todo = [...gids];
    while (todo.length) {
      const g = todo.pop();
      if (used.has(g) || g >= this.numGlyphs) continue;
      used.add(g);
      const r = this._glyphRange(g);
      if (r && this.i16(r[0]) < 0) {
        let o = r[0] + 10;
        for (;;) {
          const fl = this.u16(o); todo.push(this.u16(o + 2)); o += 4;
          o += (fl & 1) ? 4 : 2;
          o += (fl & 8) ? 2 : (fl & 0x40) ? 4 : (fl & 0x80) ? 8 : 0;
          if (!(fl & 0x20)) break;
        }
      }
    }
    const maxG = Math.max(...used), n = maxG + 1;
    const glyfParts = [], loca = new Uint32Array(n + 1);
    let off = 0;
    for (let g = 0; g < n; g++) {
      loca[g] = off;
      const r = used.has(g) ? this._glyphRange(g) : null;
      if (r) {
        const len = r[1] - r[0], padded = (len + 3) & ~3;
        const chunk = new Uint8Array(padded); chunk.set(this.data.subarray(r[0], r[1]));
        glyfParts.push(chunk); off += padded;
      }
    }
    loca[n] = off;
    const be32 = (arr) => { const u = new Uint8Array(arr.length * 4), dv = new DataView(u.buffer); arr.forEach((x, i) => dv.setUint32(i * 4, x)); return u; };
    const hmtx = new Uint8Array(n * 4), hv = new DataView(hmtx.buffer);
    for (let g = 0; g < n; g++) { hv.setUint16(g * 4, this.advance(g)); hv.setInt16(g * 4 + 2, this.lsb(g)); }
    const copy = (tag) => { const t = this.tables[tag]; return t ? new Uint8Array(this.data.subarray(t.offset, t.offset + t.length)) : null; };
    const head = copy('head'); new DataView(head.buffer).setInt16(50, 1); new DataView(head.buffer).setUint32(8, 0);
    const hhea = copy('hhea'); new DataView(hhea.buffer).setUint16(34, n);
    const maxp = copy('maxp'); new DataView(maxp.buffer).setUint16(4, n);
    const tabs = { glyf: concat(glyfParts), head, hhea, hmtx, loca: be32(loca), maxp };
    for (const t of ['cvt ', 'fpgm', 'prep']) { const c = copy(t); if (c) tabs[t] = c; }
    return buildSfnt(tabs);
  }
}

function checksum(u8) {
  let s = 0;
  const n = u8.length & ~3;
  for (let i = 0; i < n; i += 4) s = (s + ((u8[i] << 24) | (u8[i + 1] << 16) | (u8[i + 2] << 8) | u8[i + 3])) >>> 0;
  if (u8.length & 3) { let w = 0; for (let i = n; i < n + 4; i++) w = (w << 8) | (u8[i] || 0); s = (s + (w >>> 0)) >>> 0; }
  return s;
}
function buildSfnt(tabs) {
  const tags = Object.keys(tabs).sort();
  const nt = tags.length;
  let sr = 1, es = 0; while (sr * 2 <= nt) { sr *= 2; es++; }
  let pos = 12 + nt * 16;
  const dirLen = pos;
  const padded = tags.map(t => { const d = tabs[t], p = new Uint8Array((d.length + 3) & ~3); p.set(d); return p; });
  const total = pos + padded.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x00010000); dv.setUint16(4, nt); dv.setUint16(6, sr * 16); dv.setUint16(8, es); dv.setUint16(10, nt * 16 - sr * 16);
  let headOff = 0;
  tags.forEach((t, i) => {
    const o = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[o + k] = t.charCodeAt(k);
    dv.setUint32(o + 4, checksum(padded[i])); dv.setUint32(o + 8, pos); dv.setUint32(o + 12, tabs[t].length);
    out.set(padded[i], pos);
    if (t === 'head') headOff = pos;
    pos += padded[i].length;
  });
  dv.setUint32(headOff + 8, (0xb1b0afba - checksum(out)) >>> 0);
  void dirLen;
  return out;
}
