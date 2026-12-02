// CSS color parsing -> {r,g,b,a} (r,g,b 0..255, a 0..1). Returns null for "none".
const NAMED = {
  black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00',
  cyan: '00ffff', aqua: '00ffff', magenta: 'ff00ff', fuchsia: 'ff00ff', gray: '808080', grey: '808080',
  silver: 'c0c0c0', maroon: '800000', olive: '808000', lime: '00ff00', teal: '008080', navy: '000080',
  purple: '800080', orange: 'ffa500', gold: 'ffd700', pink: 'ffc0cb', brown: 'a52a2a', crimson: 'dc143c',
  indigo: '4b0082', ivory: 'fffff0', beige: 'f5f5dc', tan: 'd2b48c', khaki: 'f0e68c', salmon: 'fa8072',
  coral: 'ff7f50', tomato: 'ff6347', orchid: 'da70d6', violet: 'ee82ee', plum: 'dda0dd', turquoise: '40e0d0',
  skyblue: '87ceeb', steelblue: '4682b4', royalblue: '4169e1', dodgerblue: '1e90ff', slategray: '708090',
  slategrey: '708090', lightgray: 'd3d3d3', lightgrey: 'd3d3d3', darkgray: 'a9a9a9', darkgrey: 'a9a9a9',
  dimgray: '696969', whitesmoke: 'f5f5f5', gainsboro: 'dcdcdc', darkred: '8b0000', darkgreen: '006400',
  darkblue: '00008b', midnightblue: '191970', forestgreen: '228b22', seagreen: '2e8b57', goldenrod: 'daa520',
  darkgoldenrod: 'b8860b', chocolate: 'd2691e', sienna: 'a0522d', firebrick: 'b22222', linen: 'faf0e6',
  lavender: 'e6e6fa', mintcream: 'f5fffa', snow: 'fffafa', cornsilk: 'fff8dc', wheat: 'f5deb3',
  burlywood: 'deb887', peru: 'cd853f', darkorange: 'ff8c00', lightyellow: 'ffffe0', lightblue: 'add8e6',
  lightgreen: '90ee90', lightpink: 'ffb6c1', hotpink: 'ff69b4', deeppink: 'ff1493', darkviolet: '9400d3',
  rebeccapurple: '663399', aliceblue: 'f0f8ff', ghostwhite: 'f8f8ff', honeydew: 'f0fff0', azure: 'f0ffff',
  oldlace: 'fdf5e6', seashell: 'fff5ee', papayawhip: 'ffefd5', bisque: 'ffe4c4', moccasin: 'ffe4b5',
  navajowhite: 'ffdead', palegoldenrod: 'eee8aa', saddlebrown: '8b4513', rosybrown: 'bc8f8f',
  indianred: 'cd5c5c', darkslategray: '2f4f4f', darkslategrey: '2f4f4f', cadetblue: '5f9ea0',
  cornflowerblue: '6495ed', mediumseagreen: '3cb371', limegreen: '32cd32', springgreen: '00ff7f',
  chartreuse: '7fff00', olivedrab: '6b8e23', darkolivegreen: '556b2f', darkcyan: '008b8b', darkmagenta: '8b008b'
};
const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));

export function parseColor(str) {
  if (str == null) return null;
  str = String(str).trim().toLowerCase();
  if (!str || str === 'none') return null;
  if (str === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (NAMED[str]) str = '#' + NAMED[str];
  let m;
  if (str[0] === '#') {
    let h = str.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = parseInt(h, 16);
    if (Number.isNaN(n)) return null;
    return h.length === 6
      ? { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
      : { r: (n >>> 24) & 255, g: (n >> 16) & 255, b: (n >> 8) & 255, a: (n & 255) / 255 };
  }
  if ((m = str.match(/^(rgba?|hsla?)\(([^)]+)\)$/))) {
    const p = m[2].split(/[\s,/]+/).filter(Boolean);
    const pct = (v, full) => v.endsWith('%') ? parseFloat(v) / 100 * full : parseFloat(v);
    const alpha = p[3] !== undefined ? Math.max(0, Math.min(1, pct(p[3], 1))) : 1;
    if (m[1].startsWith('rgb')) {
      return { r: clamp255(pct(p[0], 255)), g: clamp255(pct(p[1], 255)), b: clamp255(pct(p[2], 255)), a: alpha };
    }
    const h = ((parseFloat(p[0]) % 360) + 360) % 360;
    const sat = parseFloat(p[1]) / 100, lig = parseFloat(p[2]) / 100;
    const f = (n) => {
      const k = (n + h / 30) % 12, a = sat * Math.min(lig, 1 - lig);
      return lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return { r: clamp255(f(0) * 255), g: clamp255(f(8) * 255), b: clamp255(f(4) * 255), a: alpha };
  }
  return null;
}
export const toHex = (c) => '#' + [c.r, c.g, c.b].map(v => v.toString(16).padStart(2, '0')).join('');
