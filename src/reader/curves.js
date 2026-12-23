// 写真から、方眼の線に乗らない線（ななめ線・円弧・円・自由な曲線）を読み取る。
//
//  1. 方眼の線からはなれた所にあるインクに印をつける
//  2. 交点から交点へのななめ線・4分の1の円弧を、すべての組み合わせでためし、
//     インクの上をはしからはしまで通っているものを、長い順にえらぶ
//  3. のこったインクが長く続いていれば、そのままなぞって自由な曲線にする
//  4. 曲線が方眼の線に近づく所で「たて・よこの線」と読みまちがえたものを消す

import { SOLID, DASH } from '../core/model.js';
import { flatten, arcCorner, distToPath, smoothStroke } from '../core/curves.js';
import { CELL } from '../sheet/templates.js';
import { percentile } from './image.js';

/**
 * ink, rw, rh, R, ox, oy, shift: 補正画像（reader.js）, thr: 線とみなすこさ
 * drawing: たて・よこの線（ここへ curves を加え、読みまちがいの線を消す）
 * もどり値: 読み取った本数
 */
export function readCurves({ ink, rw, rh, R, ox, oy, shift, thr }, tpl, drawing, uncertain) {
  let count = 0;
  for (const name of ['front', 'top', 'side']) {
    const b = tpl.boxes[name], view = drawing[name];
    const px = (b.x - ox) * R, py = (b.y + b.h - oy) * R, cell = CELL * R;
    // マスの位置 → 画素の位置（紙のゆがみをふくむ）
    const field = new Float32Array((b.cols + 1) * (b.rows + 1) * 2);
    for (let v = 0; v <= b.rows; v++) for (let u = 0; u <= b.cols; u++) { const [sx, sy] = shift(name, px + u * cell, py - v * cell), i = (u + v * (b.cols + 1)) * 2; field[i] = sx; field[i + 1] = sy; }
    const pos = (u, v) => {
      const iu = Math.max(0, Math.min(b.cols - 1, Math.floor(u))), iv = Math.max(0, Math.min(b.rows - 1, Math.floor(v))), fu = u - iu, fv = v - iv, i = (iu + iv * (b.cols + 1)) * 2, j = i + (b.cols + 1) * 2;
      const g = (k) => (field[i + k] * (1 - fu) + field[i + 2 + k] * fu) * (1 - fv) + (field[j + k] * (1 - fu) + field[j + 2 + k] * fu) * fv;
      return [px + u * cell + g(0), py - v * cell + g(1)];
    };
    const at = (x, y) => (x < 0 || y < 0 || x >= rw || y >= rh ? 0 : ink[x + y * rw]);

    // 細かい方眼（1マスを S 等分）の点ごとに、インクがあるか
    const S = 10, w = b.cols * S + 1, h = b.rows * S + 1;
    const dark = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const [x, y] = pos(i / S, j / S), X = Math.round(x), Y = Math.round(y);
      let s = 0; for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) s = Math.max(s, (at(X + p, Y + q) + at(X, Y)) / 2);
      if (s > thr) dark[i + j * w] = 1;
    }
    // 方眼の線の近く（0.2マス）は、たて・よこの線と区別がつかないので、手がかりにしない
    const off = (i) => { const m = i % S; return Math.min(m, S - m) > 2; };
    let some = 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (dark[i + j * w] && off(i) && off(j)) some++;
    if (some < 25) continue;
    // 少しずれていてもよいように、まわり（0.2マス）までひろげたもの
    const fat = new Uint8Array(w * h), D = 2;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      if (!dark[i + j * w]) continue;
      for (let q = Math.max(0, j - D); q <= Math.min(h - 1, j + D); q++) for (let p = Math.max(0, i - D); p <= Math.min(w - 1, i + D); p++) if ((p - i) ** 2 + (q - j) ** 2 <= D * D + 1) fat[p + q * w] = 1;
    }
    const hit = (u, v) => { const i = Math.round(u * S), j = Math.round(v * S); return i >= 0 && j >= 0 && i < w && j < h ? fat[i + j * w] : 0; };
    const free = (u, v) => off(Math.round(u * S)) && off(Math.round(v * S));

    // 候補: いくつもの点を、まん中から先にしらべて、はずれが多ければすぐやめる
    const cands = [];
    const nodeInk = new Uint8Array((b.cols + 1) * (b.rows + 1));
    for (let v = 0; v <= b.rows; v++) for (let u = 0; u <= b.cols; u++) nodeInk[u + v * (b.cols + 1)] = hit(u, v) || hit(Math.max(0, u - 0.15), v) || hit(Math.min(b.cols, u + 0.15), v) ? 1 : 0;
    const nodes = [];
    for (let v = 0; v <= b.rows; v++) for (let u = 0; u <= b.cols; u++) if (nodeInk[u + v * (b.cols + 1)]) nodes.push([u, v]);
    const order = (n) => { const o = []; for (let s = 8; s >= 1; s >>= 1) for (let i = s >> 1; i < n; i += s) o.push(i); return [...new Set([...o, ...Array(n).keys()])]; };
    const orders = new Map();
    const test = (fn, len) => {
      const n = Math.max(8, Math.round(len * 5));
      if (!orders.has(n)) orders.set(n, order(n));
      let miss = 0, seen = 0, onFree = 0;
      const lim = 0.42 * n; // 破線のすき間のぶん
      for (const i of orders.get(n)) {
        const [u, v] = fn((i + 0.5) / n);
        seen++;
        if (hit(u, v)) { if (free(u, v)) onFree++; } else if (++miss > 1 + 0.42 * seen || miss > lim) return null;
      }
      return { cover: 1 - miss / n, onFree, n };
    };
    for (let p = 0; p < nodes.length; p++) for (let q = p + 1; q < nodes.length; q++) {
      const [u1, v1] = nodes[p], [u2, v2] = nodes[q], du = u2 - u1, dv = v2 - v1;
      if (!du || !dv) continue;
      const len = Math.hypot(du, dv);
      if (len >= 2) { const r = test((t) => [u1 + du * t, v1 + dv * t], len); if (r && r.onFree >= 3) cands.push({ e: { k: 'line', u1, v1, u2, v2, t: SOLID }, len, ...r }); }
      const a = Math.abs(du), c2 = Math.abs(dv);
      if (a >= 2 && c2 >= 2 && Math.max(a, c2) <= 4 * Math.min(a, c2)) {
        const arcLen = (Math.PI / 2) * Math.sqrt((a * a + c2 * c2) / 2);
        for (const c of [0, 1]) {
          const cu = c ? u2 : u1, cv = c ? v1 : v2;
          const r = test((t) => { const A = (t * Math.PI) / 2, co = Math.cos(A), si = Math.sin(A); return [cu + co * (u1 - cu) + si * (u2 - cu), cv + co * (v1 - cv) + si * (v2 - cv)]; }, arcLen);
          if (r && r.onFree >= 3) cands.push({ e: { k: 'arc', u1, v1, u2, v2, c, t: SOLID }, len: arcLen, round: a === c2, ...r });
        }
      }
    }

    // 線にそって、こさと、線からのずれをくわしくはかる
    const measure = (e) => {
      const pts = flatten(e, 24);
      const L = []; let sum = 0;
      for (let i = 0; i + 1 < pts.length; i++) { const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); L.push([sum, l]); sum += l; }
      const n = Math.max(6, Math.round(sum * 14)), prof = new Float32Array(n);
      let k = 0, o2 = 0, oc = 0;
      const frees = [];
      for (let i = 0; i < n; i++) {
        const s = ((i + 0.5) / n) * sum;
        while (k + 1 < L.length && L[k][0] + L[k][1] < s) k++;
        const f = (s - L[k][0]) / L[k][1], u = pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f, v = pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f;
        const [x, y] = pos(u, v), dx = (pts[k + 1][0] - pts[k][0]) / L[k][1], dy = -(pts[k + 1][1] - pts[k][1]) / L[k][1];
        let best = 0, bo = 0;
        for (let o = -Math.round(1.25 * R); o <= Math.round(1.25 * R); o++) { const val = at(Math.round(x - dy * o), Math.round(y + dx * o)); if (val > best) { best = val; bo = o; } }
        prof[i] = best;
        const fr = free(u, v); frees.push(fr);
        if (fr && best > thr) { o2 += (bo / R) ** 2; oc++; }
      }
      const vals = [...prof].filter((_, i) => frees[i]), level = percentile(Float32Array.from(vals.length ? vals : prof), 0.75);
      let on = 0, all = 0, gaps = 0, run = 0, started = false;
      const cut = Math.max(thr * 0.8, level * 0.5);
      const per = n / (sum * CELL); // 1mm あたりの点の数
      prof.forEach((v) => { all++; if (v > cut) { on++; if (started && run >= 0.5 * per) gaps++; run = 0; started = true; } else run++; });
      const head = Math.min(n, Math.round(1.6 * per)), end = (a) => { let c = 0; for (let i = 0; i < head; i++) if (prof[a ? n - 1 - i : i] > cut) c++; return c / head; };
      return { cover: on / all, gaps, rms: oc ? Math.sqrt(o2 / oc) : 9, sum, ends: Math.min(end(0), end(1)) };
    };
    // 円のように続く弧は、長い順だけでは少しずれた形をえらぶことがある。ずれの小ささも合わせてくらべる
    // 曲線のはしに、向きのちがう線がきているか（図のかど）
    const corners = (e) => {
      const seg = (k, a, q) => (k === 'V' ? a >= 0 && a <= view.nu && q >= 0 && q < view.nv && view.V[a + q * (view.nu + 1)] : a >= 0 && a < view.nu && q >= 0 && q <= view.nv && view.H[a + q * view.nu]);
      const K = e.k === 'arc' ? arcCorner(e) : null;
      let n = 0;
      for (const [u, v] of [[e.u1, e.v1], [e.u2, e.v2]]) {
        const hor = seg('H', u, v) || seg('H', u - 1, v), ver = seg('V', u, v) || seg('V', u, v - 1);
        if (K ? (K[1] === v ? ver : hor) : hor || ver) n++;
      }
      return n;
    };
    const pre = cands.map((c) => ({ ...c, rank: c.len * c.cover * (c.e.k === 'arc' && !c.round ? 0.88 : 1) * (1 + 0.05 * corners(c.e)) })).sort((a, b2) => b2.rank - a.rank).slice(0, 2500);
    const taken = new Uint8Array(w * h); // もう説明のついたインク
    const accepted = [];
    const explain = (e) => { const p = flatten(e, 24); for (let i = 0; i + 1 < p.length; i++) { const l = Math.ceil(Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) * S); for (let s = 0; s <= l; s++) { const I = Math.round((p[i][0] + ((p[i + 1][0] - p[i][0]) * s) / l) * S), J = Math.round((p[i][1] + ((p[i + 1][1] - p[i][1]) * s) / l) * S); for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) if (I + r >= 0 && J + q >= 0 && I + r < w && J + q < h) taken[I + r + (J + q) * w] = 1; } } };
    const fresh = (e) => { // まだ説明のついていないインクを通っている割合
      const p = flatten(e, 24); let n = 0, k = 0;
      for (let i = 0; i + 1 < p.length; i++) { const l = Math.max(1, Math.ceil(Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) * 5)); for (let s = 0; s < l; s++) { const u = p[i][0] + ((p[i + 1][0] - p[i][0]) * s) / l, v = p[i][1] + ((p[i + 1][1] - p[i][1]) * s) / l; if (!free(u, v)) continue; n++; if (hit(u, v) && !taken[Math.round(u * S) + Math.round(v * S) * w]) k++; } }
      return n ? k / n : 0;
    };
    const info = new Map();
    const look = (c) => { let m = info.get(c); if (!m) { m = measure(c.e); m.dash = m.cover < 0.86 && m.gaps >= Math.max(2, m.sum * 0.5); m.ok = m.ends >= 0.45 && m.rms < 0.62 && (m.dash ? m.cover > 0.5 : m.cover >= 0.9); info.set(c, m); } return m; };
    let pool = pre;
    for (let round = 0; round < 40 && pool.length; round++) {
      pool = pool.filter((c) => fresh(c.e) > 0.6);
      let best = null, bs = 0, checked = 0;
      for (const c of pool) {
        if (best && c.rank < bs * 0.8) break;
        if (checked++ > 400) break;
        const m = look(c);
        if (!m.ok) continue;
        const score = c.rank * (1 - 0.9 * m.rms);
        if (score > bs) { bs = score; best = c; }
      }
      if (!best) break;
      const m = look(best), e = { ...best.e, t: m.dash ? DASH : SOLID };
      accepted.push({ e, doubt: m.dash ? m.cover > 0.82 : m.cover < 0.94 || m.gaps > 0 });
      explain(e);
      pool = pool.filter((c) => c !== best);
    }

    // のこったインク: たて・よこの線や、えらんだ曲線で説明できない長い線を、そのままなぞる
    {
      const left = new Uint8Array(w * h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (dark[i + j * w] && !taken[i + j * w]) left[i + j * w] = 1;
      const lab = new Uint8Array(w * h);
      for (let s = 0; s < w * h; s++) {
        if (!left[s] || lab[s] || !off(s % w) || !off(Math.floor(s / w))) continue;
        const reach = (from) => {
          const dist = new Map([[from, -1]]), q = [from]; let lastN = from;
          for (let k = 0; k < q.length; k++) {
            const c = q[k], ci = c % w, cj = Math.floor(c / w); lastN = c;
            for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
              const i = ci + di, j = cj + dj;
              if (i < 0 || j < 0 || i >= w || j >= h) continue;
              const n = i + j * w;
              if (!left[n] || dist.has(n)) continue;
              // たて・よこの線の上を伝って行かない
              if (onGridLine(view, i / S, j / S)) continue;
              dist.set(n, c); q.push(n);
            }
          }
          return { q, dist, lastN };
        };
        const A = reach(s);
        for (const n of A.q) lab[n] = 1;
        const offs = A.q.filter((n) => off(n % w) && off(Math.floor(n / w))).length;
        if (offs < 45) continue;
        const B = reach(A.lastN), path = [];
        for (let n = B.lastN; n !== -1; n = B.dist.get(n)) path.push([(n % w) / S, Math.floor(n / w) / S]);
        let len = 0; for (let i = 1; i < path.length; i++) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
        if (len < 3) continue;
        const e = smoothStroke(path, SOLID);
        if (!e) continue;
        const m = measure(e);
        if (m.cover < 0.5) continue;
        if (m.cover < 0.86 && m.gaps >= Math.max(2, m.sum * 0.5)) e.t = DASH;
        accepted.push({ e, doubt: true });
      }
    }
    if (!accepted.length) continue;

    // 曲線のすぐそばの、たて・よこの線の読みまちがいを消す
    const paths = accepted.map((c) => flatten(c.e, 24));
    const nearLine = (kind, a, c) => paths.some((p, k) => {
      let n = 0;
      for (let i = 0; i <= 8; i++) { const [u, v] = kind === 'V' ? [a, c + i / 8] : [a + i / 8, c]; const d = distToPath(p, u, v), z = p[p.length - 1]; if (d < 0.36 && Math.min(Math.hypot(u - p[0][0], v - p[0][1]), Math.hypot(u - z[0], v - z[1])) > d + 1e-3) n++; }
      return n >= 4 || (n >= 3 && accepted[k].e.k === 'line');
    });
    for (const kind of ['V', 'H']) {
      const lines = kind === 'V' ? view.nu : view.nv, long = kind === 'V' ? view.nv : view.nu, idx = (l, i) => (kind === 'V' ? l + i * (view.nu + 1) : i + l * view.nu);
      for (let l = 0; l <= lines; l++) {
        for (let i = 0; i < long; i++) {
          if (!view[kind][idx(l, i)]) continue;
          let e = i; while (e < long && view[kind][idx(l, e)]) e++;
          const bad = []; for (let k = i; k < e; k++) bad.push(kind === 'V' ? nearLine('V', l, k) : nearLine('H', k, l));
          for (let k = 0; k < bad.length; k++) {
            if (!bad[k]) continue;
            let q = k; while (q < bad.length && bad[q]) q++;
            // 両がわに、まちがいなくかいた線が続いているなら、そこも線
            const both = k >= 1 && q < bad.length;
            if (!both) {
              for (let z = k; z < q; z++) view[kind][idx(l, i + z)] = 0;
              // 消した所から先が、はっきり読めなかった線だけなら、つられて読みまちがえたもの
              const doubt = (z) => uncertain && uncertain[name].some(([K, a, c]) => K === kind && (kind === 'V' ? a === l && c === i + z : c === l && a === i + z));
              const rest = k > 0 ? [0, k] : [q, bad.length];
              let all = rest[1] > rest[0];
              for (let z = rest[0]; z < rest[1]; z++) if (!doubt(z)) all = false;
              const far = i + (k > 0 ? 0 : bad.length), fu = kind === 'V' ? l : far, fv = kind === 'V' ? far : l;
              if (paths.some((p) => [p[0], p[p.length - 1]].some((z) => Math.hypot(z[0] - fu, z[1] - fv) < 0.05))) all = false; // 曲線のはしにつながる線
              if (all) for (let z = rest[0]; z < rest[1]; z++) view[kind][idx(l, i + z)] = 0;
            }
            k = q;
          }
          i = e;
        }
      }
    }
    // 1マスだけの線: どの線にもつながらず曲線がかすめているだけなら消す。曲線のはしについた破線は、曲線と同じ種類とみなす
    const deg = (u, v, k0, i0) => {
      let n = 0;
      for (const [k, i, ok] of [['H', u - 1 + v * view.nu, u > 0], ['H', u + v * view.nu, u < view.nu], ['V', u + (v - 1) * (view.nu + 1), v > 0], ['V', u + v * (view.nu + 1), v < view.nv]]) if (ok && !(k === k0 && i === i0) && view[k][i]) n++;
      return n;
    };
    for (const kind of ['V', 'H']) for (let i = 0; i < view[kind].length; i++) {
      if (view[kind][i] !== DASH) continue;
      const wd = kind === 'V' ? view.nu + 1 : view.nu, u = i % wd, v = Math.floor(i / wd), A = [u, v], B = kind === 'V' ? [u, v + 1] : [u + 1, v];
      const da = deg(...A, kind, i), db = deg(...B, kind, i);
      const touch = accepted.filter((c) => { const p = flatten(c.e); return [p[0], p[p.length - 1]].some((q) => [A, B].some((z) => Math.hypot(q[0] - z[0], q[1] - z[1]) < 0.05)); });
      if (!da && !db && !touch.length && paths.some((p) => distToPath(p, (A[0] + B[0]) / 2, (A[1] + B[1]) / 2) < 0.9)) view[kind][i] = 0;
      else if (touch.some((c) => c.e.t === SOLID) && !(kind === 'V' ? (v > 0 && view.V[i - wd] === DASH) || (v + 1 < view.nv && view.V[i + wd] === DASH) : (u > 0 && view.H[i - 1] === DASH) || (u + 1 < view.nu && view.H[i + 1] === DASH))) view[kind][i] = SOLID;
    }
    // 4つの円弧がそろったら、1つの円にまとめる
    const curves = accepted.map((c) => c.e);
    for (const e of curves.slice()) {
      if (e.k !== 'arc' || Math.abs(e.u2 - e.u1) !== Math.abs(e.v2 - e.v1) || !curves.includes(e)) continue;
      const [ku, kv] = arcCorner(e), cu = e.u1 + e.u2 - ku, cv = e.v1 + e.v2 - kv, r = Math.abs(e.u2 - e.u1);
      const mates = curves.filter((f) => { if (f.k !== 'arc') return false; const [a, c] = arcCorner(f); return Math.abs(f.u2 - f.u1) === r && Math.abs(f.v2 - f.v1) === r && f.u1 + f.u2 - a === cu && f.v1 + f.v2 - c === cv; });
      if (mates.length !== 4) continue;
      for (const f of mates) curves.splice(curves.indexOf(f), 1);
      curves.push({ k: 'circle', u: cu, v: cv, r, t: mates.filter((f) => f.t === DASH).length > 2 ? DASH : SOLID });
    }
    view.curves.push(...curves);
    count += curves.length;
    if (uncertain) {
      uncertain[name] = uncertain[name].filter(([k, a, c]) => (k === 'V' ? view.V[a + c * (view.nu + 1)] : view.H[a + c * view.nu]));
      accepted.forEach((c) => { const i = view.curves.indexOf(c.e); if (c.doubt && i >= 0) uncertain[name].push(['C', i, 0]); });
    }
  }
  return count;
}

function onGridLine(view, u, v) {
  const iu = Math.round(u), iv = Math.round(v);
  if (Math.abs(u - iu) < 0.25) { const q = Math.min(view.nv - 1, Math.floor(v)); if (view.V[iu + q * (view.nu + 1)]) return true; }
  if (Math.abs(v - iv) < 0.25) { const p = Math.min(view.nu - 1, Math.floor(u)); if (view.H[p + iv * view.nu]) return true; }
  return false;
}
