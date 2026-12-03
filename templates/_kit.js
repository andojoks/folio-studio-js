// Small helpers shared by the bundled templates.
import { cleanValue } from '../src/data.js';

/** Validate/coerce one data value (strict throws, lenient coerces + warns).
 *  `ctx` is { mode, doc } as passed to a template's validate().
 *  `opts.label` overrides the field name shown in errors (for nested
 *  fields, e.g. key 'name' with label 'student.name'). */
export const valV = (v, field, opts, ctx) =>
  cleanValue(v, { ...opts, field: opts.label || field, mode: ctx.mode, warn: (m) => ctx.doc.warn(m) });
/** Validate/coerce one field of an object. */
export const val = (obj, field, opts, ctx) => valV(obj[field], field, opts, ctx);

export const initials = (s) => String(s).split(/\s+/).filter(Boolean).slice(0, 3).map(w => w[0].toUpperCase()).join('');
export function theme(themes, opt, fallback) {
  const base = themes[typeof opt === 'string' ? opt : fallback] || themes[fallback];
  return typeof opt === 'object' && opt ? { ...base, ...opt } : base;
}
export const GOLD = ['#8f6a0a', '#f4dc86', '#b8890f', '#f9e9a8', '#9a7209'];
export function goldGradient(c, angle = 135) {
  return c.linearGradient([[0, GOLD[0]], [0.3, GOLD[1]], [0.55, GOLD[2]], [0.8, GOLD[3]], [1, GOLD[4]]], { angle });
}
/** n-point star / scalloped seal polygon. */
export function starPoints(cx, cy, r1, r2, n) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = Math.PI * i / n - Math.PI / 2, r = i % 2 ? r2 : r1;
    pts.push([+(cx + r * Math.cos(a)).toFixed(2), +(cy + r * Math.sin(a)).toFixed(2)]);
  }
  return pts;
}
export const money = (v, cur = '$') => cur + Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
