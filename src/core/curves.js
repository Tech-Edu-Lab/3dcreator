// 方眼の線に乗らない線（ななめ線・円弧・円・自由な曲線）をあつかう道具。
//
// 図（View）の curves に、次の形で入れる。位置は方眼のマス（u: 右が＋, v: 上が＋）。t は SOLID / DASH。
//   { k:'line',   u1,v1,u2,v2, t }        ななめの線（交点から交点へ）
//   { k:'arc',    u1,v1,u2,v2, c, t }     4分の1の円弧（たて・よこがちがえば、だ円の4分の1）
//                                         c=0: 始点からよこ向きに出る（かどは (u2,v1)） / c=1: たて向きに出る（かどは (u1,v2)）
//   { k:'circle', u,v, r, t }             円
//   { k:'free',   p:[[u,v],...], t }      自由な曲線（点のならび。はじめと終わりが同じなら閉じた線）
// 板材の作品の穴には h がつくことがある: どの板に穴をあけるか（手前から n 枚目 = 1 << (n - 1) の和）

import { SOLID, DASH, VIEW_NAMES } from './model.js';

const QUARTER = 16; // 4分の1の円弧を、いくつの辺であらわすか

/** 円弧のかど（両はしの接線がまじわる点） */
export function arcCorner(e) { return e.c ? [e.u1, e.v2] : [e.u2, e.v1]; }

/** 線を、点のならびにする */
export function flatten(e, quarter = QUARTER) {
  if (e.k === 'line') return [[e.u1, e.v1], [e.u2, e.v2]];
  if (e.k === 'free') return e.p.map((p) => p.slice());
  const out = [];
  if (e.k === 'circle') {
    const n = quarter * 4;
    for (let i = 0; i <= n; i++) {
      const q = i % n, a = (q / n) * Math.PI * 2;
      // 上下左右のはしは、ぴったり方眼に合わせる
      const co = q % quarter ? Math.cos(a) : [1, 0, -1, 0][q / quarter], si = q % quarter ? Math.sin(a) : [0, 1, 0, -1][q / quarter];
      out.push([e.u + e.r * co, e.v + e.r * si]);
    }
    return out;
  }
  const [ku, kv] = arcCorner(e), cu = e.u1 + e.u2 - ku, cv = e.v1 + e.v2 - kv;
  for (let i = 0; i <= quarter; i++) {
    if (i === 0) { out.push([e.u1, e.v1]); continue; }
    if (i === quarter) { out.push([e.u2, e.v2]); continue; }
    const a = (i / quarter) * Math.PI / 2, co = Math.cos(a), si = Math.sin(a);
    out.push([cu + co * (e.u1 - cu) + si * (e.u2 - cu), cv + co * (e.v1 - cv) + si * (e.v2 - cv)]);
  }
  return out;
}

export function cloneCurve(e) { return e.k === 'free' ? { ...e, p: e.p.map((q) => q.slice()) } : { ...e }; }

export function moveCurve(e, du, dv) {
  if (e.k === 'circle') return { ...e, u: e.u + du, v: e.v + dv };
  if (e.k === 'free') return { ...e, p: e.p.map(([u, v]) => [u + du, v + dv]) };
  return { ...e, u1: e.u1 + du, v1: e.v1 + dv, u2: e.u2 + du, v2: e.v2 + dv };
}

/** 線の両はし。閉じた線なら空 */
export function curveEnds(e) {
  if (e.k === 'circle') return [];
  if (e.k === 'free') {
    const a = e.p[0], b = e.p[e.p.length - 1];
    return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 ? [] : [a, b];
  }
  return [[e.u1, e.v1], [e.u2, e.v2]];
}

/** 点と、点のならびの線とのきょり */
export function distToPath(pts, u, v) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((u - x1) * dx + (v - y1) * dy) / l2)) : 0;
    const d = Math.hypot(u - x1 - t * dx, v - y1 - t * dy);
    if (d < best) best = d;
  }
  return best;
}

export function curveBox(e) {
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [u, v] of flatten(e)) { if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
  return { u0, u1, v0, v1 };
}

export function hasCurves(d) { return VIEW_NAMES.some((n) => d[n].curves && d[n].curves.length > 0); }

/** 保存されたデータの点検。おかしな値は null */
export function cleanCurve(e) {
  const c = cleanShape(e);
  if (c && Number.isInteger(e.h) && e.h > 0 && e.h < 65536) c.h = e.h;
  return c;
}

function cleanShape(e) {
  const num = (...a) => a.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1000);
  if (!e || (e.t !== SOLID && e.t !== DASH)) return null;
  if (e.k === 'circle') return num(e.u, e.v, e.r) && e.r > 0 ? { k: 'circle', u: e.u, v: e.v, r: e.r, t: e.t } : null;
  if (e.k === 'free') return Array.isArray(e.p) && e.p.length > 1 && e.p.length < 400 && e.p.every((p) => Array.isArray(p) && num(p[0], p[1])) ? { k: 'free', p: e.p.map((p) => [p[0], p[1]]), t: e.t } : null;
  if ((e.k === 'line' || e.k === 'arc') && num(e.u1, e.v1, e.u2, e.v2)) return { k: e.k, u1: e.u1, v1: e.v1, u2: e.u2, v2: e.v2, ...(e.k === 'arc' ? { c: e.c ? 1 : 0 } : {}), t: e.t };
  return null;
}

/**
 * 手でかいた線（点のならび）を、なめらかな曲線にする。
 * 両はしは、近くの方眼の交点に合わせる。はじめと終わりが近ければ、閉じた線にする。
 */
export function smoothStroke(raw, t, { closed = false } = {}) {
  const round = ([u, v]) => [Math.round(u), Math.round(v)];
  const a = round(raw[0]);
  let b = round(raw[raw.length - 1]);
  if (closed) b = a.slice();
  // 同じ間かくの点にならべ直す
  const len = [0];
  for (let i = 1; i < raw.length; i++) len.push(len[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const L = len[len.length - 1];
  if (L < 0.8) return null;
  const n = Math.max(8, Math.min(120, Math.round(L * 3)));
  let pts = [], j = 0;
  for (let i = 0; i <= n; i++) {
    const s = (L * i) / n;
    while (j + 2 < raw.length && len[j + 1] < s) j++;
    const d = len[j + 1] - len[j] || 1, f = Math.max(0, Math.min(1, (s - len[j]) / d));
    pts.push([raw[j][0] + (raw[j + 1][0] - raw[j][0]) * f, raw[j][1] + (raw[j + 1][1] - raw[j][1]) * f]);
  }
  // はしのずれを、全体に少しずつ分ける
  const da = [a[0] - pts[0][0], a[1] - pts[0][1]], db = [b[0] - pts[n][0], b[1] - pts[n][1]];
  pts = pts.map((p, i) => [p[0] + da[0] * (1 - i / n) + db[0] * (i / n), p[1] + da[1] * (1 - i / n) + db[1] * (i / n)]);
  // 手のふるえをならす
  for (let k = 0; k < 14; k++) pts = pts.map((p, i) => {
    if (i === 0 || i === n) return p;
    return [(pts[i - 1][0] + 2 * p[0] + pts[i + 1][0]) / 4, (pts[i - 1][1] + 2 * p[1] + pts[i + 1][1]) / 4];
  });
  return { k: 'free', p: pts.map((p, i) => (i === 0 || i === n ? p : [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000])), t };
}

const segAt = (view, kind, a, b) => (kind === 'V'
  ? (a >= 0 && a <= view.nu && b >= 0 && b < view.nv ? view.V[a + b * (view.nu + 1)] : 0)
  : (a >= 0 && a < view.nu && b >= 0 && b <= view.nv ? view.H[a + b * view.nu] : 0));

/**
 * かどを、円弧やななめ線に置きかえる: 線の両はし A・B と、かど K を結ぶ2本の直線がかいてあって、
 * その線が A・B の先にも続いているなら、かどの2本を消す（かどを丸くした、とみなす）。
 */
export function trimCorner(view, e) {
  if (e.k !== 'arc' && e.k !== 'line') return false;
  const ints = [e.u1, e.v1, e.u2, e.v2].every(Number.isInteger);
  if (!ints) return false;
  const corners = e.k === 'arc' ? [arcCorner(e)] : [[e.u2, e.v1], [e.u1, e.v2]];
  for (const [ku, kv] of corners) if (replaceCorner(view, e, ku, kv)) return true;
  for (const [ku, kv] of corners) {
    const legs = [];
    let ok = true;
    for (const [u, v] of [[e.u1, e.v1], [e.u2, e.v2]]) {
      if (u === ku) {
        for (let q = Math.min(v, kv); q < Math.max(v, kv); q++) legs.push(['V', u, q]);
        if (!segAt(view, 'V', u, v > kv ? v : v - 1)) ok = false; // A の先に続いているか
      } else {
        for (let p = Math.min(u, ku); p < Math.max(u, ku); p++) legs.push(['H', p, v]);
        if (!segAt(view, 'H', u > ku ? u : u - 1, v)) ok = false;
      }
    }
    if (!ok || !legs.every(([k, a, b]) => segAt(view, k, a, b))) continue;
    for (const [k, a, b] of legs) { if (k === 'V') view.V[a + b * (view.nu + 1)] = 0; else view.H[a + b * view.nu] = 0; }
    return true;
  }
  return false;
}

/** 同じかど (ku,kv) に、もう円弧やななめ線があるとき、それを消して新しい線 e に合うように直線をつなぎ直す */
function replaceCorner(view, e, ku, kv) {
  const split = (c) => { // 両はしを、かどのたての辺の上の点と、よこの辺の上の点に分ける
    const A = [c.u1, c.v1], B = [c.u2, c.v2];
    return A[0] === ku && B[1] === kv ? [A[1], B[0]] : B[0] === ku && A[1] === kv ? [B[1], A[0]] : null;
  };
  const n = split(e);
  if (!n) return false;
  const i = view.curves.findIndex((c) => {
    if ((c.k !== 'arc' && c.k !== 'line') || c.t !== e.t) return false;
    if (c.k === 'arc') { const [a, b] = arcCorner(c); if (a !== ku || b !== kv) return false; }
    const o = split(c);
    return o && Math.sign(o[0] - kv) === Math.sign(n[0] - kv) && Math.sign(o[1] - ku) === Math.sign(n[1] - ku);
  });
  if (i < 0) return false;
  const o = split(view.curves[i]), dv = Math.sign(n[0] - kv), du = Math.sign(n[1] - ku);
  // 古い線・新しい線の、遠いほうのはしの先に、線が続いていること
  const fv = kv + dv * Math.max(Math.abs(o[0] - kv), Math.abs(n[0] - kv)), fu = ku + du * Math.max(Math.abs(o[1] - ku), Math.abs(n[1] - ku));
  if (!segAt(view, 'V', ku, dv > 0 ? fv : fv - 1) || !segAt(view, 'H', du > 0 ? fu : fu - 1, kv)) return false;
  view.curves.splice(i, 1);
  // かどから新しい線のはしまでは消し、その先は、もとの線のはしまでつなぐ
  for (let q = Math.min(kv, fv); q < Math.max(kv, fv); q++) view.V[ku + q * (view.nu + 1)] = Math.abs(q + 0.5 - kv) < Math.abs(n[0] - kv) ? 0 : e.t;
  for (let p = Math.min(ku, fu); p < Math.max(ku, fu); p++) view.H[p + kv * view.nu] = Math.abs(p + 0.5 - ku) < Math.abs(n[1] - ku) ? 0 : e.t;
  return true;
}

/** えらんだ点をすべて通る、なめらかな曲線。はじめと終わりが同じ点なら、閉じた線 */
export function splineThrough(pts, t) {
  const n = pts.length, closed = pts[0][0] === pts[n - 1][0] && pts[0][1] === pts[n - 1][1];
  const get = (i) => {
    if (closed) return pts[((i % (n - 1)) + (n - 1)) % (n - 1)];
    if (i < 0) return [2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]];
    if (i >= n) return [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]];
    return pts[i];
  };
  const out = [pts[0].slice()], STEP = Math.max(4, Math.min(12, Math.floor(360 / n)));
  for (let i = 0; i + 1 < n; i++) {
    const P = [get(i - 1), get(i), get(i + 1), get(i + 2)];
    // 点の間かくがちがっても、輪にならないようにする（centripetal Catmull-Rom）
    const k = [0]; for (let j = 0; j < 3; j++) k.push(k[j] + Math.max(1e-3, Math.sqrt(Math.hypot(P[j + 1][0] - P[j][0], P[j + 1][1] - P[j][1]))));
    const mix = (a, b, ka, kb, x) => a.map((v, q) => (v * (kb - x) + b[q] * (x - ka)) / (kb - ka));
    for (let s = 1; s < STEP; s++) {
      const x = k[1] + ((k[2] - k[1]) * s) / STEP;
      const A1 = mix(P[0], P[1], k[0], k[1], x), A2 = mix(P[1], P[2], k[1], k[2], x), A3 = mix(P[2], P[3], k[2], k[3], x);
      out.push(mix(mix(A1, A2, k[0], k[2], x), mix(A2, A3, k[1], k[3], x), k[1], k[2], x).map((v) => Math.round(v * 1000) / 1000));
    }
    out.push(pts[i + 1].slice());
  }
  return { k: 'free', p: out, t };
}
