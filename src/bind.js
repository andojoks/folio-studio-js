// Minimal {{mustache}}-style data binding for SVG templates.
//   {{path.to.value}}  {{value | upper}}  {{{raw}}}  {{#each list}}..{{@index}}..{{this}}..{{/each}}  {{#if x}}..{{else}}..{{/if}}
//
// Security: {{...}} values are HTML-escaped. {{{raw}}} is NOT escaped —
// it is trusted-input-only (see README): never feed it untrusted data, or
// a value such as "</text><script>alert(1)</script>" lands in the output
// as live markup. {{@index}} / {{@number}} are escaped like any other value.
import { escapeText } from './dom.js';
import { FolioDocError } from './options.js';

const bindError = (message) => new FolioDocError('validation', 'bindTemplate: ' + message);

const asNumber = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v); return Number.isFinite(n) ? n : NaN; }
  return NaN;
};

export const FILTERS = {
  upper: (v) => String(v).toUpperCase(), lower: (v) => String(v).toLowerCase(),
  title: (v) => String(v).replace(/\b\w/g, c => c.toUpperCase()),
  // Numeric filters return '' for non-numeric input instead of "NaN" / "$NaN".
  fixed: (v, n = 2) => { const x = asNumber(v); return Number.isFinite(x) ? x.toFixed(+n || 0) : ''; },
  number: (v) => { const x = asNumber(v); return Number.isFinite(x) ? x.toLocaleString('en-US') : ''; },
  currency: (v, c = 'USD') => { const x = asNumber(v); return Number.isFinite(x) ? x.toLocaleString('en-US', { style: 'currency', currency: c }) : ''; },
  // An invalid date renders as '' instead of "Invalid Date".
  date: (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }); }
};
function lookup(path, scopes) {
  path = path.trim();
  if (path === 'this') return scopes[scopes.length - 1].this;
  // Split into segments: dotted keys and [index] parts, so array paths such
  // as signatories[0].name and companyLines[0] resolve (a plain split('.')
  // leaves 'signatories[0]' as one key, which never exists).
  const segs = [];
  for (const m of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) segs.push(m[1] ?? m[2]);
  for (let i = scopes.length - 1; i >= 0; i--) {
    let cur = scopes[i], ok = true;
    // Own properties only: `k in cur` walks the prototype chain, so
    // {{constructor}} used to leak "function Object() { [native code] }".
    // (Array .length is the one deliberate exception.)
    for (const k of segs) {
      if (cur != null && typeof cur === 'object' && (Object.prototype.hasOwnProperty.call(cur, k) || (Array.isArray(cur) && k === 'length'))) cur = cur[k];
      else { ok = false; break; }
    }
    if (ok) return cur;
  }
  return undefined;
}
function evalExpr(expr, scopes) {
  const [p, ...fs] = expr.split('|').map(s => s.trim());
  let v = lookup(p, scopes);
  for (const f of fs) { const [name, ...args] = f.split(/\s+/); if (FILTERS[name]) v = FILTERS[name](v ?? '', ...args); }
  return v;
}
function parse(src) {
  const re = /\{\{\{([\s\S]+?)\}\}\}|\{\{([\s\S]+?)\}\}/g;
  const root = { kids: [] }, stack = [root];
  let last = 0, m;
  const push = (n) => stack[stack.length - 1].kids.push(n);
  while ((m = re.exec(src))) {
    if (m.index > last) push(src.slice(last, m.index));
    last = re.lastIndex;
    if (m[1] !== undefined) { push({ raw: m[1] }); continue; }
    const t = m[2].trim();
    if (t[0] === '#') {
      const [kind, ...rest] = t.slice(1).split(/\s+/);
      if (kind !== 'each' && kind !== 'if') throw bindError(`unknown block "{{#${kind}}}" (expected {{#each}} or {{#if}})`);
      const n = { kind, expr: rest.join(' '), kids: [], else: null }; push(n); stack.push(n);
    }
    else if (t === 'else') {
      const n = stack[stack.length - 1];
      if (!n || n.kind !== 'if') throw bindError('{{else}} without a matching {{#if}}');
      if (n.else !== null) throw bindError('duplicate {{else}} in one {{#if}} block');
      n.else = []; n.inElse = true; n.kidsMain = n.kids; n.kids = n.else;
    }
    else if (t[0] === '/') {
      const kind = t.slice(1).trim();
      if (stack.length <= 1) throw bindError(`closing "{{/${kind}}}" without a matching opening block`);
      const n = stack[stack.length - 1];
      if (n.kind !== kind) throw bindError(`mismatched closing "{{/${kind}}}" (open block is "{{#${n.kind}}}")`);
      stack.pop();
      if (n.inElse) n.kids = n.kidsMain;
    }
    else push({ expr: t });
  }
  if (last < src.length) push(src.slice(last));
  // The old parser never validated its stack, so an unclosed {{#each}} /
  // {{#if}} silently rendered a partial result.
  if (stack.length > 1) {
    const open = stack.slice(1).map(n => `{{#${n.kind} ${n.expr}}}`).join(', ');
    throw bindError(`unclosed block(s): ${open}`);
  }
  return root.kids;
}
function render(nodes, scopes) {
  let out = '';
  for (const n of nodes) {
    if (typeof n === 'string') out += n;
    else if (n.raw !== undefined) out += evalExpr(n.raw, scopes) ?? '';
    else if (n.kind === 'each') {
      const list = evalExpr(n.expr, scopes);
      if (list === undefined || list === null) continue;
      // Iterating a string used to walk its characters ([a][b]...); only
      // arrays (and plain objects, iterated over their values) are valid.
      const isObj = typeof list === 'object' && (Object.getPrototypeOf(list) === Object.prototype || Object.getPrototypeOf(list) === null);
      if (!Array.isArray(list) && !isObj) {
        throw bindError(`{{#each ${n.expr}}} requires an array or an object, got ${typeof list === 'string' ? 'a string' : typeof list}`);
      }
      const items = Array.isArray(list) ? list : Object.values(list);
      items.forEach((item, i) => {
        out += render(n.kids, [...scopes, { ...(typeof item === 'object' && item ? item : {}), this: item, '@index': i, '@number': i + 1 }]);
      });
    } else if (n.kind === 'if') {
      const v = evalExpr(n.expr, scopes);
      out += render(v && !(Array.isArray(v) && !v.length) ? n.kids : (n.else || []), scopes);
    } else if (n.expr !== undefined) {
      // {{@index}} / {{@number}} used to be inserted unescaped; escape them
      // like every other interpolated value.
      const v = evalExpr(n.expr, scopes);
      out += escapeText(v ?? '');
    }
  }
  return out;
}
export function bindTemplate(src, data) {
  if (typeof src !== 'string') throw bindError('template must be a string, got ' + (src === null ? 'null' : typeof src));
  return render(parse(src), [data]);
}
