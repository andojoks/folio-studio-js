// Minimal {{mustache}}-style data binding for SVG templates.
//   {{path.to.value}}  {{value | upper}}  {{{raw}}}  {{#each list}}..{{@index}}..{{this}}..{{/each}}  {{#if x}}..{{else}}..{{/if}}
import { escapeText } from './dom.js';

export const FILTERS = {
  upper: (v) => String(v).toUpperCase(), lower: (v) => String(v).toLowerCase(),
  title: (v) => String(v).replace(/\b\w/g, c => c.toUpperCase()),
  fixed: (v, n = 2) => Number(v).toFixed(+n),
  number: (v) => Number(v).toLocaleString('en-US'),
  currency: (v, c = 'USD') => Number(v).toLocaleString('en-US', { style: 'currency', currency: c }),
  date: (v) => new Date(v).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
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
    for (const k of segs) { if (cur != null && typeof cur === 'object' && k in cur) cur = cur[k]; else { ok = false; break; } }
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
    if (t[0] === '#') { const [kind, ...rest] = t.slice(1).split(/\s+/); const n = { kind, expr: rest.join(' '), kids: [], else: null }; push(n); stack.push(n); }
    else if (t === 'else') { const n = stack[stack.length - 1]; n.else = []; n.inElse = true; n.kidsMain = n.kids; n.kids = n.else; }
    else if (t[0] === '/') { const n = stack.pop(); if (n.inElse) n.kids = n.kidsMain; }
    else push({ expr: t });
  }
  if (last < src.length) push(src.slice(last));
  return root.kids;
}
function render(nodes, scopes) {
  let out = '';
  for (const n of nodes) {
    if (typeof n === 'string') out += n;
    else if (n.raw !== undefined) out += evalExpr(n.raw, scopes) ?? '';
    else if (n.kind === 'each') {
      const list = evalExpr(n.expr, scopes) || [];
      (Array.isArray(list) ? list : Object.values(list)).forEach((item, i) => {
        out += render(n.kids, [...scopes, { ...(typeof item === 'object' && item ? item : {}), this: item, '@index': i, '@number': i + 1 }]);
      });
    } else if (n.kind === 'if') {
      const v = evalExpr(n.expr, scopes);
      out += render(v && !(Array.isArray(v) && !v.length) ? n.kids : (n.else || []), scopes);
    } else if (n.expr !== undefined) {
      if (n.expr.startsWith('@')) out += lookup(n.expr, scopes) ?? '';
      else { const v = evalExpr(n.expr, scopes); out += escapeText(v ?? ''); }
    }
  }
  return out;
}
export function bindTemplate(src, data) { return render(parse(src), [data]); }
