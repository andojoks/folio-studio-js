// Path geometry: SVG path data and basic shapes -> normalized segments (M, L, C, Z), bounding boxes.
export const K = 0.5522847498307936; // circle -> bezier constant

const NUM = /[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/y;

function arcToBeziers(x0, y0, rx, ry, phiDeg, fa, fs, x, y) {
  if (!rx || !ry) return [{ c: 'L', x, y }];
  rx = Math.abs(rx); ry = Math.abs(ry);
  const phi = phiDeg * Math.PI / 180, cp = Math.cos(phi), sp = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const sign = fa === fs ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const co = sign * Math.sqrt(Math.max(0, num / den));
  const cxp = co * rx * y1 / ry, cyp = -co * ry * x1 / rx;
  const cx = cp * cxp - sp * cyp + (x0 + x) / 2, cy = sp * cxp + cp * cyp + (y0 + y) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const ux = (x1 - cxp) / rx, uy = (y1 - cyp) / ry, vx = (-x1 - cxp) / rx, vy = (-y1 - cyp) / ry;
  const th1 = ang(1, 0, ux, uy);
  let dth = ang(ux, uy, vx, vy);
  if (!fs && dth > 0) dth -= 2 * Math.PI; else if (fs && dth < 0) dth += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dth) / (Math.PI / 2) - 1e-9)), d = dth / n;
  const t = 4 / 3 * Math.tan(d / 4);
  const P = (th) => [cx + rx * Math.cos(th) * cp - ry * Math.sin(th) * sp, cy + rx * Math.cos(th) * sp + ry * Math.sin(th) * cp];
  const D = (th) => [-rx * Math.sin(th) * cp - ry * Math.cos(th) * sp, -rx * Math.sin(th) * sp + ry * Math.cos(th) * cp];
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = th1 + i * d, b = a + d;
    const p0 = P(a), p1 = P(b), d0 = D(a), d1 = D(b);
    out.push({ c: 'C', x1: p0[0] + t * d0[0], y1: p0[1] + t * d0[1], x2: p1[0] - t * d1[0], y2: p1[1] - t * d1[1], x: i === n - 1 ? x : p1[0], y: i === n - 1 ? y : p1[1] });
  }
  return out;
}

export function parsePathData(d) {
  const segs = [];
  let i = 0, cmd = null, cx = 0, cy = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lastC = '';
  const n = d.length;
  const ws = () => { while (i < n && (d[i] === ' ' || d[i] === ',' || d[i] === '\n' || d[i] === '\t' || d[i] === '\r')) i++; };
  const num = () => { ws(); NUM.lastIndex = i; const m = NUM.exec(d); if (!m) return NaN; i = NUM.lastIndex; return parseFloat(m[0]); };
  const flag = () => { ws(); const c = d[i]; if (c === '0' || c === '1') { i++; return +c; } return NaN; };
  for (;;) {
    ws();
    if (i >= n) break;
    const ch = d[i];
    if (/[a-zA-Z]/.test(ch)) { cmd = ch; i++; if (cmd === 'Z' || cmd === 'z') { segs.push({ c: 'Z' }); cx = sx; cy = sy; lastC = 'Z'; continue; } }
    else if (!cmd) break;
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? cx : 0, oy = rel ? cy : 0;
    let ok = true;
    if (C === 'M') {
      const x = num() + ox, y = num() + oy; ok = !isNaN(x + y);
      if (ok) { segs.push({ c: 'M', x, y }); cx = sx = x; cy = sy = y; cmd = rel ? 'l' : 'L'; }
    } else if (C === 'L') {
      const x = num() + ox, y = num() + oy; ok = !isNaN(x + y);
      if (ok) { segs.push({ c: 'L', x, y }); cx = x; cy = y; }
    } else if (C === 'H') { const x = num() + ox; ok = !isNaN(x); if (ok) { segs.push({ c: 'L', x, y: cy }); cx = x; } }
    else if (C === 'V') { const y = num() + oy; ok = !isNaN(y); if (ok) { segs.push({ c: 'L', x: cx, y }); cy = y; } }
    else if (C === 'C') {
      const x1 = num() + ox, y1 = num() + oy, x2 = num() + ox, y2 = num() + oy, x = num() + ox, y = num() + oy;
      ok = !isNaN(x1 + y1 + x2 + y2 + x + y);
      if (ok) { segs.push({ c: 'C', x1, y1, x2, y2, x, y }); lcx = x2; lcy = y2; cx = x; cy = y; }
    } else if (C === 'S') {
      const x2 = num() + ox, y2 = num() + oy, x = num() + ox, y = num() + oy; ok = !isNaN(x2 + y2 + x + y);
      if (ok) {
        const x1 = lastC === 'C' ? 2 * cx - lcx : cx, y1 = lastC === 'C' ? 2 * cy - lcy : cy;
        segs.push({ c: 'C', x1, y1, x2, y2, x, y }); lcx = x2; lcy = y2; cx = x; cy = y;
      }
    } else if (C === 'Q' || C === 'T') {
      let qx, qy, x, y;
      if (C === 'Q') { qx = num() + ox; qy = num() + oy; }
      x = num() + ox; y = num() + oy;
      ok = !isNaN(x + y);
      if (ok) {
        if (C === 'T') { qx = lastC === 'Q' ? 2 * cx - lcx : cx; qy = lastC === 'Q' ? 2 * cy - lcy : cy; }
        segs.push({ c: 'C', x1: cx + 2 / 3 * (qx - cx), y1: cy + 2 / 3 * (qy - cy), x2: x + 2 / 3 * (qx - x), y2: y + 2 / 3 * (qy - y), x, y });
        lcx = qx; lcy = qy; cx = x; cy = y;
      }
    } else if (C === 'A') {
      const rx = num(), ry = num(), rot = num(), fa = flag(), fs = flag(), x = num() + ox, y = num() + oy;
      ok = !isNaN(rx + ry + rot + fa + fs + x + y);
      if (ok) { segs.push(...arcToBeziers(cx, cy, rx, ry, rot, fa, fs, x, y)); cx = x; cy = y; }
    } else break;
    if (!ok) break;
    lastC = C === 'S' ? 'C' : C === 'T' ? 'Q' : C;
  }
  return segs;
}

export function rectSegs(x, y, w, h, rx = 0, ry = 0) {
  if (rx || ry) {
    if (!rx) rx = ry; if (!ry) ry = rx;
    rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
    const kx = K * rx, ky = K * ry, r = x + w, b = y + h;
    return [{ c: 'M', x: x + rx, y }, { c: 'L', x: r - rx, y },
      { c: 'C', x1: r - rx + kx, y1: y, x2: r, y2: y + ry - ky, x: r, y: y + ry }, { c: 'L', x: r, y: b - ry },
      { c: 'C', x1: r, y1: b - ry + ky, x2: r - rx + kx, y2: b, x: r - rx, y: b }, { c: 'L', x: x + rx, y: b },
      { c: 'C', x1: x + rx - kx, y1: b, x2: x, y2: b - ry + ky, x, y: b - ry }, { c: 'L', x, y: y + ry },
      { c: 'C', x1: x, y1: y + ry - ky, x2: x + rx - kx, y2: y, x: x + rx, y }, { c: 'Z' }];
  }
  return [{ c: 'M', x, y }, { c: 'L', x: x + w, y }, { c: 'L', x: x + w, y: y + h }, { c: 'L', x, y: y + h }, { c: 'Z' }];
}
export function ellipseSegs(cx, cy, rx, ry) {
  const kx = K * rx, ky = K * ry;
  return [{ c: 'M', x: cx + rx, y: cy },
    { c: 'C', x1: cx + rx, y1: cy + ky, x2: cx + kx, y2: cy + ry, x: cx, y: cy + ry },
    { c: 'C', x1: cx - kx, y1: cy + ry, x2: cx - rx, y2: cy + ky, x: cx - rx, y: cy },
    { c: 'C', x1: cx - rx, y1: cy - ky, x2: cx - kx, y2: cy - ry, x: cx, y: cy - ry },
    { c: 'C', x1: cx + kx, y1: cy - ry, x2: cx + rx, y2: cy - ky, x: cx + rx, y: cy }, { c: 'Z' }];
}
export function polySegs(points, close) {
  const n = String(points || '').trim().split(/[\s,]+/).map(Number).filter(v => !isNaN(v));
  const segs = [];
  for (let i = 0; i + 1 < n.length; i += 2) segs.push({ c: i ? 'L' : 'M', x: n[i], y: n[i + 1] });
  if (close && segs.length) segs.push({ c: 'Z' });
  return segs;
}

/** Transform segments by matrix m. */
export function transformSegs(segs, m) {
  const t = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  return segs.map(s => {
    if (s.c === 'Z') return s;
    if (s.c === 'C') { const a = t(s.x1, s.y1), b = t(s.x2, s.y2), c = t(s.x, s.y); return { c: 'C', x1: a[0], y1: a[1], x2: b[0], y2: b[1], x: c[0], y: c[1] }; }
    const p = t(s.x, s.y); return { c: s.c, x: p[0], y: p[1] };
  });
}

/** Bounding box [x0,y0,x1,y1] of segments (curves sampled), or null when empty. */
export function segsBox(segs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cx = 0, cy = 0;
  const add = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const s of segs) {
    if (s.c === 'M' || s.c === 'L') { add(s.x, s.y); cx = s.x; cy = s.y; }
    else if (s.c === 'C') {
      for (let k = 1; k <= 16; k++) {
        const t = k / 16, u = 1 - t;
        add(u * u * u * cx + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t * t * t * s.x,
          u * u * u * cy + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t * t * t * s.y);
      }
      cx = s.x; cy = s.y;
    }
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}
