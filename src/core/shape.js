// 造形物（板でない立体）を、曲線やななめ線をふくむ3つの図からもとめる。
//
// 考え方:
//  1. 図ごとに、線で区切られた「面」に分ける（曲線もそのまま）。
//  2. 正面図の面・平面図の面・右側面図の面を、それぞれの向きにまっすぐのばした柱を重ねると、
//     空間が「かたまり」（正面図の面 × 平面図の面 × 右側面図の面）に分かれる。
//     かたまりを「ある・ない」のどちらかに決めると、立体が1つ決まる。
//  3. その立体を3つの向きから見たときに出る線と、かいてある線とのちがいがいちばん少ない決め方をさがす。
//       ・手前に見える面が切りかわる所 → 実線
//       ・かくれた所で面が切りかわる所 → かくれ線（かいていなくても、少し気にするだけ）
//       ・なめらかに（接して）つながる面どうしのさかいには、線は出ない
//  4. 円がかいてある図を真上から見たとき、のこりの2つの図が左右対称で同じ形なら、
//     その部分は「回転させた形」（円すい・球・つぼなど）とみなす。
//
// ここではマスを細かく分けた点で形を決め、きれいな面は solid.js でつくる。

import { SOLID, DASH, VIEW_NAMES } from './model.js';
import { flatten } from './curves.js';

const AX = { front: ['x', 'z'], top: ['x', 'y'], side: ['y', 'z'] };
const EPS = 1e-5;

/** 図の線を、向きと種類のついた線分のリストにする。ch は「同じ面のつづき」を表す名前の番号 */
export function viewSegments(view, name, chains) {
  const [U, V] = AX[name];
  const segs = [];
  const id = (s) => { let i = chains.ids.get(s); if (i === undefined) { i = chains.names.length; chains.names.push(s); chains.ids.set(s, i); } return i; };
  const smooth = (a, b) => { chains.smooth.add(a < b ? a * 100000 + b : b * 100000 + a); };
  const plane = (kind, c) => id(kind === 'V' ? `${U}=${c}` : `${V}=${c}`);
  for (let c = 0; c <= view.nu; c++)
    for (let q = 0; q < view.nv; q++) {
      const t = view.V[c + q * (view.nu + 1)];
      if (!t) continue;
      let e = q + 1;
      while (e < view.nv && view.V[c + e * (view.nu + 1)] === t) e++;
      segs.push({ a: [c, q], b: [c, e], t, ch: plane('V', c), src: ['V', c] });
      q = e - 1;
    }
  for (let c = 0; c <= view.nv; c++)
    for (let p = 0; p < view.nu; p++) {
      const t = view.H[p + c * view.nu];
      if (!t) continue;
      let e = p + 1;
      while (e < view.nu && view.H[e + c * view.nu] === t) e++;
      segs.push({ a: [p, c], b: [e, c], t, ch: plane('H', c), src: ['H', c] });
      p = e - 1;
    }
  const ends = [];
  (view.curves || []).forEach((e, n) => {
    const pts = flatten(e);
    let ch;
    if (e.k === 'line') {
      let dx = e.u2 - e.u1, dy = e.v2 - e.v1;
      const l = Math.hypot(dx, dy) * (dx < 0 || (dx === 0 && dy < 0) ? -1 : 1);
      dx /= l; dy /= l;
      ch = id(`${name}:L${dx.toFixed(4)},${dy.toFixed(4)},${(dx * e.v1 - dy * e.u1).toFixed(3)}`);
    } else if (e.k === 'arc') {
      // 同じ円の4分の1どうしは、1つの面のつづき
      const cu = e.c ? e.u2 : e.u1, cv = e.c ? e.v1 : e.v2;
      ch = id(`${name}:E${cu},${cv},${Math.abs(e.u2 - e.u1)},${Math.abs(e.v2 - e.v1)}`);
    } else if (e.k === 'circle') ch = id(`${name}:E${e.u},${e.v},${e.r},${e.r}`);
    else ch = id(`${name}:F${n}`);
    for (let i = 0; i + 1 < pts.length; i++) segs.push({ a: pts[i], b: pts[i + 1], t: e.t, ch, src: ['C', n] });
    if (e.k === 'circle') { for (const [k, c] of [['V', e.u - e.r], ['V', e.u + e.r], ['H', e.v - e.r], ['H', e.v + e.r]]) smooth(ch, plane(k, c)); return; }
    const m = pts.length, closed = Math.hypot(pts[0][0] - pts[m - 1][0], pts[0][1] - pts[m - 1][1]) < 1e-6;
    // 自由な曲線の、たて・よこに向く所（ふくらみのはし）は、そこでのたて・よこの面となめらかにつながる
    if (e.k === 'free') {
      for (let i = 1; i + 1 < m; i++) {
        if ((pts[i][0] - pts[i - 1][0]) * (pts[i + 1][0] - pts[i][0]) <= 0) smooth(ch, plane('V', Math.round(pts[i][0])));
        if ((pts[i][1] - pts[i - 1][1]) * (pts[i + 1][1] - pts[i][1]) <= 0) smooth(ch, plane('H', Math.round(pts[i][1])));
      }
    }
    if (closed) return;
    const dir = (p, q) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
    let d0 = dir(pts[0], pts[1]), d1 = dir(pts[m - 1], pts[m - 2]);
    if (e.k === 'arc') { d0 = e.c ? [0, 1] : [1, 0]; d1 = e.c ? [1, 0] : [0, 1]; }
    ends.push({ p: pts[0], d: d0, ch }, { p: pts[m - 1], d: d1, ch });
  });
  const tol = 0.22; // 接しているとみなす角度（ラジアンのおよそ）
  for (const e of ends) {
    if (Math.abs(e.d[0]) < tol) smooth(e.ch, plane('V', Math.round(e.p[0])));
    if (Math.abs(e.d[1]) < tol) smooth(e.ch, plane('H', Math.round(e.p[1])));
    for (const f of ends) if (f !== e && Math.hypot(e.p[0] - f.p[0], e.p[1] - f.p[1]) < 0.05 && Math.abs(e.d[0] * f.d[1] - e.d[1] * f.d[0]) < tol) smooth(e.ch, f.ch);
  }
  return segs;
}

/** 線分のリスト → 線で区切られた面のリスト。面 = { loop: 外まわりの点（反時計回り）, area } */
export function traceFaces(segs) {
  // まじわる所で切る
  const cuts = segs.map(() => [0, 1]);
  const box = segs.map((s) => [Math.min(s.a[0], s.b[0]), Math.max(s.a[0], s.b[0]), Math.min(s.a[1], s.b[1]), Math.max(s.a[1], s.b[1])]);
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const A = box[i], B = box[j];
      if (A[0] > B[1] + EPS || B[0] > A[1] + EPS || A[2] > B[3] + EPS || B[2] > A[3] + EPS) continue;
      const p = segs[i], q = segs[j];
      const rx = p.b[0] - p.a[0], ry = p.b[1] - p.a[1], sx = q.b[0] - q.a[0], sy = q.b[1] - q.a[1];
      const den = rx * sy - ry * sx, wx = q.a[0] - p.a[0], wy = q.a[1] - p.a[1];
      const lr = Math.hypot(rx, ry), ls = Math.hypot(sx, sy);
      if (Math.abs(den) > 1e-9 * lr * ls) {
        const t = (wx * sy - wy * sx) / den, u = (wx * ry - wy * rx) / den, et = 1e-4 / lr, eu = 1e-4 / ls;
        if (t > -et && t < 1 + et && u > -eu && u < 1 + eu) { cuts[i].push(t); cuts[j].push(u); }
      } else if (Math.abs(wx * ry - wy * rx) < 1e-5 * lr) {
        for (const e of [q.a, q.b]) cuts[i].push(((e[0] - p.a[0]) * rx + (e[1] - p.a[1]) * ry) / (lr * lr));
        for (const e of [p.a, p.b]) cuts[j].push(((e[0] - q.a[0]) * sx + (e[1] - q.a[1]) * sy) / (ls * ls));
      }
    }
  const nodes = [], at = new Map(), G = 1e-3;
  const node = (x, y) => {
    const gx = Math.round(x / G), gy = Math.round(y / G);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const k = at.get((gx + a) * 4194304 + gy + b);
      if (k !== undefined && Math.hypot(nodes[k][0] - x, nodes[k][1] - y) < G) return k;
    }
    // 方眼の線の上の点は、ぴったりの値にする
    const sn = (v) => (Math.abs(v - Math.round(v)) < G ? Math.round(v) : v);
    nodes.push([sn(x), sn(y)]); at.set(gx * 4194304 + gy, nodes.length - 1); return nodes.length - 1;
  };
  const adj = [];
  const link = (a, b) => { (adj[a] || (adj[a] = new Set())).add(b); (adj[b] || (adj[b] = new Set())).add(a); };
  segs.forEach((s, i) => {
    const ts = cuts[i].filter((t) => t > -1e-3 && t < 1 + 1e-3).map((t) => Math.max(0, Math.min(1, t))).sort((a, b) => a - b);
    let prev = node(...s.a);
    for (const t of ts) {
      const n = t === 0 ? node(...s.a) : t === 1 ? node(...s.b) : node(s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t);
      if (n !== prev) link(prev, n);
      prev = n;
    }
  });
  // 行き止まりの線を取りのぞく
  const stack = [];
  for (let i = 0; i < nodes.length; i++) if (adj[i] && adj[i].size === 1) stack.push(i);
  while (stack.length) {
    const n = stack.pop();
    if (adj[n].size !== 1) continue;
    const [m] = adj[n];
    adj[n].delete(m); adj[m].delete(n);
    if (adj[m].size === 1) stack.push(m);
  }
  // 面のまわりをたどる
  const order = adj.map((s, i) => (s ? [...s].sort((a, b) => Math.atan2(nodes[a][1] - nodes[i][1], nodes[a][0] - nodes[i][0]) - Math.atan2(nodes[b][1] - nodes[i][1], nodes[b][0] - nodes[i][0])) : []));
  const used = new Set(), faces = [];
  for (let i = 0; i < nodes.length; i++)
    for (const j0 of order[i] || []) {
      if (used.has(i * 65536 + j0)) continue;
      let a = i, b = j0;
      const loop = [];
      while (!used.has(a * 65536 + b)) {
        used.add(a * 65536 + b);
        loop.push(nodes[a]);
        const o = order[b], k = o.indexOf(a);
        const c = o[(k + o.length - 1) % o.length]; // いちばん左へ曲がる
        a = b; b = c;
      }
      let area = 0;
      for (let k = 0; k < loop.length; k++) { const p = loop[k], q = loop[(k + 1) % loop.length]; area += p[0] * q[1] - q[0] * p[1]; }
      if (area / 2 > 0.02) faces.push({ loop, area: area / 2 });
    }
  return faces.sort((a, b) => b.area - a.area);
}

/**
 * 図を細かい点でしらべる。点は (i + 0.5) / K の位置。まわりに1点ずつ、図の外の点をつける。
 * lab: 点がどの面にあるか（0 は図の外）, cu / cv: となりの点とのあいだにある線（面の名前の番号 + 1）, tu / tv: その線の種類
 */
function rasterView(segs, faces, nu, nv, K, name) {
  const w = nu * K + 2, h = nv * K + 2;
  // 点が線にぴったり重ならないように、わずかにずらす（ずらし方は、立体の向き x・y・z ごとに決める）
  const [J, JV] = AX[name].map((a) => ({ x: 0.0123, y: -0.0086, z: 0.0051 })[a]);
  const px = (i) => (i - 1 + 0.5 + J) / K, py = (j) => (j - 1 + 0.5 + JV) / K;
  const lab = new Uint16Array(w * h);
  // 大きい面からぬり、内がわの小さい面で上書きする
  faces.forEach((f, n) => {
    let y0 = Infinity, y1 = -Infinity;
    for (const p of f.loop) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
    for (let j = Math.max(1, Math.floor(y0 * K)); j <= Math.min(h - 2, Math.ceil(y1 * K) + 1); j++) {
      const y = py(j), xs = [];
      for (let k = 0; k < f.loop.length; k++) {
        const a = f.loop[k], b = f.loop[(k + 1) % f.loop.length];
        if ((a[1] <= y) !== (b[1] <= y)) xs.push(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let i = Math.max(1, Math.ceil(xs[k] * K + 0.5 - J)); i <= w - 2 && px(i) < xs[k + 1]; i++) lab[i + j * w] = n + 1;
    }
  });
  const cu = new Uint16Array(w * h), cv = new Uint16Array(w * h), tu = new Uint8Array(w * h), tv = new Uint8Array(w * h), su = new Int32Array(w * h).fill(-1), sv = new Int32Array(w * h).fill(-1);
  const xu = new Float32Array(w * h), xv = new Float32Array(w * h); // 線とまじわる位置（マス）
  segs.forEach((s, n) => {
    const [x1, y1] = s.a, [x2, y2] = s.b;
    for (let j = 0; j < h; j++) {
      const y = py(j);
      if ((y1 <= y) === (y2 <= y)) continue;
      const hit = x1 + ((x2 - x1) * (y - y1)) / (y2 - y1), i = Math.floor(hit * K + 0.5 - J);
      if (i < 0 || i >= w - 1) continue;
      const o = i + j * w;
      if (!cu[o] || (tu[o] === DASH && s.t === SOLID)) { cu[o] = s.ch + 1; tu[o] = s.t; su[o] = n; xu[o] = hit; }
    }
    for (let i = 0; i < w; i++) {
      const x = px(i);
      if ((x1 <= x) === (x2 <= x)) continue;
      const hit = y1 + ((y2 - y1) * (x - x1)) / (x2 - x1), j = Math.floor(hit * K + 0.5 - JV);
      if (j < 0 || j >= h - 1) continue;
      const o = i + j * w;
      if (!cv[o] || (tv[o] === DASH && s.t === SOLID)) { cv[o] = s.ch + 1; tv[o] = s.t; sv[o] = n; xv[o] = hit; }
    }
  });
  return { w, h, lab, cu, cv, tu, tv, su, sv, xu, xv, px, py };
}

/** 円（4つの4分の1円弧でもよい）の中心ごとの、いちばん大きい半径 */
function circleCenters(view) {
  const map = new Map();
  const add = (u, v, r) => { const k = `${u},${v}`; const o = map.get(k); if (!o || o.r < r) map.set(k, { u, v, r }); };
  const quads = new Map();
  for (const e of view.curves || []) {
    if (e.k === 'circle') add(e.u, e.v, e.r);
    if (e.k !== 'arc' || Math.abs(e.u2 - e.u1) !== Math.abs(e.v2 - e.v1)) continue;
    const cu = e.c ? e.u2 : e.u1, cv = e.c ? e.v1 : e.v2, r = Math.abs(e.u2 - e.u1), k = `${cu},${cv},${r}`;
    if (!quads.has(k)) quads.set(k, new Set());
    quads.get(k).add(`${Math.sign(e.u1 + e.u2 - 2 * cu)},${Math.sign(e.v1 + e.v2 - 2 * cv)}`);
    if (quads.get(k).size === 4) add(cu, cv, r);
  }
  return [...map.values()];
}

/**
 * P: { nx, ny, nz, front, top, side }（1マス単位・立体の座標にそろえた図。extract.js の unit）
 * もどり値:
 *   { faces: {front,top,side}, cells: [{ f, t, s, zone, on }], zones, bad: [...], drawnLen, badLen }
 */
export function solveShape(P, { allHidden = false, budgetMs = 1500 } = {}) {
  const started = Date.now();
  const { nx, ny, nz } = P;
  const chains = { ids: new Map(), names: [], smooth: new Set() };
  const segs = {}, faces = {};
  for (const n of VIEW_NAMES) { segs[n] = viewSegments(P[n], n, chains); faces[n] = traceFaces(segs[n]); }
  if (VIEW_NAMES.some((n) => !faces[n].length)) return { fail: 'OPEN', view: VIEW_NAMES.find((n) => !faces[n].length) };
  let K = 8;
  while (K > 2 && (nx * K + 2) * (ny * K + 2) * (nz * K + 2) > 1.6e6) K--;
  const R = { front: rasterView(segs.front, faces.front, nx, nz, K, 'front'), top: rasterView(segs.top, faces.top, nx, ny, K, 'top'), side: rasterView(segs.side, faces.side, ny, nz, K, 'side') };

  const plans = [[]];
  const zones = findZones(P, R, K, { nx, ny, nz }, chains.names);
  if (zones.length) plans.unshift(zones);
  let best = null;
  for (const z of plans) {
    if (best && best.visLen < 0.5) break;
    const r = solveWith(z, budgetMs / plans.length);
    if (!best || r.visLen < best.visLen - 0.5) best = r;
  }
  return { faces, segs, K, size: [nx, ny, nz], ...best, ms: Date.now() - started };

  function solveWith(zoneList, ms) {
    const F = R.front, T = R.top, S = R.side;
    const X = nx * K + 2, Y = ny * K + 2, Z = nz * K + 2;
    const planeOf = (c) => { const s = chains.names[c - 1]; return s.indexOf('=') === 1; };
    const smooth = new Set(chains.smooth);
    const cid = (s) => { let i = chains.ids.get(s); if (i === undefined) { i = chains.names.length; chains.names.push(s); chains.ids.set(s, i); } return i + 1; };

    // 点ごとの、かたまりの番号
    const cells = [null], index = new Map();
    const vox = new Uint16Array(X * Y * Z);
    const zoneAt = zoneList.length ? new Uint8Array(X * Y * Z) : null;
    // 回転させた形の部分: 軸からのきょり r と、軸にそった位置 a の点で、正面図・右側面図を引き直す
    const zc = zoneList.map((z) => {
      const P1 = { z: F, y: T, x: T }[z.axis], P2 = { z: S, y: S, x: F }[z.axis];
      const RR = (z.r + 1) * K + 4;
      return { ...z, P1, P2, RR, tag: `rot${z.axis}${z.u},${z.v}/` };
    });
    const lookR = (z, r, a) => { // r: 点の数でのきょり, a: 軸にそった点の番号
      const c1 = z.c1 * K + 0.5, c2 = z.c2 * K + 0.5; // 点の番号での中心
      const i1 = Math.round(c1 + r + 1e-6), i2 = Math.round(c2 + r + 1e-6);
      let f, s;
      if (z.axis === 'z') { f = i1 < F.w ? F.lab[i1 + a * F.w] : 0; s = i2 < S.w ? S.lab[i2 + a * S.w] : 0; }
      else if (z.axis === 'y') { f = i1 < T.w ? T.lab[i1 + a * T.w] : 0; s = i2 < S.h ? S.lab[a + i2 * S.w] : 0; }
      else { f = i1 < T.h ? T.lab[a + i1 * T.w] : 0; s = i2 < F.h ? F.lab[a + i2 * F.w] : 0; }
      return [f, s];
    };
    const polar = (n, x, y, z) => {
      const q = zc[n];
      return [n, Math.hypot((q.axis === 'z' || q.axis === 'y' ? x : y) - (q.c1 * K + 0.5), (q.axis === 'z' ? y : z) - (q.c2 * K + 0.5)), q.axis === 'z' ? z : q.axis === 'y' ? y : x];
    };
    const inZone = (x, y, z) => {
      for (let n = 0; n < zc.length; n++) {
        const q = zc[n], a = q.axis === 'z' ? z : q.axis === 'y' ? y : x;
        if (a < q.a0 || a > q.a1) continue;
        const d1 = (q.axis === 'z' || q.axis === 'y' ? x : y) - (q.c1 * K + 0.5), d2 = (q.axis === 'z' ? y : z) - (q.c2 * K + 0.5);
        const r = Math.hypot(d1, d2);
        // 軸のまわりから大きくはなれた点は、別の部分
        if (r > q.r * K * 1.45 + 2) continue;
        return [n, r, a];
      }
      return null;
    };
    for (let z = 1; z < Z - 1; z++)
      for (let y = 1; y < Y - 1; y++) {
        const s0 = S.lab[y + z * S.w];
        if (!s0) continue;
        for (let x = 1; x < X - 1; x++) {
          let f = F.lab[x + z * F.w], t = T.lab[x + y * T.w], s = s0, zn = 0;
          if (!f || !t) continue;
          if (zoneAt) {
            const q = inZone(x, y, z);
            if (q) {
              const [n, r, a] = q, ax = zc[n].axis;
              const [g1, g2] = lookR(zc[n], r, a);
              if (!g1 || !g2) { zoneAt[x + X * (y + Y * z)] = n + 1; continue; }
              if (ax === 'z') { f = g1; s = g2; } else if (ax === 'y') { t = g1; s = g2; } else { t = g1; f = g2; }
              zn = n + 1;
              zoneAt[x + X * (y + Y * z)] = zn;
            }
          }
          const key = ((zn * 512 + f) * 512 + t) * 512 + s;
          let c = index.get(key);
          if (c === undefined) { c = cells.length; if (c > 65000) return { visLen: Infinity }; cells.push({ f, t, s, zone: zn, n: 0 }); index.set(key, c); }
          cells[c].n++;
          vox[x + X * (y + Y * z)] = c;
        }
      }
    for (const z of zc) {
      // 円のふちと、回転させた形の側面は、同じ面とみなす
      z.names = chains.names.map((s, i) => [s, i]).filter(([s]) => s.startsWith(`${z.view}:E${z.u},${z.v},`)).map(([, i]) => i + 1);
    }

    // となりの点とのさかいにある面の名前
    const rayChain = (axis, x, y, z) => {
      // (x,y,z) と、その次の点（axis の向き）のあいだ
      const x2 = x + (axis === 0), y2 = y + (axis === 1), z2 = z + (axis === 2);
      let zoneChain = 0;
      if (zoneAt) {
        const n = zoneAt[x + X * (y + Y * z)] || zoneAt[x2 + X * (y2 + Y * z2)];
        if (n) {
          zoneChain = profileChain(zc[n - 1], polar(n - 1, x, y, z), polar(n - 1, x2, y2, z2));
        }
      }
      if (zoneChain) return zoneChain;
      const [c1, c2] = crossAt(axis, x, y, z);
      if (c1 && c2) return planeOf(c1) ? c1 : planeOf(c2) ? c2 : c1;
      return c1 || c2;
    };
    // となりの点とのあいだで、2つの図の線を通るときの、それぞれの面と位置
    const crossAt = (axis, x, y, z) => {
      if (axis === 1) { const a = x + y * T.w, b = y + z * S.w; return [T.cv[a], S.cu[b], T.xv[a], S.xu[b]]; }
      if (axis === 0) { const a = x + y * T.w, b = x + z * F.w; return [T.cu[a], F.cu[b], T.xu[a], F.xu[b]]; }
      const a = x + z * F.w, b = y + z * S.w; return [F.cv[a], S.cv[b], F.xv[a], S.xv[b]];
    };
    // 2つの図の線を同じ間で通るときは、先に通るほうで1度区切る（あいだのかたまりをはさむ）
    const between = (axis, x, y, z, back) => {
      if (zoneAt && (zoneAt[x + X * (y + Y * z)] || zoneAt[x + (axis === 0) + X * (y + (axis === 1) + Y * (z + (axis === 2)))])) return null;
      const [c1, c2, p1, p2] = crossAt(axis, x, y, z);
      if (!c1 || !c2 || Math.abs(p1 - p2) < 1e-4) return null;
      const A = [x, y, z], B = [x + (axis === 0), y + (axis === 1), z + (axis === 2)];
      const lab = (p) => [F.lab[p[0] + p[2] * F.w], T.lab[p[0] + p[1] * T.w], S.lab[p[1] + p[2] * S.w]];
      let la = lab(A), lb = lab(B);
      if (back) [la, lb] = [lb, la];
      const firstIs1 = (p1 < p2) !== back;
      const k1 = axis === 2 ? 0 : 1, k2 = axis === 0 ? 0 : 2; // それぞれの線が、どの図のものか
      const mid = la.slice(); mid[firstIs1 ? k1 : k2] = lb[firstIs1 ? k1 : k2];
      let c = 0;
      if (mid[0] && mid[1] && mid[2]) { c = index.get((mid[0] * 512 + mid[1]) * 512 + mid[2]); if (c === undefined) return null; }
      return [c, firstIs1 ? c1 : c2, firstIs1 ? c2 : c1];
    };
    const profCache = new Map();
    function profileChain(q, A, B) {
      const c = q.c1 * K + 0.5;
      const iA = Math.round(c + A[1] + 1e-6), iB = Math.round(c + B[1] + 1e-6), a = A[2], b = B[2];
      const key = ((q.id * 1024 + iA) * 1024 + iB) * 2048 + a * 2 + (b > a ? 1 : 0);
      let v = profCache.get(key);
      if (v !== undefined) return v;
      v = 0;
      const M = q.P1, horizontal = q.axis !== 'x'; // 軸からのきょりが、図のよこ向きか
      const get = (r, ax, along) => {
        if (horizontal) { if (r < 0 || r >= M.w || ax < 0 || ax >= M.h) return 0; return along ? M.cv[r + ax * M.w] : M.cu[r + ax * M.w]; }
        if (r < 0 || r >= M.h || ax < 0 || ax >= M.w) return 0;
        return along ? M.cu[ax + r * M.w] : M.cv[ax + r * M.w];
      };
      for (let i = Math.min(iA, iB); i < Math.max(iA, iB); i++) v = get(i, a, false) || v;
      if (!v && b !== a) v = get(iA, Math.min(a, b), true) || get(iB, Math.min(a, b), true);
      // 点のあらさで見つからないときは、すぐ近くの線
      for (let d = 1; d <= 2 && !v; d++) for (const [i, k] of [[iA + d, a], [iA - d, a], [iA, a + d], [iA, a - d]]) if (k >= q.a0 && k <= q.a1) v = v || get(i, k, false) || get(i, k, true);
      if (v) {
        const s = chains.names[v - 1], axial = `${q.axis}=`;
        if (!s.startsWith(axial)) v = cid(q.tag + s);
      }
      profCache.set(key, v);
      return v;
    }

    // 図ごとに、点の奥行き方向のならび（かたまりと、さかいの面）をしらべ、同じならびをまとめる
    const sigs = [], sigIndex = new Map();
    const sigOf = (list) => { const k = list.join(); let i = sigIndex.get(k); if (i === undefined) { i = sigs.length; sigs.push(list); sigIndex.set(k, i); } return i; };
    const pairs = new Map(), where = new Map();
    const views = [
      ['front', F, (i, j, d) => [i, d, j], 1, Y, false],
      ['top', T, (i, j, d) => [i, j, d], 2, Z, true],
      ['side', S, (i, j, d) => [d, i, j], 0, X, true],
    ];
    for (const [name, M, at, axis, D, rev] of views) {
      const col = new Int32Array(M.w * M.h);
      for (let j = 0; j < M.h; j++)
        for (let i = 0; i < M.w; i++) {
          const list = [];
          if (M.lab[i + j * M.w]) {
            let prev = 0;
            for (let k = 1; k < D; k++) {
              const d = rev ? D - 1 - k : k;
              const [x, y, z] = at(i, j, d), c = vox[x + X * (y + Y * z)];
              if (c !== prev) { const [x0, y0, z0] = at(i, j, rev ? d : d - 1), m = between(axis, x0, y0, z0, rev);
                if (m) { if (m[0] !== prev) list.push(m[0], m[1]); if (m[0] !== c) list.push(c, m[2]); } else list.push(c, rayChain(axis, x0, y0, z0));
                prev = c;
              }
            }
          }
          col[i + j * M.w] = sigOf(list);
        }
      const put = (a, b, t, o, dir) => {
        if (a === b && !t) return;
        const k = `${a < b ? a : b},${a < b ? b : a},${t}`;
        let p = pairs.get(k);
        if (!p) { p = { a: Math.min(a, b), b: Math.max(a, b), t, n: 0, at: [] }; pairs.set(k, p); }
        p.n++;
        p.at.push([name, o, dir]);
      };
      for (let j = 0; j < M.h; j++)
        for (let i = 0; i < M.w; i++) {
          const o = i + j * M.w;
          if (i + 1 < M.w) put(col[o], col[o + 1], M.tu[o], o, 0);
          if (j + 1 < M.h) put(col[o], col[o + M.w], M.tv[o], o, 1);
        }
    }

    // ---- 「ある・ない」をさがす ----
    const N = cells.length;
    const on = new Uint8Array(N).fill(1);
    on[0] = 0;
    const same = (p, q) => p === q || (p && q && smooth.has(p < q ? (p - 1) * 100000 + q - 1 : (q - 1) * 100000 + p - 1));
    for (const z of zc) for (const c of z.names) chains.names.forEach((s, i) => { if (s.startsWith(z.tag)) { const p = Math.min(i, c - 1), q = Math.max(i, c - 1); smooth.add(p * 100000 + q); } });
    // なめらかにつながる線どうしは、回転させた面でもなめらか
    for (const z of zc) {
      const mine = chains.names.map((s, i) => [s, i]).filter(([s]) => s.startsWith(z.tag));
      for (const [s, i] of mine) for (const [s2, i2] of mine) {
        if (i >= i2) continue;
        const p = chains.ids.get(s.slice(s.indexOf('/') + 1)), q = chains.ids.get(s2.slice(s2.indexOf('/') + 1));
        if (chains.smooth.has(Math.min(p, q) * 100000 + Math.max(p, q))) smooth.add(i * 100000 + i2);
      }
      for (const [s, i] of mine) chains.names.forEach((s2, j) => {
        if (!s2.startsWith(`${z.axis}=`)) return;
        const p = chains.ids.get(s.slice(s.indexOf('/') + 1));
        if (chains.smooth.has(Math.min(p, j) * 100000 + Math.max(p, j))) smooth.add(Math.min(i, j) * 100000 + Math.max(i, j));
      });
    }
    const surf = (g) => { const l = sigs[g], out = []; let cur = 0; for (let k = 0; k < l.length; k += 2) { const v = on[l[k]]; if (v !== cur) { out.push(l[k + 1]); cur = v; } } return out; };
    const plist = [...pairs.values()];
    const sigCells = sigs.map((l) => { const s = new Set(); for (let k = 0; k < l.length; k += 2) if (l[k]) s.add(l[k]); return s; });
    const cellPairs = Array.from({ length: N }, () => []);
    plist.forEach((p, i) => { for (const c of new Set([...sigCells[p.a], ...sigCells[p.b]])) cellPairs[c].push(i); });
    const LAMBDA = allHidden ? 0.5 : 0.04;
    const judge = (p, sa, sb) => {
      const vis = !same(sa[0] || 0, sb[0] || 0);
      let hid = sa.length !== sb.length;
      if (!hid) for (let k = 1; k < sa.length; k++) if (!same(sa[k], sb[k])) { hid = true; break; }
      if (p.t === SOLID) return vis ? 0 : 1;
      if (p.t === DASH) return vis ? 1 : hid ? 0 : 1;
      return vis ? 1 : hid ? LAMBDA : 0;
    };
    let cache = sigs.map((_, g) => surf(g));
    const costs = plist.map((p) => judge(p, cache[p.a], cache[p.b]) * p.n);
    let total = costs.reduce((a, b) => a + b, 0);
    // set のかたまりを反対にしたときの、ちがいの増えへり
    const flip = (set, commit) => {
      const ps = new Set();
      for (const c of set) { on[c] ^= 1; for (const i of cellPairs[c]) ps.add(i); }
      const tmp = new Map();
      const get = (g) => { let s = tmp.get(g); if (!s) { s = surf(g); tmp.set(g, s); } return s; };
      let d = 0;
      const next = [];
      for (const i of ps) { const p = plist[i], v = judge(p, get(p.a), get(p.b)) * p.n; d += v - costs[i]; if (commit) next.push([i, v]); }
      if (commit) { for (const [i, v] of next) costs[i] = v; for (const [g, s] of tmp) cache[g] = s; total += d; } else for (const c of set) on[c] ^= 1;
      return d;
    };
    const groups = new Map();
    for (let c = 1; c < N; c++) {
      const q = cells[c];
      for (const k of [`c${c}`, `f${q.zone},${q.f}`, `t${q.zone},${q.t}`, `s${q.zone},${q.s}`, `a${q.zone},${q.f},${q.t}`, `b${q.zone},${q.f},${q.s}`, `d${q.zone},${q.t},${q.s}`]) { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c); }
    }
    const seen = new Set(), moves = [];
    for (const g of groups.values()) { const k = g.join(); if (!seen.has(k)) { seen.add(k); moves.push(g); } }
    const deadline = Date.now() + ms;
    const descend = () => {
      for (;;) {
        let bestD = -1e-6, bestM = null;
        for (const m of moves) {
          for (const want of [1, 0]) { // 組の中の「ある」ものを消す / 「ない」ものを足す
            const set = m.filter((c) => on[c] === want);
            if (!set.length) continue;
            const vol = set.reduce((a, c) => a + cells[c].n, 0);
            const d = flip(set, false) + (want ? 1e-7 : -1e-7) * vol; // 同じなら、材料の多いほう
            if (d < bestD) { bestD = d; bestM = set; }
          }
        }
        if (!bestM) return;
        flip(bestM, true);
        if (Date.now() > deadline + 1500) return;
      }
    };
    descend();
    // のこったちがい: 線ごとにまとめ、ごく短いもの（点のあらさによるもの）はのぞく
    const residual = () => {
    const bad = new Map();
    const seenAt = {}, inkAt = {};
    for (const v of VIEW_NAMES) { seenAt[v] = new Uint8Array(R[v].w * R[v].h); inkAt[v] = new Uint8Array(R[v].w * R[v].h); }
    plist.forEach((p) => {
      const vis = !same(cache[p.a][0] || 0, cache[p.b][0] || 0);
      if (vis || p.t === SOLID) for (const [view, o] of p.at) { if (vis) seenAt[view][o] = 1; if (p.t === SOLID) inkAt[view][o] = 1; }
    });
    const around = (map, w, o) => { for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) if (map[o + a + b * w]) return true; return false; };
    let drawn = 0, hidden = 0;
    plist.forEach((p, i) => {
      if (p.t) drawn += p.n;
      if (costs[i] < p.n * 0.99) { if (costs[i] > 0) hidden += p.n; return; }
      const vis = !same(cache[p.a][0] || 0, cache[p.b][0] || 0);
      const nm = (c) => chains.names[c - 1] || "-"; const why = `${nm(cache[p.a][0])} / ${nm(cache[p.b][0])}`;
      const code = p.t === SOLID ? 'EXTRA' : p.t === DASH ? (vis ? 'SHOULD_SOLID' : 'EXTRA_DASH') : 'LACK';
      for (const [view, o, dir] of p.at) {
        const M = R[view];
        // 点のあらさで、となりの点にずれているだけなら合っている
        if (code === 'EXTRA' ? around(seenAt[view], M.w, o) : code === 'LACK' && around(inkAt[view], M.w, o)) continue;
        const n = p.t ? (dir ? M.sv[o] : M.su[o]) : -1;
        const src = n >= 0 ? segs[view][n].src : null;
        const k = `${view}|${code}|${src ? src.join() : ''}`;
        if (!bad.has(k)) bad.set(k, { view, code, src, n: 0, pts: [], why });
        const g = bad.get(k);
        g.n++;
        const i2 = o % M.w, j2 = Math.floor(o / M.w);
        g.pts.push([(i2 - 0.5 + (dir ? 0 : 0.5)) / K, (j2 - 0.5 + (dir ? 0.5 : 0)) / K]);
      }
    });
    const list = [];
    for (const g of bad.values()) {
      // 線のない所のちがいは、つながったまとまりごとに長さをはかる
      const groups2 = g.src ? [g.pts] : clumps(g.pts, 2.3 / K);
      for (const pts of groups2) if (pts.length / K >= 0.9) list.push({ why: g.why, view: g.view, code: g.code, src: g.src, pts, len: pts.length / K });
    }
    // 面と面がまじわる曲線は、手でかくと少しずれる。すぐ近くに線がかいてあれば、合っているとみなす
    for (const g of list) {
      if (g.code !== 'LACK') continue;
      for (const h of list) {
        if (h.view !== g.view || h.code !== 'EXTRA' || !h.src || h.src[0] !== 'C') continue;
        const close = (a, b) => a.filter((p) => !b.some((q) => Math.abs(p[0] - q[0]) < 0.6 && Math.abs(p[1] - q[1]) < 0.6));
        const g2 = close(g.pts, h.pts), h2 = close(h.pts, g.pts);
        g.pts = g2; h.pts = h2; g.len = g2.length / K; h.len = h2.length / K;
      }
    }
    for (let i = list.length - 1; i >= 0; i--) if (list[i].len < 0.9) list.splice(i, 1);
    return { list, drawn, hidden };
    };
    let bestOn = on.slice(), bestTotal = total;
    // 行きづまったときのために、少しくずしてからやり直してみる
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const goal = () => !residual().list.length;
    while (!goal() && Date.now() < deadline && moves.length > 1) {
      const kicks = 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < kicks; k++) { const m = moves[Math.floor(rnd() * moves.length)], want = rnd() < 0.5 ? 1 : 0, set = m.filter((c) => on[c] === want); if (set.length) flip(set, true); }
      descend();
      if (total < bestTotal - 1e-6) { bestTotal = total; bestOn = on.slice(); } else {
        const back = []; for (let c = 1; c < N; c++) if (on[c] !== bestOn[c]) back.push(c);
        if (back.length) flip(back, true);
      }
    }
    { const back = []; for (let c = 1; c < N; c++) if (on[c] !== bestOn[c]) back.push(c); if (back.length) flip(back, true); }

    const { list, drawn, hidden } = residual();
    const visLen = list.reduce((a, g) => a + g.len, 0);
    return { cells: cells.slice(1).map((c, i) => ({ ...c, on: !!on[i + 1] })), zones: zoneList, bad: list, visLen, drawnLen: drawn / K, hiddenLen: hidden / K, count: N - 1 };
  }
}

function clumps(pts, d) {
  const left = new Set(pts.map((_, i) => i)), out = [];
  while (left.size) {
    const [f] = left; left.delete(f);
    const g = [pts[f]], q = [f];
    while (q.length) {
      const c = pts[q.pop()];
      for (const i of [...left]) if (Math.abs(pts[i][0] - c[0]) <= d && Math.abs(pts[i][1] - c[1]) <= d) { left.delete(i); q.push(i); g.push(pts[i]); }
    }
    out.push(g);
  }
  return out;
}

/** 回転させた形（円すい・球など）とみなせる部分をさがす */
function findZones(P, R, K, dim, names) {
  const out = [];
  const setups = [
    // 円のある図, 軸, 軸からのきょりをはかる図2つ（よこ向きか）, 軸の長さ
    ['top', 'z', [R.front, true], [R.side, true], dim.nz],
    ['front', 'y', [R.top, true], [R.side, false], dim.ny],
    ['side', 'x', [R.top, false], [R.front, false], dim.nx],
  ];
  for (const [view, axis, A, B, len] of setups) {
    for (const c of circleCenters(P[view])) {
      if (!Number.isInteger(c.u * 2) || !Number.isInteger(c.v * 2)) continue;
      // 軸にそった位置 a での、中心からはしまでの切れ目の位置
      const read = ([M, hor], center, a, dir) => {
        const RR = Math.ceil(c.r * K) + 3, res = [];
        const at = (r) => { const i = Math.round(center * K + 0.5 + dir * (r + 0.5)); return hor ? (i < 0 || i >= M.w ? 0 : M.lab[i + a * M.w]) : (i < 0 || i >= M.h ? 0 : M.lab[a + i * M.w]); };
        let prev = at(0);
        const first = prev ? 1 : 0;
        for (let r = 1; r < RR; r++) { const l = at(r); if (l !== prev) { res.push(r); prev = l; } }
        return { res, first, open: prev !== 0 };
      };
      const rows = [];
      for (let a = 1; a <= len * K; a++) {
        const p = [read(A, c.u, a, 1), read(A, c.u, a, -1), read(B, c.v, a, 1), read(B, c.v, a, -1)];
        const ok = p.every((q) => q.first === p[0].first && !q.open && q.res.length === p[0].res.length && q.res.every((r, i) => Math.abs(r - p[0].res[i]) <= 1.5));
        rows.push(ok && p[0].res.length ? p[0].res : null);
      }
      // 図をよこ切る線（段）で区切る
      const [M, hor] = A, mid = Math.round(c.u * K + 0.5);
      const step = (a) => { for (const o of [0, 1, -1]) { const v = hor ? M.cv[mid + o + a * M.w] : M.cu[a + (mid + o) * M.w]; if (v && names[v - 1].startsWith(`${axis}=`)) return true; } return false; };
      let from = 1;
      for (let a = 1; a <= len * K; a++) {
        const last = a === len * K || step(a) || !rows[a - 1] || !rows[a] || rows[a].length !== rows[a - 1].length;
        if (!last) continue;
        const band = rows.slice(from - 1, a);
        // 段や面取りのない、まっすぐな部分（円柱や角柱）は、そのままでよい
        if (band.length >= 2 && band.every(Boolean)) {
          const slanted = band[0].some((_, i) => { let lo = Infinity, hi = -Infinity; for (const b of band) { lo = Math.min(lo, b[i]); hi = Math.max(hi, b[i]); } return hi - lo >= 1; });
          if (slanted) {
            // とがった先（円すいの先など）は、点のあらさで読めないことがあるので、少しだけ先までのばす
            for (let k = 0; k < 4 && from > 1 && !rows[from - 2] && !step(from - 1); k++) from--;
            for (let k = 0; k < 4 && a < len * K && !rows[a] && !step(a); k++) a++;
          }
          if (slanted) out.push({ view, axis, u: c.u, v: c.v, r: c.r, c1: c.u, c2: c.v, a0: from, a1: a, from: (from - 1) / K, to: a / K, id: out.length });
        }
        from = a + 1;
      }
    }
  }
  // 同じ所が2通りに読めるとき（球など）は、はじめのものだけ
  const keep = [];
  for (const z of out) if (!keep.some((k) => k.axis !== z.axis)) keep.push({ ...z, id: keep.length });
  return keep;
}
