// Low-level PDF object model & serializer.
import { concat, latin1 } from './util/bytes.js';
import { deflate } from './util/zlib.js';

export class Ref { constructor(n) { this.n = n; } }
export class PDFString { constructor(s) { this.s = s; } }
export class Raw { constructor(s) { this.s = s; } }
export class Stream {
  constructor(dict, data, { compress = true } = {}) { this.dict = dict; this.data = typeof data === 'string' ? latin1(data) : data; this.compress = compress; }
}

export function num(n) {
  if (Number.isInteger(n)) return String(n);
  let s = n.toFixed(4);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}
function ser(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return num(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v; // names ('/Foo') and raw tokens
  if (v instanceof Ref) return `${v.n} 0 R`;
  if (v instanceof Raw) return v.s;
  if (v instanceof PDFString) return pdfText(v.s);
  if (Array.isArray(v)) return '[' + v.map(ser).join(' ') + ']';
  if (v && v.raw !== undefined && Object.keys(v).length === 1) return v.raw;
  if (typeof v === 'object') {
    let s = '<<';
    for (const k in v) if (v[k] !== undefined) s += `/${k} ${ser(v[k])} `;
    return s.trimEnd() + '>>';
  }
  throw new Error('Cannot serialize ' + typeof v);
}
function pdfText(s) {
  let h = 'FEFF';
  for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0');
  return '<' + h + '>';
}
export { pdfText };

export class PDFDoc {
  constructor() { this.objs = []; }
  alloc() { this.objs.push(null); return new Ref(this.objs.length); }
  set(ref, value) { this.objs[ref.n - 1] = value; return ref; }
  add(value) { return this.set(this.alloc(), value); }
  /** Serialize to bytes. */
  build(root, info, id) {
    const parts = [], offsets = [];
    let pos = 0;
    const push = (x) => { const b = typeof x === 'string' ? latin1(x) : x; parts.push(b); pos += b.length; };
    push('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n');
    this.objs.forEach((o, i) => {
      offsets.push(pos);
      push(`${i + 1} 0 obj\n`);
      if (o instanceof Stream) {
        let data = o.data;
        const dict = { ...o.dict };
        if (o.compress && !dict.Filter) { const z = deflate(data); if (z.length < data.length) { data = z; dict.Filter = '/FlateDecode'; } }
        dict.Length = data.length;
        push(ser(dict) + '\nstream\n'); push(data); push('\nendstream');
      } else push(ser(o));
      push('\nendobj\n');
    });
    const xref = pos;
    let x = `xref\n0 ${this.objs.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) x += String(o).padStart(10, '0') + ' 00000 n \n';
    push(x);
    const trailer = { Size: this.objs.length + 1, Root: root, Info: info, ID: [new Raw(`<${id}>`), new Raw(`<${id}>`)] };
    push(`trailer\n${ser(trailer)}\nstartxref\n${xref}\n%%EOF\n`);
    return concat(parts);
  }
}
