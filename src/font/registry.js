// Font registry: family/weight/style matching, glyph lookup and text measurement.
import { TTFont } from './ttf.js';
import { toU8, nodeModule, fromBase64 } from '../util/bytes.js';
import { FolioDocError } from '../options.js';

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
  constructor({ missingFont = 'warn' } = {}) {
    this.faces = []; this.generics = new Map(); this._cache = new Map();
    /** 'error': throw when the requested family/weight/style is not registered. 'warn': fall back + warn. */
    this.missingFont = missingFont;
    /** Warnings collected here (also mirrored onto the owning Folio, when set). */
    this.warnings = [];
    this._warned = new Set();
  }
  _warn(msg) {
    if (this._warned.has(msg)) return;
    this._warned.add(msg);
    this.warnings.push(msg);
    if (typeof this.onWarn === 'function') this.onWarn(msg);
  }

  /** Register a font file. `source` = file path (Node), data URI, Uint8Array, ArrayBuffer or Buffer. */
  add(family, source, { weight, style } = {}) {
    if (typeof family !== 'string' || !family) throw new FolioDocError('validation', `addFont family must be a non-empty string, got ${JSON.stringify(family)}`);
    let bytes;
    try {
      if (typeof source === 'string' && source.startsWith('data:')) {
        // data:[<mediatype>][;base64],<data> — the README promises this works.
        const comma = source.indexOf(',');
        if (comma < 0) throw new Error('malformed data URI (no comma)');
        const meta = source.slice(5, comma);
        bytes = /;base64/i.test(meta) ? fromBase64(source.slice(comma + 1)) : new TextEncoder().encode(decodeURIComponent(source.slice(comma + 1)));
      } else bytes = typeof source === 'string' ? readFileBytes(source) : toU8(source);
    } catch (e) {
      if (e instanceof FolioDocError) throw e;
      throw new FolioDocError('font', `addFont("${family}"): cannot read the font source (${e.message})`);
    }
    let font;
    try { font = new TTFont(bytes); }
    catch (e) { throw new FolioDocError('font', `addFont("${family}"): not a valid TrueType/OpenType font (${e.message})`); }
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

  /**
   * Pick the face for a CSS font-family list, weight and style. If `text`
   * is given the first face covering it wins; otherwise the best match for
   * the first listed family wins.
   *
   * A requested family/weight/style that is not registered no longer fails
   * silently: with missingFont 'error' it throws a FolioDocError
   * (code 'missing-font'); with 'warn' it falls back and records a
   * warning (once per family/weight/style). A family that exists but has
   * no face at the requested weight/style counts as missing in the same way.
   */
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
        const msg = `Font family "${familyList}" is not registered`;
        if (this.missingFont === 'error') throw new FolioDocError('missing-font', `${msg} (missingFont 'error') — register it with addFont(), or use the lenient preset to fall back`);
        this._warn(`${msg}; fell back to a registered font`);
        const fb = this._inFamily('sans-serif');
        cands.push(fb.length ? this._best(fb, weight, style) : this._best(this._inFamily(this.faces[0].family), weight, style));
      } else {
        // The family exists — but is the exact weight/style registered?
        const first = parseFamilyList(familyList)[0];
        const fam = this._inFamily(first);
        const exact = fam.some(f => f.weight === weight && ((f.style !== 'normal') === (style === 'italic' || style === 'oblique')));
        if (!exact) {
          const msg = `Font "${first}" has no ${weight} ${style} face registered (nearest is ${cands[0].weight} ${cands[0].style})`;
          if (this.missingFont === 'error') throw new FolioDocError('missing-font', `${msg} (missingFont 'error') — register that weight/style, or use the lenient preset`);
          this._warn(`${msg}; using the nearest face`);
        }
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

  /**
   * Per-character fallback: the face that renders one character, preferring
   * the requested family list, then any registered face that covers it.
   * Returns null when no registered font covers the character — callers
   * fail loudly (missingFont 'error') or warn and use .notdef ('warn')
   * instead of silently emitting tofu.
   */
  resolveChar(familyList, weight = 400, style = 'normal', ch) {
    const cp = typeof ch === 'string' ? ch.codePointAt(0) : ch;
    if (cp <= 32 || cp === 160) return this.resolve(familyList, weight, style);
    for (const n of parseFamilyList(familyList)) {
      const fs = this._inFamily(n);
      if (fs.length) {
        const b = this._best(fs, weight, style);
        if (b.font.has(cp)) return b;
        const any = fs.find(f => f.font.has(cp));
        if (any) return any;
      }
    }
    for (const f of this.faces) if (f.font.has(cp)) return f;
    return null;
  }

  /** Split `text` into runs of characters covered by one face each.
   *  Returns [{ text, face }] with face null for uncovered characters. */
  splitByFace(text, familyList, weight = 400, style = 'normal') {
    const runs = [];
    for (const ch of String(text)) {
      const face = this.resolveChar(familyList, weight, style, ch);
      const last = runs[runs.length - 1];
      if (last && last.face === face) last.text += ch;
      else runs.push({ text: ch, face });
    }
    return runs;
  }

  /** Glyph ids for a string. */
  glyphs(face, text) {
    const out = [];
    for (const ch of text) out.push(face.font.glyphIndex(normalizeCP(ch.codePointAt(0))));
    return out;
  }

  /** Text advance width in user units. Splits by face so a mixed-script
   *  string measures with the faces that actually render each character. */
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
