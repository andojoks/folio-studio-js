// Template-data helpers: deep merge (so a partial nested override such as
// { student: { name: 'X' } } keeps the sample's other student fields),
// and strict/lenient coercion of template data. In 'strict' mode a bad
// value throws a FolioDocError naming the field; in 'lenient' mode it is
// coerced (null/undefined/NaN -> '') and a warning is recorded on the
// document (or the warnings array passed in).
import { FolioDocError } from './options.js';

export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
}

/** Deep-merge `over` onto `base`: plain objects merge key by key, arrays
 *  and every other value replace wholesale. Neither input is mutated. */
export function deepMerge(base, over) {
  if (over === undefined) return cloneValue(base);
  if (isPlainObject(base) && isPlainObject(over)) {
    const out = { ...base };
    for (const k of Object.keys(over)) out[k] = k in out ? deepMerge(out[k], over[k]) : cloneValue(over[k]);
    return out;
  }
  return cloneValue(over);
}

export function cloneValue(v) {
  if (Array.isArray(v)) return v.map(cloneValue);
  if (isPlainObject(v)) { const o = {}; for (const k of Object.keys(v)) o[k] = cloneValue(v[k]); return o; }
  return v;
}

const isBad = (v) => v === undefined || v === null || (typeof v === 'number' && Number.isNaN(v));

/**
 * Coerce one template-data value for rendering. `field` names it in errors.
 * - strict: null/undefined/NaN (and, for `kind: 'number'`, any non-finite
 *   number or non-numeric value) throws; a missing required field throws.
 * - lenient: bad values become '' (or `fallback`) and a warning is recorded.
 * `kind` is 'string' | 'number' | 'array' | 'object' | 'any'. `allowNull`
 * (e.g. an image asset slot: null means "no image") passes null through.
 */
export function cleanValue(v, { field = 'value', kind = 'any', required = false, allowNull = false, fallback, mode = 'strict', warn } = {}) {
  const bad = (why) => {
    if (mode === 'strict') throw new FolioDocError('validation', `Template data field "${field}" is ${why} (validation 'strict') — fix the data, or use the lenient preset`);
    if (warn) warn(`Template data field "${field}" is ${why}; coerced to ${JSON.stringify(fallback ?? '')}`);
    return fallback !== undefined ? fallback : '';
  };
  if (v === undefined && required) return bad('missing');
  if (v === null && allowNull) return null;
  // A missing OPTIONAL field is not an error: image slots default to null
  // ("no image"), strings/numbers to '' (or the fallback).
  if (v === undefined) return allowNull ? null : fallback !== undefined ? fallback : (kind === 'string' || kind === 'number' ? '' : undefined);
  if (isBad(v)) return bad(v === undefined ? 'missing' : v === null ? 'null' : 'NaN');
  if (kind === 'string' && typeof v !== 'string') {
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    return bad(`a ${typeof v}, expected a string`);
  }
  if (kind === 'number') {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return bad(`"${String(v)}", expected a finite number`);
    return n;
  }
  if (kind === 'array' && !Array.isArray(v)) return bad(`a ${typeof v}, expected an array`);
  if (kind === 'object' && !isPlainObject(v)) return bad(`a ${typeof v}, expected an object`);
  return v;
}

/**
 * Coerce free text for rendering so `null` / `undefined` / `NaN` never
 * reach the page as the words "null" / "undefined" / "NaN".
 * - strict: throws a FolioDocError naming the argument.
 * - lenient: returns '' and records a warning.
 * Strings pass through; finite numbers and booleans stringify.
 */
export function toText(v, { what = 'text', mode = 'strict', warn } = {}) {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return String(v);
  if (mode === 'strict') {
    const got = v === null ? 'null' : v === undefined ? 'undefined' : typeof v === 'number' ? 'NaN' : `a ${typeof v}`;
    throw new FolioDocError('validation', `${what} must be a string (or a finite number), got ${got} (validation 'strict')`);
  }
  if (warn) warn(`${what} was ${v === null ? 'null' : v === undefined ? 'undefined' : typeof v === 'number' ? 'NaN' : `a ${typeof v}`}; rendered as ""`);
  return '';
}

/** True when a value must not be rendered as text (null/undefined/NaN). */
export const isBadTextValue = isBad;
