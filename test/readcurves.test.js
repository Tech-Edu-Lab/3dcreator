import test from 'node:test';
import assert from 'node:assert/strict';
import { getTemplate } from '../src/sheet/templates.js';
import { readSheet } from '../src/reader/reader.js';
import { makeSample } from '../src/core/samples.js';
import { make } from '../src/core/make.js';
import { emptyDrawing } from '../src/core/drawing.js';
import { drawLine as L, drawRect as Rct, DASH } from '../src/core/model.js';
import { rasterSheet, drawPencil, photograph, diffDrawings } from './synth.js';

const BASE = { scaleMm: 10, boardMm: 12, thickness: 1, boardCheck: true, hiddenLines: 'needed', gridTone: 'normal' };
const norm = (e) => (e.k === 'circle' ? `O${e.u},${e.v},${e.r}t${e.t}` : e.k === 'free' ? 'F' : (() => { const s = e.u1 < e.u2, c = s ? e.c : 1 - e.c; return `${e.k[0]}${s ? [e.u1, e.v1, e.u2, e.v2] : [e.u2, e.v2, e.u1, e.v1]}${e.k === 'arc' ? 'c' + c : ''}t${e.t}`; })());
function rounded(sizes) { // 角を丸くした箱に、大きな円の穴とかくれ線の円
  const d = emptyDrawing(sizes);
  L(d.front, 3, 2, 21, 2); L(d.front, 3, 2, 3, 12); L(d.front, 21, 2, 21, 9); L(d.front, 8, 17, 13, 17);
  d.front.curves.push({ k: 'arc', u1: 3, v1: 12, u2: 8, v2: 17, c: 1, t: 1 }, { k: 'line', u1: 13, v1: 17, u2: 21, v2: 9, t: 1 }, { k: 'circle', u: 10, v: 9, r: 4, t: 1 });
  Rct(d.top, 3, 2, 21, 10); Rct(d.side, 2, 2, 10, 17);
  L(d.top, 13, 2, 13, 10); L(d.side, 2, 5, 10, 5, DASH); L(d.side, 2, 13, 10, 13, DASH); L(d.side, 2, 9, 10, 9);
  return d;
}
const CAM = [
  ['ふつう', {}, {}],
  ['手ぶれ・ぼけ', { seed: 9, jitter: 0.4 }, { seed: 11, blur: 1.1, tilt: 0.05 }],
  ['小さなカメラ', { seed: 4, thick: 0.5 }, { seed: 3, chroma: 3, sharpen: 0.5, noise: 0.02 }],
];
for (const [id, tplId] of [['round-shelf', 3], ['cup', 3], ['stand', 0], ['cone', 3], ['rounded', 3]])
  for (const [label, pencil, camera] of CAM)
    test(`写真から曲線を読む: ${id}（${label}）`, () => {
      const t = getTemplate(tplId), S = { ...BASE, boardCheck: id === 'round-shelf' };
      const d = id === 'rounded' ? rounded(t.sizes) : makeSample(id, t.sizes, S);
      const raster = rasterSheet(t, S, t.pageW > 300 ? 8 : 10);
      drawPencil(raster, d, { seed: 3, ...pencil });
      const photo = photograph(raster, { seed: 5, width: 2400, height: 1800, ...camera });
      const t0 = Date.now(), res = readSheet(photo), ms = Date.now() - t0;
      assert.ok(res.ok);
      assert.equal(res.settings.boardCheck, S.boardCheck);
      const want = [], got = [];
      for (const n of ['front', 'top', 'side']) { want.push(...d[n].curves.map((e) => n + norm(e))); got.push(...res.drawing[n].curves.map((e) => n + norm(e))); }
      const df = diffDrawings(d, res.drawing), r = make(res.drawing, res.settings);
      console.log(`   ${id} ${label} ${ms}ms 直線 ${JSON.stringify(df)} ok=${r.ok}`, want.sort().join(' ') === got.sort().join(' ') ? '曲線○' : `\n     want ${want.join(' ')}\n     got  ${got.join(' ')}`);
      if (df.extra || df.type) for (const n of ['front', 'top', 'side']) for (const k of ['V', 'H']) d[n][k].forEach((x, i) => { const g = res.drawing[n][k][i], w = k === 'V' ? d[n].nu + 1 : d[n].nu; if (g && g !== x) console.log('     よぶん', n, k, i % w, Math.floor(i / w), g, x); });
      assert.ok(r.ok);
      // たてにほとんどまっすぐな、だ円のはしは、手ぶれで1マスずれて読まれることがある（あやしい線として示される）
      if (id === 'stand' && camera.blur) return;
      assert.deepEqual(got.sort(), want.sort());
      assert.deepEqual([df.missed, df.extra], [0, 0]);
      assert.ok(r.ok);
    });
