// きれいな面の立体をつくる（kernel.js の足し算・引き算をつかう）。
//   shapeMeshes : 造形物（shape.js の結果）
//   boardMeshes : 板材の作品で、板を曲線やななめに切った形
// どちらも buildMeshes（mesh.js）と同じ形 { parts, shell, size } を返す。単位は mm。

import { kernel } from './kernel.js';

// 押し出し（下の方眼を高さ方向へのばす）の結果を、立体の座標に置きかえる行列（たての列ごと）
const PLACE = {
  front: (lo) => [1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, lo, 0, 1], // (u,v,w) → (u, w+lo, v)
  top: (lo) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, lo, 1], // → (u, v, w+lo)
  side: (lo) => [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, lo, 0, 0, 1], // → (w+lo, u, v)
};
const UV = { front: [0, 2], top: [0, 1], side: [1, 2] };
const DEPTH = { front: 1, top: 2, side: 0 };

/** つくった部品を、あとでまとめて片づける */
function pool() {
  const list = [];
  const keep = (o) => { list.push(o); return o; };
  keep.done = () => { for (const o of list) { try { o.delete(); } catch { /* もう片づいている */ } } };
  return keep;
}

function polygon(M, keep, loops, rule = 'NonZero') {
  return keep(new M.CrossSection(loops, rule));
}

function extrude(keep, cs, view, lo, hi) {
  return keep(keep(cs.extrude(hi - lo)).transform(PLACE[view](lo)));
}

/** 面ごとの形: 外まわりから、その中にうかんでいる別の面を引く */
function faceSection(M, keep, faces, map) {
  const cs = faces.map((f) => polygon(M, keep, [f.loop.map(map)]));
  const inside = (f, p) => {
    let c = false;
    for (let i = 0, j = f.loop.length - 1; i < f.loop.length; j = i++) {
      const a = f.loop[i], b = f.loop[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  return faces.map((f, n) => {
    let out = cs[n];
    faces.forEach((g, m) => {
      if (m <= n || g.area >= f.area) return; // 面積の大きい順にならんでいる
      const q = g.loop, mid = [(q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2];
      // 小さい面のふちの、少し内がわの点が、大きい面の中にあるか
      const dx = q[1][0] - q[0][0], dy = q[1][1] - q[0][1], l = Math.hypot(dx, dy) || 1;
      if (inside(f, [mid[0] - (dy / l) * 1e-3, mid[1] + (dx / l) * 1e-3])) out = keep(out.subtract(cs[m]));
    });
    return out;
  });
}

const union = (M, keep, list) => (list.length === 1 ? list[0] : keep(M.Manifold.union(list)));

/**
 * 造形物の面をつくる。
 * shape: solveShape() の結果, scale: [x, y, z] それぞれの向きの 1マス = 何 mm
 */
export function shapeMeshes(shape, scale) {
  const M = kernel();
  if (!M) throw new Error('kernel is not ready');
  const keep = pool();
  try {
    const { faces, cells, zones, size } = shape;
    const full = size.map((v, i) => v * scale[i]);
    const sec = {};
    for (const v of ['front', 'top', 'side']) { const [a, b] = UV[v]; sec[v] = faceSection(M, keep, faces[v], ([p, q]) => [p * scale[a], q * scale[b]]); }
    const KEY = { front: 'f', top: 't', side: 's' };
    const pick = (list, view) => { // 使っている面を1つにまとめる
      const ids = [...new Set(list.map((c) => c[KEY[view]]))];
      return ids.length === 1 ? sec[view][ids[0] - 1] : keep(M.CrossSection.union(ids.map((i) => sec[view][i - 1])));
    };
    const pillar = (cs, view) => extrude(keep, cs, view, 0, full[DEPTH[view]]);

    // まっすぐのばした面どうしの重なり（軸のまわりに回転させない部分）
    const straight = (list, all) => {
      if (!list.length) return null;
      const on = list.filter((c) => c.on);
      if (!on.length) return null;
      let body = keep(keep(pillar(pick(on, 'front'), 'front').intersect(pillar(pick(on, 'top'), 'top'))).intersect(pillar(pick(on, 'side'), 'side')));
      // 使っている面の組み合わせのうち、「ない」かたまりをくりぬく
      const F = new Set(on.map((c) => c.f)), T = new Set(on.map((c) => c.t)), S = new Set(on.map((c) => c.s));
      const off = all.filter((c) => !c.on && F.has(c.f) && T.has(c.t) && S.has(c.s));
      // 同じ (f,t) ですべての s が「ない」なら、まとめて1本の柱でくりぬく
      const cut = [];
      for (const [k1, k2, k3, v1, v2] of [['f', 't', 's', 'front', 'top'], ['f', 's', 't', 'front', 'side'], ['t', 's', 'f', 'top', 'side']]) {
        const by = new Map();
        for (const c of off) { if (c.done) continue; const k = `${c[k1]},${c[k2]}`; if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
        for (const g of by.values()) {
          if (all.some((c) => c.on && c[k1] === g[0][k1] && c[k2] === g[0][k2])) continue;
          cut.push(keep(pillar(sec[v1][g[0][k1] - 1], v1).intersect(pillar(sec[v2][g[0][k2] - 1], v2))));
          for (const c of off) if (c[k1] === g[0][k1] && c[k2] === g[0][k2]) c.done = true;
        }
      }
      for (const c of off) if (!c.done) cut.push(keep(keep(pillar(sec.front[c.f - 1], 'front').intersect(pillar(sec.top[c.t - 1], 'top'))).intersect(pillar(sec.side[c.s - 1], 'side'))));
      for (const c of off) delete c.done;
      if (cut.length) body = keep(body.subtract(union(M, keep, cut)));
      return body;
    };
    const solids = [];
    let base = straight(cells.filter((c) => c.on && !c.zone), cells.filter((c) => !c.zone));
    const LONG = full[0] + full[1] + full[2];
    const slab = (z, lo, hi) => {
      const a = 'xyz'.indexOf(z.axis), lo3 = [-LONG, -LONG, -LONG], hi3 = [LONG, LONG, LONG];
      lo3[a] = lo * scale[a]; hi3[a] = hi * scale[a];
      const r = z.r * 1.4;
      const [b, c] = [0, 1, 2].filter((i) => i !== a);
      const mid = [0, 0, 0]; mid[b] = z.c1; mid[c] = z.c2;
      for (const i of [b, c]) { lo3[i] = (mid[i] - r) * scale[i]; hi3[i] = (mid[i] + r) * scale[i]; }
      return keep(keep(M.Manifold.cube([hi3[0] - lo3[0], hi3[1] - lo3[1], hi3[2] - lo3[2]])).translate(lo3));
    };
    const snap = (v) => (Math.abs(v - Math.round(v)) < 0.35 ? Math.round(v) : v);
    zones.forEach((z, n) => {
      const mine = cells.filter((c) => c.zone === n + 1);
      const box = slab(z, snap(z.from), snap(z.to));
      if (base) base = keep(base.subtract(box));
      if (!mine.some((c) => c.on)) return;
      const view = { z: 'front', y: 'top', x: 'top' }[z.axis], key = KEY[view];
      const disc = z.view, dk = KEY[disc];
      const a = 'xyz'.indexOf(z.axis);
      const [b, c] = [0, 1, 2].filter((i) => i !== a);
      const ids = [...new Set(mine.map((q) => q[key]))];
      for (const id of ids) {
        const g = mine.filter((q) => q[key] === id);
        if (!g.some((q) => q.on)) continue;
        // 断面（軸からのきょり, 軸にそった位置）を回転させる。1マスの大きさは 1 として、あとで合わせる
        const loops = faceSection(M, keep, faces[view], (p) => (z.axis === 'x' ? [p[1] - z.c1, p[0]] : [p[0] - z.c1, p[1]]));
        let cs = loops[id - 1];
        let rot = keep(cs.revolve(64)); // 軸が w 方向
        // (u, v, w) → 立体の座標
        const m = new Array(16).fill(0);
        m[0 * 4 + b] = scale[b]; m[1 * 4 + c] = scale[c]; m[2 * 4 + a] = scale[a];
        m[12 + b] = z.c1 * scale[b]; m[12 + c] = z.c2 * scale[c]; m[15] = 1;
        rot = keep(rot.transform(m));
        rot = keep(rot.intersect(box));
        const tOn = [...new Set(g.filter((q) => q.on).map((q) => q[dk]))], tAll = [...new Set(g.map((q) => q[dk]))];
        if (tOn.length !== tAll.length) rot = keep(rot.intersect(pillar(keep(M.CrossSection.union(tOn.map((i) => sec[disc][i - 1]))), disc)));
        solids.push(rot);
      }
    });
    if (base) solids.push(base);
    if (!solids.length) return null;
    const body = tidy(keep, union(M, keep, solids), Math.max(...full));
    const mesh = toBuffers(body);
    return { parts: [{ id: 1, ...mesh }], shell: mesh, size: full, volume: body.volume(), pieces: countPieces(body) };
  } finally { keep.done(); }
}

function tidy(keep, body, big) { return keep(body.simplify(Math.max(1e-4, big * 2e-5))); }
function countPieces(body) { const l = body.decompose(); let n = 0; for (const p of l) { if (p.volume() > 1e-3 * body.volume()) n++; p.delete(); } return n; }

/**
 * 板材の作品: 部品（マスの集まり）を、曲線で切ったり（cut）足したり（add）穴をあけたり（hole）する。
 * grid: model.grid, coords: ruler.coords, trims: boardcurve.js の結果
 */
export function boardMeshes(grid, coords, trims) {
  const M = kernel();
  if (!M) throw new Error('kernel is not ready');
  const keep = pool();
  try {
    const { labels, nx, ny, nz, bx, by, bz } = grid;
    const pos = [Array.from(bx, (u) => coords.x[u]), Array.from(by, (u) => coords.y[u]), Array.from(bz, (u) => coords.z[u])];
    const size = [pos[0][nx], pos[1][ny], pos[2][nz]];
    const ids = [...new Set(labels)].filter(Boolean).sort((a, b) => a - b);
    const names = ['x', 'y', 'z'];
    const at = (axis, u) => { // マスの位置（はんぱな値もある）→ mm
      const c = coords[names[axis]], n = c.length - 1;
      if (u <= 0) return u * (c[1] - c[0]); if (u >= n) return c[n] + (u - n) * (c[n] - c[n - 1]);
      const i = Math.floor(u); return i === u ? c[i] : c[i] + (c[i + 1] - c[i]) * (u - i);
    };
    // 曲線は、両はし（を囲む四角）の位置に合わせて、のびちぢみさせる
    const tools = trims.map((t) => {
      const [a, b] = UV[t.view];
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const [u, v] of t.poly) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const X0 = at(a, u0), X1 = at(a, u1), Y0 = at(b, v0), Y1 = at(b, v1);
      const loop = t.poly.map(([u, v]) => [X0 + ((X1 - X0) * (u - u0)) / (u1 - u0 || 1), Y0 + ((Y1 - Y0) * (v - v0)) / (v1 - v0 || 1)]);
      let area = 0;
      for (let i = 0; i < loop.length; i++) { const p = loop[i], q = loop[(i + 1) % loop.length]; area += p[0] * q[1] - q[0] * p[1]; }
      if (area < 0) loop.reverse();
      return { ...t, cs: polygon(M, keep, [loop], 'EvenOdd') };
    });
    const parts = [], bodies = [], changed = new Set();
    for (const id of ids) {
      const boxes = [];
      for (let k = 0; k < nz; k++)
        for (let j = 0; j < ny; j++)
          for (let i = 0; i < nx; i++) {
            if (labels[i + nx * (j + ny * k)] !== id) continue;
            let e = i;
            while (e + 1 < nx && labels[e + 1 + nx * (j + ny * k)] === id) e++;
            boxes.push(keep(keep(M.Manifold.cube([pos[0][e + 1] - pos[0][i], pos[1][j + 1] - pos[1][j], pos[2][k + 1] - pos[2][k]])).translate([pos[0][i], pos[1][j], pos[2][k]])));
            i = e;
          }
      let body = union(M, keep, boxes);
      const before = body.volume(), bb = body.boundingBox();
      for (const t of tools) {
        const d = DEPTH[t.view];
        if (t.mode === 'add') {
          if (!t.parts || !t.parts.includes(id)) continue;
          body = keep(body.add(extrude(keep, t.cs, t.view, bb.min[d], bb.max[d])));
        } else {
          if (t.parts && !t.parts.includes(id)) continue;
          body = keep(body.subtract(extrude(keep, t.cs, t.view, -1, size[d] + 1)));
        }
      }
      if (Math.abs(body.volume() - before) > 1e-6 * before) changed.add(id);
      if (body.isEmpty()) continue;
      body = tidy(keep, body, Math.max(...size));
      bodies.push(body);
      parts.push({ id, ...toBuffers(body) });
    }
    const all = tidy(keep, union(M, keep, bodies), Math.max(...size));
    return { parts, shell: toBuffers(all), size, changed };
  } finally { keep.done(); }
}

const CREASE = Math.cos((26 * Math.PI) / 180); // これより折れていたら「かど」

/** 三角形のならびにする。かどでない所は、向きをなめらかにする */
function toBuffers(body) {
  const mesh = body.getMesh(), np = mesh.numProp;
  const V = mesh.vertProperties, T = mesh.triVerts, n = T.length / 3;
  const positions = new Float32Array(n * 9);
  for (let i = 0; i < T.length; i++) for (let a = 0; a < 3; a++) positions[i * 3 + a] = V[T[i] * np + a];
  return finish(positions);
}

/** 位置から、面の向き・面のまとまり（色をぬる単位）・かどの線をつくる */
export function finish(positions) {
  const n = positions.length / 9;
  const ids = new Map(), vid = new Int32Array(n * 3);
  for (let i = 0; i < n * 3; i++) {
    const k = `${Math.round(positions[i * 3] * 2000)},${Math.round(positions[i * 3 + 1] * 2000)},${Math.round(positions[i * 3 + 2] * 2000)}`;
    let v = ids.get(k); if (v === undefined) { v = ids.size; ids.set(k, v); } vid[i] = v;
  }
  const fn = new Float32Array(n * 3), area = new Float32Array(n);
  for (let t = 0; t < n; t++) {
    const o = t * 9, ax = positions[o + 3] - positions[o], ay = positions[o + 4] - positions[o + 1], az = positions[o + 5] - positions[o + 2];
    const bx = positions[o + 6] - positions[o], by = positions[o + 7] - positions[o + 1], bz = positions[o + 8] - positions[o + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z);
    area[t] = l / 2; if (l > 1e-12) { fn[t * 3] = x / l; fn[t * 3 + 1] = y / l; fn[t * 3 + 2] = z / l; }
  }
  const edges = new Map(), total = ids.size;
  for (let t = 0; t < n; t++) for (let e = 0; e < 3; e++) { const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)]; if (a === b) continue; const k = a < b ? a * total + b : b * total + a; const l = edges.get(k); if (l) l.push(t * 3 + e); else edges.set(k, [t * 3 + e]); }
  const parent = new Int32Array(n);
  for (let t = 0; t < n; t++) parent[t] = t;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const lines = [], creases = new Set();
  for (const [k, l] of edges) {
    let smooth = false;
    if (l.length === 2) {
      const p = Math.floor(l[0] / 3), q = Math.floor(l[1] / 3);
      const thin = area[p] < 1e-7 || area[q] < 1e-7;
      smooth = thin || fn[p * 3] * fn[q * 3] + fn[p * 3 + 1] * fn[q * 3 + 1] + fn[p * 3 + 2] * fn[q * 3 + 2] > CREASE;
      if (smooth) parent[find(p)] = find(q);
    }
    if (!smooth) { creases.add(k); const i = l[0], j = Math.floor(i / 3) * 3 + ((i % 3) + 1) % 3; for (const v of [i, j]) lines.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]); }
  }
  // 頂点の向き: 同じまとまりの、となりの面だけで平均する
  const sum = new Map(), key = (t, v) => find(t) * total + v;
  for (let t = 0; t < n; t++) for (let e = 0; e < 3; e++) {
    const k = key(t, vid[t * 3 + e]);
    let s = sum.get(k); if (!s) { s = [0, 0, 0]; sum.set(k, s); }
    // 頂点のかどの大きさで重みをつける
    const o = t * 9, p = o + e * 3, q = o + ((e + 1) % 3) * 3, r = o + ((e + 2) % 3) * 3;
    const u = [0, 1, 2].map((a) => positions[q + a] - positions[p + a]), w = [0, 1, 2].map((a) => positions[r + a] - positions[p + a]);
    const an = Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w) || 1))));
    for (let a = 0; a < 3; a++) s[a] += fn[t * 3 + a] * an;
  }
  const normals = new Float32Array(n * 9), groupOf = new Uint32Array(n), groupId = new Map();
  for (let t = 0; t < n; t++) {
    const g = find(t); if (!groupId.has(g)) groupId.set(g, groupId.size); groupOf[t] = groupId.get(g);
    for (let e = 0; e < 3; e++) {
      const s = sum.get(key(t, vid[t * 3 + e])), l = Math.hypot(...s) || 1;
      let nx = s[0] / l, ny = s[1] / l, nz = s[2] / l;
      if (nx * fn[t * 3] + ny * fn[t * 3 + 1] + nz * fn[t * 3 + 2] < 0.5 && area[t] > 1e-7) { nx = fn[t * 3]; ny = fn[t * 3 + 1]; nz = fn[t * 3 + 2]; }
      normals.set([nx, ny, nz], t * 9 + e * 3);
    }
  }
  // 面のまとまりごとの、中心・向き・広さ（ぬった色を、図面を直したあとも同じ面にのこすため）
  const groups = Array.from({ length: groupId.size }, () => ({ c: [0, 0, 0], n: [0, 0, 0], area: 0 }));
  for (let t = 0; t < n; t++) {
    const g = groups[groupOf[t]], o = t * 9; g.area += area[t];
    for (let a = 0; a < 3; a++) { g.c[a] += (area[t] * (positions[o + a] + positions[o + 3 + a] + positions[o + 6 + a])) / 3; g.n[a] += area[t] * fn[t * 3 + a]; }
  }
  for (const g of groups) { for (let a = 0; a < 3; a++) { g.c[a] /= g.area || 1; g.n[a] /= g.area || 1; } }
  return { positions, normals, lines: Float32Array.from(lines), groupOf, groups };
}
