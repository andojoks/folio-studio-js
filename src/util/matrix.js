// 2D affine matrices as [a b c d e f], same convention as SVG matrix(a,b,c,d,e,f).
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const translate = (x, y = 0) => [1, 0, 0, 1, x, y];
export const scale = (x, y = x) => [x, 0, 0, y, 0, 0];
export const rotate = (deg, cx = 0, cy = 0) => {
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const m = [c, s, -s, c, 0, 0];
  return cx || cy ? mul(mul(translate(cx, cy), m), translate(-cx, -cy)) : m;
};
export const skewX = (deg) => [1, 0, Math.tan(deg * Math.PI / 180), 1, 0, 0];
export const skewY = (deg) => [1, Math.tan(deg * Math.PI / 180), 0, 1, 0, 0];
export function inverse(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return IDENTITY.slice();
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const isIdentity = (m) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;

/** Bounding box [x0,y0,x1,y1] of a transformed box. */
export function transformBox(m, b) {
  const pts = [apply(m, b[0], b[1]), apply(m, b[2], b[1]), apply(m, b[2], b[3]), apply(m, b[0], b[3])];
  return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])),
    Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
}

/** Parse an SVG transform list ("translate(10 20) rotate(45)") into one matrix. */
export function parseTransform(str) {
  let m = IDENTITY.slice();
  if (!str) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let t;
  while ((t = re.exec(str))) {
    const a = t[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
    let n;
    switch (t[1]) {
      case 'matrix': n = a.length === 6 ? a : IDENTITY; break;
      case 'translate': n = translate(a[0] || 0, a[1] || 0); break;
      case 'scale': n = scale(a[0] ?? 1, a[1] ?? a[0] ?? 1); break;
      case 'rotate': n = rotate(a[0] || 0, a[1] || 0, a[2] || 0); break;
      case 'skewX': n = skewX(a[0] || 0); break;
      default: n = skewY(a[0] || 0);
    }
    m = mul(m, n);
  }
  return m;
}
