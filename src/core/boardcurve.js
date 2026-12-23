// 板材の作品にかかれた曲線・ななめ線のあつかい。
//
// 板の組み合わせをさがす計算（analyze.js）は、たて・よこの線だけでできている。そこで、
//   1. 曲線やななめ線を、かどのある線に置きかえた図面をつくる（かどを丸くする前の板にもどす）
//   2. その図面で、板の組み合わせを決める
//   3. 決まった板を、もとの曲線どおりに切る（solid.js の boardMeshes）
// 板の中にういている曲線（円など）は、その板にあけた穴とみなす。

import { SOLID, DASH, VIEW_NAMES } from './model.js';
import { cloneDrawing } from './drawing.js';
import { flatten, arcCorner, distToPath, curveEnds } from './curves.js';
import { traceFaces, viewSegments } from './shape.js';
import { bounds } from './extract.js';

const near = (a, b) => Math.abs(a - b) < 1e-6;

/** たて・よこのどちらにも、行ったり来たりしない部分に分ける */
function monotone(e) {
  if (e.k === 'arc') return [{ pts: flatten(e), corner: arcCorner(e) }];
  const pts = flatten(e);
  if (e.k === 'circle') {
    const q = (pts.length - 1) / 4, out = [];
    for (let i = 0; i < 4; i++) { const p = pts.slice(i * q, (i + 1) * q + 1), a = p[0], b = p[q]; out.push({ pts: p, corner: i % 2 ? [b[0], a[1]] : [a[0], b[1]] }); }
    return out;
  }
  const cut = [0];
  const sign = (v) => (v > 1e-3 ? 1 : v < -1e-3 ? -1 : 0);
  let su = 0, sv = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const du = sign(pts[i + 1][0] - pts[i][0]), dv = sign(pts[i + 1][1] - pts[i][1]);
    if ((su && du && du !== su) || (sv && dv && dv !== sv)) { cut.push(i); su = du; sv = dv; } else { su = du || su; sv = dv || sv; }
  }
  cut.push(pts.length - 1);
  const out = [];
  for (let i = 0; i + 1 < cut.length; i++) {
    const p = pts.slice(cut[i], cut[i + 1] + 1);
    if (p.length > 1) out.push({ pts: p, corner: null });
  }
  return out;
}

/**
 * もどり値: { drawing: 曲線のない図面, trims: [{ view, mode:'cut'|'add'|'hole', poly }], issues, coords: { view: { u:Set, v:Set } } }
 *   poly は用紙のわくの中の位置（マス）
 */
export function squareCurves(drawing) {
  const out = cloneDrawing(drawing);
  const trims = [], issues = [];
  const coords = Object.fromEntries(VIEW_NAMES.map((n) => [n, { u: new Set(), v: new Set() }]));
  for (const name of VIEW_NAMES) {
    const view = out[name], src = drawing[name];
    const list = view.curves; view.curves = [];
    if (!list.length) continue;
    const segs = viewSegments(src, name, { ids: new Map(), names: [], smooth: new Set() });
    const faces = traceFaces(segs);
    const insideAny = (u, v) => faces.some((f) => pointIn(f.loop, u, v));

    // ほかの線とつながっていない、板の中の閉じた形 → 穴
    const outer = bounds(src), holes = new Set(), found = [];
    const inside = (g) => {
      const us = g.flatMap((q) => [q.a[0], q.b[0]]), vs = g.flatMap((q) => [q.a[1], q.b[1]]);
      return Math.min(...us) > outer.u0 + 0.01 && Math.max(...us) < outer.u1 - 0.01 && Math.min(...vs) > outer.v0 + 0.01 && Math.max(...vs) < outer.v1 - 0.01;
    };
    // 1本で閉じている線（円など）は、ほかの線と重なっていても、それだけで1つの穴
    let rest = segs;
    list.forEach((e, n) => {
      if (curveEnds(e).length) return;
      const g = segs.filter((q) => q.src[0] === 'C' && q.src[1] === n), loops = traceFaces(g);
      if (!inside(g) || loops.length !== 1) return;
      found.push({ g, loop: loops[0] });
      rest = rest.filter((q) => !g.includes(q));
    });
    // 何本かの線でかこんだ穴。実線の穴とかくれ線の穴が重なっているときは、線の種類で分けてみる
    for (const g of connect(rest)) {
      if (!g.some((q) => q.src[0] === 'C') || !inside(g)) continue;
      const one = traceFaces(g);
      const parts = one.length === 1 ? [g] : [SOLID, DASH].flatMap((t) => connect(g.filter((q) => q.t === t)));
      const loops = parts.map(traceFaces);
      if (loops.some((l) => l.length !== 1)) { issues.push({ code: 'CURVE_INNER', view: name, marks: [{ view: name, segs: g.filter((q) => q.src[0] === 'C').map((q) => ['C', q.src[1], 0]) }] }); for (const q of g) if (q.src[0] === 'C') holes.add(q.src[1]); continue; }
      parts.forEach((q, k) => found.push({ g: q, loop: loops[k][0] }));
    }
    const mine = [];
    for (const { g, loop } of found) {
      const near1 = g.some((q) => q.t === SOLID), back = g.some((q) => q.t === DASH), at = [...new Set(g.filter((q) => q.src[0] === 'C').map((q) => q.src[1]))];
      const key = loop.loop.map((q) => q.map((x) => x.toFixed(2)).join()).sort().join(' ');
      const twin = mine.find((t) => t.key === key); // 同じ形が、実線とかくれ線で重ねてかいてある
      if (twin) { twin.near = twin.near || near1; twin.back = twin.back || back; twin.src.push(...at); } else mine.push({ view: name, mode: 'hole', near: near1, back, src: at, poly: loop.loop, area: loop.area, key });
      for (const [k, i2] of [['u', 0], ['v', 1]]) { const x = loop.loop.map((q) => q[i2]); coords[name][k].add(Math.round(Math.min(...x))); coords[name][k].add(Math.round(Math.max(...x))); }
      for (const q of g) {
        if (q.src[0] === 'C') { holes.add(q.src[1]); continue; }
        eachUnit(q, (k, a, b) => { if (k === 'V') view.V[a + b * (view.nu + 1)] = 0; else view.H[a + b * view.nu] = 0; });
      }
    }
    for (const t of mine) {
      // 実線の穴の中に、すっぽり入った実線の穴: 手前の穴ごしに見えている、奥の板の穴
      if (t.near && !t.back && mine.some((q) => q !== t && q.near && !q.back && q.area > t.area && t.poly.every(([u, v]) => pointIn(q.poly, u, v)))) { t.near = false; t.back = true; }
      t.pick = t.src.map((n) => list[n].h).find((h) => h); // 画面でえらんだ板
    }
    for (const { key, area, ...t } of mine) trims.push(t);

    list.forEach((e, n) => {
      if (holes.has(n)) return;
      for (const m of monotone(e)) {
        const A = m.pts[0].map(Math.round), B = m.pts[m.pts.length - 1].map(Math.round);
        if (A[0] === B[0] || A[1] === B[1]) {
          // ほとんどまっすぐ: そのまま直線に
          if (A[0] !== B[0] || A[1] !== B[1]) rule(view, A, B, e.t);
          continue;
        }
        const cands = [[B[0], A[1]], [A[0], B[1]]].map((K) => {
          // かどの向きに、線が A・B の先から続いてきているか
          let support = 0;
          for (const [P, Q] of [[A, K], [B, K]]) {
            const du = Math.sign(P[0] - Q[0]), dv = Math.sign(P[1] - Q[1]);
            const on = du ? segOn(src, 'H', du > 0 ? P[0] : P[0] - 1, P[1]) : segOn(src, 'V', P[0], dv > 0 ? P[1] : P[1] - 1);
            if (on) support++;
          }
          const mid = m.pts[m.pts.length >> 1], c = [mid[0] + (K[0] - mid[0]) * 0.06, mid[1] + (K[1] - mid[1]) * 0.06];
          return { K, support, outside: !insideAny(c[0], c[1]) };
        });
        // 線の両がわが図の中にある所が目立つなら、図の外がわの線ではない（かどの線が二重など）
        let inner = 0, small = false;
        const N = 24;
        for (let i = 0; i < N; i++) {
          const f = ((i + 0.5) / N) * (m.pts.length - 1), a = Math.floor(f), P = m.pts[a], Q = m.pts[a + 1], w = f - a;
          const x = P[0] + (Q[0] - P[0]) * w, y = P[1] + (Q[1] - P[1]) * w, l = Math.hypot(Q[0] - P[0], Q[1] - P[1]) || 1, nx = (-(Q[1] - P[1]) / l) * 0.04, ny = ((Q[0] - P[0]) / l) * 0.04;
          const at = (sx, sy) => { let best = null; for (const g of faces) if (pointIn(g.loop, sx, sy) && (!best || g.area < best.area)) best = g; return best; };
          const s1 = at(x + nx, y + ny), s2 = at(x - nx, y - ny);
          if (s1 && s2) { inner++; if (Math.min(s1.area, s2.area) <= Math.abs((A[0] - B[0]) * (A[1] - B[1])) + 0.01) small = true; }
        }
        // 図の外がわのかどにかかる線か（板と板のあいだの、内がわのかどではないか）
        const M0 = m.pts[m.pts.length >> 1], rim = cands.some(({ K }) => !insideAny(K[0] + (K[0] - M0[0]) * 0.05, K[1] + (K[1] - M0[1]) * 0.05));
        if (inner > N * 0.15 && small && rim) {
          issues.push({ code: 'CURVE_DOUBLE', view: name, marks: [{ view: name, segs: [['C', n, 0]] }] });
          break;
        }
        if (inner > N * 0.15 || !cands.some((c) => c.outside)) {
          issues.push({ code: 'CURVE_INNER', view: name, marks: [{ view: name, segs: [['C', n, 0]] }] });
          break;
        }
        cands.sort((a, b) => b.support - a.support || (m.corner ? (near(b.K[0], m.corner[0]) && near(b.K[1], m.corner[1])) - (near(a.K[0], m.corner[0]) && near(a.K[1], m.corner[1])) : 0) || b.outside - a.outside);
        let { K, outside } = cands[0];
        if (cands[0].support === cands[1].support && !outside) { K = cands[1].K; outside = true; }
        rule(view, A, K, e.t); rule(view, K, B, e.t);
        const poly = [A, ...m.pts.slice(1, -1), B, K];
        trims.push({ view: name, mode: outside ? 'cut' : 'add', poly, K, A, B });
        for (const p of [A, B]) { coords[name].u.add(p[0]); coords[name].v.add(p[1]); }
      }
    });
  }
  return { drawing: out, trims, issues, coords };
}

function rule(view, P, Q, t) {
  const put = (arr, i) => { if (arr[i] !== SOLID) arr[i] = t; };
  if (P[0] === Q[0]) for (let q = Math.min(P[1], Q[1]); q < Math.max(P[1], Q[1]); q++) put(view.V, P[0] + q * (view.nu + 1));
  else for (let p = Math.min(P[0], Q[0]); p < Math.max(P[0], Q[0]); p++) put(view.H, p + P[1] * view.nu);
}
const segOn = (v, k, a, b) => (k === 'V' ? a >= 0 && a <= v.nu && b >= 0 && b < v.nv && v.V[a + b * (v.nu + 1)] : a >= 0 && a < v.nu && b >= 0 && b <= v.nv && v.H[a + b * v.nu]);
function eachUnit(s, fn) {
  if (s.src[0] === 'V') for (let q = s.a[1]; q < s.b[1]; q++) fn('V', s.a[0], q); else for (let p = s.a[0]; p < s.b[0]; p++) fn('H', p, s.a[1]);
}
function pointIn(loop, u, v) {
  let c = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) { const a = loop[i], b = loop[j]; if ((a[1] > v) !== (b[1] > v) && u < ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}
/** ふれあっている線分ごとにまとめる */
function connect(segs) {
  const n = segs.length, p = segs.map((_, i) => i);
  const find = (a) => { while (p[a] !== a) a = p[a]; return a; };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = segs[i], b = segs[j];
    if (distToPath([a.a, a.b], ...b.a) < 0.02 || distToPath([a.a, a.b], ...b.b) < 0.02 || distToPath([b.a, b.b], ...a.a) < 0.02 || distToPath([b.a, b.b], ...a.b) < 0.02) p[find(i)] = find(j);
  }
  const g = new Map();
  segs.forEach((s, i) => { const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(s); });
  return [...g.values()];
}

/**
 * 曲線の両はしの位置に、ほかの図でかかれている線（ななめに切ったかどの線や、穴のかくれ線）を消した図面。
 * 板を四角にもどした図面では、その線にあたる辺がないため。
 * only: 'short' なら、板の厚さ T マスちょうどの長さの線だけ。
 * もどり値: { drawing, removed: [[view, kind, a, b, type]] }
 */
export function dropEchoes(drawing, coords, T, only) {
  const d = cloneDrawing(drawing), removed = [];
  const bb = Object.fromEntries(VIEW_NAMES.map((n) => [n, bounds(d[n])]));
  if (VIEW_NAMES.some((n) => !bb[n])) return { drawing: d, removed };
  const line = (name, kind, c) => {
    const v = d[name], long = kind === 'V' ? v.nv : v.nu;
    const get = (i) => segOn(v, kind, kind === 'V' ? c : i, kind === 'V' ? i : c);
    // 図の外がわの線は消さない
    if (kind === 'V' ? c <= bb[name].u0 || c >= bb[name].u1 : c <= bb[name].v0 || c >= bb[name].v1) return;
    const cross = (i) => (kind === 'V' ? segOn(v, 'H', c - 1, i) || segOn(v, 'H', c, i) : segOn(v, 'V', i, c - 1) || segOn(v, 'V', i, c));
    for (let i = 0; i < long; i++) {
      if (!get(i)) continue;
      let e = i + 1;
      while (e < long && get(e) === get(i) && !cross(e)) e++;
      if (only !== 'short' || e - i === T) for (let k = i; k < e; k++) {
        const o = kind === 'V' ? c + k * (v.nu + 1) : k + c * v.nu;
        removed.push([name, kind, kind === 'V' ? c : k, kind === 'V' ? k : c, v[kind][o]]);
        v[kind][o] = 0;
      }
      i = e - 1;
    }
  };
  const go = (from, key, to, kind, off) => { for (const c of coords[from][key]) line(to, kind, c - off[0] + off[1]); };
  go('front', 'u', 'top', 'V', [bb.front.u0, bb.top.u0]); go('top', 'u', 'front', 'V', [bb.top.u0, bb.front.u0]);
  go('front', 'v', 'side', 'H', [bb.front.v0, bb.side.v0]); go('side', 'v', 'front', 'H', [bb.side.v0, bb.front.v0]);
  go('top', 'v', 'side', 'V', [bb.top.v0, bb.side.u0]); go('side', 'u', 'top', 'H', [bb.side.u0, bb.top.v0]);
  return { drawing: d, removed };
}

const AXIS = { front: 1, top: 2, side: 0 };
/**
 * 穴や足し合わせを、どの板にするかを決める。poly は立体の座標にそろえた位置。
 * removed: 消したかくれ線（穴の位置をしめすもの）。奥の板にも穴があるかを、これで見分ける。
 */
export function assignTrims(trims, model, removed, origin) {
  const { unit, W, D, H, parts } = model;
  const ID = { front: (u, v, d) => u + W * (d + D * v), top: (u, v, d) => u + W * (v + D * d), side: (u, v, d) => d + W * (u + D * v) };
  const len = { front: D, top: H, side: W };
  const UV = { front: ['x', 'z'], top: ['x', 'y'], side: ['y', 'z'] };
  const nm = ['x', 'y', 'z'];
  return trims.map((t) => {
    const poly = t.poly.map(([u, v]) => [u - origin[t.view].u, v - origin[t.view].v]);
    const base = { view: t.view, mode: t.mode, poly };
    if (t.mode === 'cut') return base;
    const ax = AXIS[t.view];
    const c = poly.reduce((a, p) => [a[0] + p[0] / poly.length, a[1] + p[1] / poly.length], [0, 0]);
    const cu = Math.floor(c[0]), cv = Math.floor(c[1]);
    if (t.mode === 'hole') {
      let through = [];
      for (let k = 0; k < len[t.view]; k++) {
        const d = t.view === 'front' ? k : len[t.view] - 1 - k; // 手前から
        const id = unit[ID[t.view](cu, cv, d)];
        if (id && !through.includes(id)) through.push(id);
      }
      // 広い面が見えている板だけ（たまたま重なった、横向きの板などはのぞく）
      const flat = through.filter((id) => { const { box: q } = parts.find((x) => x.id === id), s = nm.map((a) => q[`${a}1`] - q[`${a}0`]); return s.every((v, a) => a === ax || v > s[ax]); });
      if (flat.length) through = flat;
      const picked = through.filter((_, i) => (t.pick || 0) & (1 << i));
      if (picked.length) return { ...base, parts: picked, through, src: t.src, dash: t.back && !t.near };
      const want = [...(t.near ? through.slice(0, 1) : []), ...(t.back ? through.slice(1, 2) : [])];
      if (!want.length) want.push(...through.slice(0, 1));
      // ほかの図のかくれ線が、奥の板の厚さの所にもあれば、その板にも穴がある
      for (const id of through) {
        if (want.includes(id)) continue;
        const p = parts.find((q) => q.id === id), lo = p.box[`${nm[ax]}0`], hi = p.box[`${nm[ax]}1`];
        const hit = removed.filter(([view, kind, a, b, ty]) => {
          if (ty !== DASH || view === t.view) return false;
          const k = UV[view].indexOf(nm[ax]); // その図で、奥行きがよこ(0)かたて(1)か
          if ((k === 0) !== (kind === 'H')) return false;
          // この穴の、はしの位置にある線だけ
          const cross = k === 0 ? b - origin[view].v : a - origin[view].u, w = poly.map((q) => q[UV[t.view].indexOf(UV[view][1 - k])]);
          if (cross !== Math.round(Math.min(...w)) && cross !== Math.round(Math.max(...w))) return false;
          const pos = k === 0 ? a - origin[view].u : b - origin[view].v;
          return pos >= lo && pos < hi;
        }).length;
        if (hit >= hi - lo) want.push(id);
      }
      return { ...base, parts: want, through, src: t.src, dash: t.back && !t.near };
    }
    // add: かどの2つの辺の両方にふれている板
    const K = [t.K[0] - origin[t.view].u, t.K[1] - origin[t.view].v];
    const du = Math.sign(c[0] - K[0]), dv = Math.sign(c[1] - K[1]);
    const a1 = [du > 0 ? K[0] : K[0] - 1, dv > 0 ? K[1] - 1 : K[1]], a2 = [du > 0 ? K[0] - 1 : K[0], dv > 0 ? K[1] : K[1] - 1];
    const ids = new Set();
    for (let d = 0; d < len[t.view]; d++) { const p = unit[ID[t.view](...a1, d)], q = unit[ID[t.view](...a2, d)]; if (p && p === q) ids.add(p); }
    return { ...base, parts: [...ids] };
  });
}

/** 穴の、ほかの図での見えない辺（かくれ線）。まだかいていないものだけを { front, top, side } の線分のリストで返す */
export function holeEchoes(model, drawing) {
  const { origin, parts, trims } = model, out = { front: [], top: [], side: [] };
  const UV = { front: ['x', 'z'], top: ['x', 'y'], side: ['y', 'z'] };
  for (const t of trims) {
    if (t.mode !== 'hole') continue;
    const depth = { front: 'y', top: 'z', side: 'x' }[t.view];
    for (const view of VIEW_NAMES) {
      const k = UV[view].indexOf(depth);
      if (view === t.view || k < 0) continue;
      const other = UV[view][1 - k], vals = t.poly.map((p) => p[UV[t.view].indexOf(other)]), o = origin[view], v = drawing[view];
      for (const c of new Set([Math.min(...vals), Math.max(...vals)].map(Math.round)))
        for (const id of t.parts) {
          const { box } = parts.find((p) => p.id === id);
          for (let q = box[`${depth}0`]; q < box[`${depth}1`]; q++) {
            const s = k === 0 ? ['H', q + o.u, c + o.v] : ['V', c + o.u, q + o.v];
            if (!segOn(v, ...s) && !out[view].some((x) => x.join() === s.join())) out[view].push(s);
          }
        }
    }
  }
  return out;
}
