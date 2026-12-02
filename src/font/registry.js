// Font registry: family/weight/style matching, glyph lookup and text measurement.
import { TTFont } from './ttf.js';
import { toU8, nodeModule } from '../util/bytes.js';

export function readFileBytes(path) {
  const fs = nodeModule('fs');
  if (!fs) throw new Error(`Cannot read "${path}": no file system here. Pass font bytes (Uint8Array/ArrayBuffer) instead.`);
  return new Uint8Array(fs.readFileSync(path));
}

let FACE_ID = 0;
export class Face {
  constructor(family, weight, style, font, source) {
    this.id = ++FACE_ID;
    this.family = family; this.weight = weight; this.style = style; this.font = font;
    this.bytes = font.data; this.source = source;
  }
  get upm() { return this.font.unitsPerEm; }
}

export function parseFamilyList(s) {
  const out = [];
  for (const m of String(s || '').matchAll(/\s*(?:"([^"]+)"|'([^']+)'|([^,]+))\s*(?:,|$)/g)) {
    const v = (m[1] || m[2] || m[3] || '').trim();
    if (v) out.push(v);
  }
  return out;
}

export class FontRegistry {
  constructor() { this.faces = []; this.generics = new Map(); this._cache = new Map(); }

  /** Register a font file. `source` = file path (Node), Uint8Array, ArrayBuffer or Buffer. */
  add(family, source, { weight, style } = {}) {
    const bytes = typeof source === 'string' ? readFileBytes(source) : toU8(source);
    const font = new TTFont(bytes);
    const face = new Face(family, weight ?? font.weightClass, style ?? (font.isItalic ? 'italic' : 'normal'), font,
      typeof source === 'string' ? source : null);
    this.faces.push(face);
    this._cache.clear();
    return face;
  }
  /** Map a generic CSS family (serif, sans-serif, monospace, cursive, ...) to a registered family. */
  alias(generic, family) { this.generics.set(generic.toLowerCase(), family); this._cache.clear(); }
  families() { return [...new Set(this.faces.map(f => f.family))]; }

  _inFamily(name) {
    name = name.toLowerCase();
    const g = this.generics.get(name);
    if (g) name = g.toLowerCase();
    return this.faces.filter(f => f.family.toLowerCase() === name);
  }
  _best(cands, weight, style) {
    const wantItalic = style === 'italic' || style === 'oblique';
    let pool = cands.filter(f => (f.style !== 'normal') === wantItalic);
    if (!pool.length) pool = cands;
    let best = null, bd = 1e9;
    for (const f of pool) {
      const d = Math.abs(f.weight - weight) + (f.weight < weight ? 0.1 : 0); // ties go to the heavier face
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }

  /** Pick the face for a CSS font-family list, weight and style. If `text` is given the first face covering it wins. */
  resolve(familyList, weight = 400, style = 'normal', text = null) {
    if (!this.faces.length) throw new Error('No fonts registered. Call doc.addFont(family, path) or doc.useDefaultFonts() first.');
    const key = familyList + '|' + weight + '|' + style;
    let cands = this._cache.get(key);
    if (!cands) {
      cands = [];
      for (const n of parseFamilyList(familyList)) {
        const fs = this._inFamily(n);
        if (fs.length) { const b = this._best(fs, weight, style); if (!cands.includes(b)) cands.push(b); }
      }
      if (!cands.length) {
        const fb = this._inFamily('sans-serif');
        cands.push(fb.length ? this._best(fb, weight, style) : this._best(this._inFamily(this.faces[0].family), weight, style));
      }
      this._cache.set(key, cands);
    }
    if (text && cands.length > 1) {
      for (const f of cands) {
        let ok = true;
        for (const ch of text) { const cp = ch.codePointAt(0); if (cp > 32 && cp !== 160 && !f.font.has(cp)) { ok = false; break; } }
        if (ok) return f;
      }
    }
    return cands[0];
  }

  /** Glyph ids for a string. */
  glyphs(face, text) {
    const out = [];
    for (const ch of text) out.push(face.font.glyphIndex(normalizeCP(ch.codePointAt(0))));
    return out;
  }

  /** Text advance width in user units. */
  width(face, text, size, { letterSpacing = 0, wordSpacing = 0, kerning = true } = {}) {
    const f = face.font;
    let w = 0, prev = -1, n = 0, spaces = 0;
    for (const ch of text) {
      const cp = normalizeCP(ch.codePointAt(0));
      const g = f.glyphIndex(cp);
      w += f.advance(g);
      if (kerning && prev >= 0) w += f.kerning(prev, g);
      prev = g; n++;
      if (cp === 32 || cp === 160) spaces++;
    }
    return w * size / f.unitsPerEm + letterSpacing * n + wordSpacing * spaces;
  }
}
// Treat exotic spaces/control chars as plain space so they never render as notdef boxes.
export function normalizeCP(cp) {
  if (cp === 9 || cp === 0x2009 || cp === 0x2002 || cp === 0x2003 || cp === 0x202f || cp === 0x200a || cp === 0x2005) return 32;
  return cp;
}
