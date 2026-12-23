import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'manifold-3d';
import { setKernel } from '../src/core/kernel.js';
import { TEMPLATES } from '../src/sheet/templates.js';
import { emptyDrawing, serializeDrawing, deserializeDrawing } from '../src/core/drawing.js';
import { drawLine as L, drawRect as Rct, SOLID, DASH } from '../src/core/model.js';
import { make } from '../src/core/make.js';
import { shapeMeshes, boardMeshes } from '../src/core/solid.js';
import { checkClosed } from '../src/core/mesh.js';
import { makeSample } from '../src/core/samples.js';
import { trimCorner } from '../src/core/curves.js';
import { buildRuler } from '../src/core/ruler.js';

const m = await Module(); m.setup(); setKernel(m);
const sizes = TEMPLATES[0].sizes;
const OBJ = { boardCheck: false, hiddenLines: 'needed', thickness: 1, scaleMm: 10, boardMm: 12 };
const BRD = { ...OBJ, boardCheck: true };
const arc = (u1, v1, u2, v2, c, t = SOLID) => ({ k: 'arc', u1, v1, u2, v2, c, t });
const cir = (u, v, r, t = SOLID) => ({ k: 'circle', u, v, r, t });
const lin = (u1, v1, u2, v2, t = SOLID) => ({ k: 'line', u1, v1, u2, v2, t });
const fresh = () => emptyDrawing(sizes);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${msg || ''} ${a} vs ${b}`);
function object(d, vol, name, clean = true, S = OBJ) {
  const t0 = Date.now(), r = make(d, S);
  assert.ok(r.ok, `${name}: ${JSON.stringify(r.issues.map((i) => [i.code, i.view, i.len]))}`);
  const s = r.model.shape, t1 = Date.now(), M = shapeMeshes(s, [1, 1, 1]);
  console.log(`   ${name}: かたまり${s.count} ${t1 - t0}ms 面${Date.now() - t1}ms 体積${M.volume.toFixed(1)}/${vol.toFixed(1)} ちがい${s.visLen.toFixed(1)} 面${M.shell.groups.length}`);
  if (clean) assert.deepEqual(r.issues.map((i) => [i.code, i.view, i.len]), [], name);
  near(M.volume, vol, 0.012, name);
  assert.ok(checkClosed(M.shell.positions).closed, '閉じた形');
  return M;
}

test('円柱（立てた・ねかせた）', () => {
  let d = fresh();
  Rct(d.front, 2, 2, 12, 10); d.top.curves.push(cir(7, 7, 5)); Rct(d.side, 2, 2, 12, 10);
  assert.equal(object(d, Math.PI * 25 * 8, '円柱').shell.groups.length, 3);
  d = fresh();
  d.front.curves.push(cir(7, 7, 5)); Rct(d.top, 2, 2, 12, 10); Rct(d.side, 2, 2, 10, 12);
  object(d, Math.PI * 25 * 8, 'ねかせた円柱');
});

test('球・円すい・つぼは、回転させた形になる', () => {
  let d = fresh();
  for (const n of ['front', 'top', 'side']) d[n].curves.push(cir(7, 7, 5));
  assert.equal(object(d, (4 / 3) * Math.PI * 125, '球').shell.groups.length, 1);
  d = fresh();
  for (const n of ['front', 'side']) { L(d[n], 2, 2, 12, 2); d[n].curves.push(lin(2, 2, 7, 12), lin(12, 2, 7, 12)); }
  d.top.curves.push(cir(7, 7, 5));
  object(d, (Math.PI * 25 * 10) / 3, '円すい');
  // 四角い台の上の円すい
  d = fresh();
  for (const n of ['front', 'side']) { Rct(d[n], 2, 2, 12, 5); d[n].curves.push(lin(2, 5, 7, 13), lin(12, 5, 7, 13)); }
  Rct(d.top, 2, 2, 12, 12); d.top.curves.push(cir(7, 7, 5));
  object(d, 300 + (Math.PI * 25 * 8) / 3, '台と円すい');
});

test('四角すいは、角のある形のまま', () => {
  const d = fresh();
  for (const n of ['front', 'side']) { L(d[n], 2, 2, 12, 2); d[n].curves.push(lin(2, 2, 7, 12), lin(12, 2, 7, 12)); }
  Rct(d.top, 2, 2, 12, 12); d.top.curves.push(lin(2, 2, 12, 12), lin(2, 12, 12, 2));
  object(d, 1000 / 3, '四角すい');
});

test('穴・コップ・段のある形', () => {
  let d = fresh();
  Rct(d.front, 2, 2, 14, 12); d.front.curves.push(cir(8, 7, 3));
  Rct(d.top, 2, 2, 14, 8); Rct(d.side, 2, 2, 8, 12);
  object(d, 720 - Math.PI * 9 * 6, '丸い穴（かくれ線なし）');
  L(d.top, 5, 2, 5, 8, DASH); L(d.top, 11, 2, 11, 8, DASH); L(d.side, 2, 4, 8, 4, DASH); L(d.side, 2, 10, 8, 10, DASH);
  object(d, 720 - Math.PI * 9 * 6, '丸い穴（かくれ線あり）', true, { ...OBJ, hiddenLines: 'all' });
  // 円柱がつき出た箱
  d = fresh();
  Rct(d.front, 2, 2, 14, 12); d.front.curves.push(cir(8, 7, 3));
  Rct(d.top, 2, 6, 14, 12); Rct(d.top, 5, 2, 11, 6); Rct(d.side, 6, 2, 12, 12); Rct(d.side, 2, 4, 6, 10);
  object(d, 720 + Math.PI * 9 * 4, 'つき出た円柱');
  // コップ
  d = fresh();
  for (const n of ['front', 'side']) { Rct(d[n], 2, 2, 12, 12); L(d[n], 3, 4, 3, 12, DASH); L(d[n], 11, 4, 11, 12, DASH); L(d[n], 3, 4, 11, 4, DASH); }
  d.top.curves.push(cir(7, 7, 5), cir(7, 7, 4));
  object(d, Math.PI * (25 * 10 - 16 * 8), 'コップ');
  // 先の細いコップ
  d = fresh();
  for (const n of ['front', 'side']) { L(d[n], 4, 2, 10, 2); L(d[n], 2, 12, 12, 12); d[n].curves.push(lin(4, 2, 2, 12), lin(10, 2, 12, 12), lin(5, 3, 3, 12, DASH), lin(9, 3, 11, 12, DASH)); L(d[n], 5, 3, 9, 3, DASH); }
  d.top.curves.push(cir(7, 7, 5), cir(7, 7, 4), cir(7, 7, 2), cir(7, 7, 3, DASH));
  object(d, (Math.PI / 3) * (10 * (25 + 15 + 9) - 9 * (16 + 8 + 4)), '先の細いコップ');
});

test('側面を丸くした箱・かまぼこ・自由な曲線', () => {
  let d = fresh();
  L(d.side, 2, 2, 12, 2); L(d.side, 12, 2, 12, 12); L(d.side, 7, 12, 12, 12); L(d.side, 2, 2, 2, 7); d.side.curves.push(arc(2, 7, 7, 12, 1));
  Rct(d.front, 2, 2, 14, 12); Rct(d.top, 2, 2, 14, 12);
  assert.equal(object(d, 12 * (100 - 25 + (Math.PI * 25) / 4), '角を丸くした箱').shell.groups.length, 5);
  d = fresh();
  L(d.front, 2, 2, 12, 2); L(d.front, 2, 2, 2, 6); L(d.front, 12, 2, 12, 6); d.front.curves.push(arc(2, 6, 7, 11, 1), arc(12, 6, 7, 11, 1));
  Rct(d.top, 2, 2, 12, 10); Rct(d.side, 2, 2, 10, 11);
  object(d, 8 * (40 + (Math.PI * 25) / 2), 'かまぼこ');
  d = fresh();
  L(d.front, 2, 2, 14, 2); L(d.front, 2, 2, 2, 6); L(d.front, 14, 2, 14, 6);
  const p = []; for (let i = 0; i <= 40; i++) p.push([2 + (i * 12) / 40, 6 + 4 * Math.sin((Math.PI * i) / 40)]);
  d.front.curves.push({ k: 'free', p, t: SOLID });
  Rct(d.top, 2, 2, 14, 10); Rct(d.side, 2, 2, 10, 10); L(d.side, 2, 6, 10, 6);
  object(d, 8 * (48 + (4 * 12 * 2) / Math.PI), '波の形');
});

test('保存とよみもどしで、曲線がのこる', () => {
  const d = fresh(); d.front.curves.push(cir(7, 7, 5), arc(1, 1, 3, 4, 0, DASH));
  assert.deepEqual(deserializeDrawing(serializeDrawing(d)).front.curves, d.front.curves);
});

test('板材: 側板の角を丸くした本立て', () => {
  const S = TEMPLATES[0].sizes, d = makeSample('shelf', S, BRD);
  const e = arc(2, 15, 10, 23, 1);
  const bb = d.side; void bb;
  // 本立ての高さは22マス・奥行き15マス（左下が2,2）
  e.u1 = 2; e.v1 = 18; e.u2 = 8; e.v2 = 24;
  assert.equal(trimCorner(d.side, e), true);
  d.side.curves.push(e);
  const r = make(d, BRD);
  assert.ok(r.ok, JSON.stringify(r.issues.map((i) => i.code)));
  assert.equal(r.model.parts.length, 4);
  const ruler = buildRuler(r.model, BRD), M = boardMeshes(r.model.grid, ruler.coords, r.model.trims);
  assert.equal(M.changed.size, 2, '側板2枚だけが丸くなる');
  for (const p of M.parts) assert.ok(checkClosed(p.positions).closed);
  assert.ok(checkClosed(M.shell.positions).closed);
  assert.ok(!r.issues.length);
});

test('板材: ななめに切った側板（ほかの図に、かどの線がある）と、持ち手の穴', () => {
  const S = TEMPLATES[0].sizes, d = makeSample('shelf', S, BRD);
  const e = lin(2, 18, 8, 24);
  trimCorner(d.side, e); d.side.curves.push(e);
  for (const u of [2, 31]) { L(d.front, u, 18, u + 1, 18); L(d.top, u, 8, u + 1, 8); }
  d.side.curves.push(cir(11, 18, 2));
  const r = make(d, BRD);
  assert.ok(r.ok, JSON.stringify(r.issues.map((i) => i.code)));
  const M = boardMeshes(r.model.grid, buildRuler(r.model, BRD).coords, r.model.trims);
  assert.equal(M.changed.size, 2);
  assert.equal(r.model.trims.find((t) => t.mode === 'hole').parts.length, 1, '穴は、見えている右の側板だけ');
});

test('板材: 丸い天板のテーブル', () => {
  const d = fresh();
  Rct(d.front, 2, 11, 14, 12); Rct(d.side, 2, 11, 14, 12); d.top.curves.push(cir(8, 8, 6));
  // 十字でない、1枚の脚板
  Rct(d.front, 5, 2, 11, 11); Rct(d.side, 8, 2, 9, 11); Rct(d.top, 5, 8, 11, 9, DASH);
  const r = make(d, BRD);
  assert.ok(r.ok, JSON.stringify(r.issues.map((i) => i.code)));
  const M = boardMeshes(r.model.grid, buildRuler(r.model, BRD).coords, r.model.trims);
  assert.equal(M.parts.length, 2); assert.equal(M.changed.size, 1);
});

test('見本: 造形物の見本と、側板を丸くした本立ては、どれもそのまま立体になる', async () => {
  const { SAMPLES } = await import('../src/core/samples.js');
  for (const s of SAMPLES.filter((x) => x.object || x.id === 'round-shelf')) for (const hiddenLines of ['needed']) {
    const S = { ...(s.object ? OBJ : BRD), hiddenLines };
    for (const tpl of TEMPLATES) {
      const d = makeSample(s.id, tpl.sizes, S);
      if (!d) { console.log('   入らない', s.id, tpl.name); continue; }
      const r = make(d, S);
      assert.ok(r.ok, `${s.id} ${tpl.name} ${JSON.stringify(r.issues.map((i) => [i.code, i.view]))}`);
      assert.deepEqual(r.issues.map((i) => [i.code, i.view, i.len]), [], `${s.id} ${tpl.name}`);
    }
  }
});

test('合わない図面は、立体にしないか、注意をつける', () => {
  // 正面図は円なのに、右側面図はななめの線の入った三角
  const d = fresh();
  d.front.curves.push(cir(7, 7, 5)); Rct(d.top, 2, 2, 12, 10); L(d.side, 2, 2, 10, 2); L(d.side, 10, 2, 10, 12); d.side.curves.push(lin(2, 2, 10, 12));
  const r = make(d, OBJ);
  assert.ok(!r.ok || r.issues.length, '何も言わずに出力してはいけない');
  // 板材の作品で、板のふちでも穴でもない曲線
  const e = makeSample('shelf', TEMPLATES[0].sizes, BRD);
  e.front.curves.push(arc(3, 10, 12, 3, 1));
  const q = make(e, BRD);
  assert.deepEqual([q.ok, q.issues.map((i) => i.code)], [false, ['CURVE_INNER']]);
});

test('板材: かどの線が二重（円弧とななめ）のときは、だまって片方を無視せず、知らせる', () => {
  const d = makeSample('shelf', TEMPLATES[0].sizes, BRD);
  const s = lin(2, 18, 7, 24);
  assert.equal(trimCorner(d.side, s), true);
  d.side.curves.push(s, arc(2, 13, 10, 24, 1));
  const r = make(d, BRD);
  assert.deepEqual([r.ok, r.issues.map((i) => i.code)], [false, ['CURVE_DOUBLE']]);
  // ななめの線だけ、円弧だけなら通る
  d.side.curves.pop(); assert.ok(make(d, BRD).ok);
  // 円弧とかどの線が両方のこっているとき
  const e = makeSample('shelf', TEMPLATES[0].sizes, BRD);
  e.side.curves.push(arc(2, 16, 10, 24, 1));
  assert.deepEqual(make(e, BRD).issues.map((i) => i.code), ['CURVE_DOUBLE']);
});

test('かどの線をかき直すと、前の円弧・ななめの線と入れかわる', () => {
  for (const [first, second] of [[lin(2, 18, 7, 24), arc(2, 13, 10, 24, 1)], [arc(2, 13, 10, 24, 1), lin(2, 18, 7, 24)], [arc(2, 16, 10, 24, 1), arc(2, 20, 6, 24, 1)], [arc(2, 16, 10, 24, 1), lin(7, 24, 2, 13)]]) {
    const d = makeSample('shelf', TEMPLATES[0].sizes, BRD), want = makeSample('shelf', TEMPLATES[0].sizes, BRD);
    for (const e of [first, second]) { assert.ok(trimCorner(d.side, e)); d.side.curves.push(e); }
    trimCorner(want.side, second); want.side.curves.push(second);
    assert.deepEqual(d.side, want.side);
    const r = make(d, BRD); assert.ok(r.ok, JSON.stringify(r.issues.map((i) => i.code)));
  }
});

test('板材の穴: 実線は手前、かくれ線は奥、両方なら両方。画面でえらんだ板があれば、そちら', () => {
  const holes = (list) => {
    const d = makeSample('shelf', TEMPLATES[0].sizes, BRD);
    d.side.curves.push(...list);
    const r = make(deserializeDrawing(serializeDrawing(d)), BRD); assert.ok(r.ok);
    const t = r.model.trims[0], M = boardMeshes(r.model.grid, buildRuler(r.model, BRD).coords, r.model.trims);
    assert.equal(t.through.length, 2); assert.equal(M.changed.size, t.parts.length);
    return [t.parts.map((id) => t.through.indexOf(id)), r.model.supplement.front.filter((s) => s[0] === 'H' && [16, 20].includes(s[2])).length];
  };
  assert.deepEqual(holes([cir(9, 18, 2)]), [[0], 2]);
  assert.deepEqual(holes([cir(9, 18, 2, DASH)]), [[1], 2]);
  assert.deepEqual(holes([cir(9, 18, 2), cir(9, 18, 2, DASH)]), [[0, 1], 4]);
  assert.deepEqual(holes([{ ...cir(9, 18, 2), h: 3 }]), [[0, 1], 4]);
  assert.deepEqual(holes([{ ...cir(9, 18, 2), h: 2 }]), [[1], 2]);
  assert.deepEqual(holes([{ ...cir(9, 18, 2), h: 8 }]), [[0], 2]);
});

test('板材の穴: 手前の穴（実線）と奥の穴（かくれ線）が、重なっていても、中に入っていても読める', () => {
  const oval = (t) => ({ k: 'free', t, p: Array.from({ length: 41 }, (_, i) => (i % 40 ? [10 + 5 * Math.cos((i / 40) * 2 * Math.PI), 16 + 2.5 * Math.sin((i / 40) * 2 * Math.PI)] : [15, 16])) });
  const box = (t) => [lin(7, 14, 10, 19, t), lin(10, 19, 13, 14, t), arc(7, 14, 10, 11, 1, t), arc(13, 14, 10, 11, 1, t)];
  const go = (list, extra) => {
    const d = makeSample('shelf', TEMPLATES[0].sizes, BRD);
    d.side.curves.push(...list); if (extra) extra(d);
    const r = make(d, BRD); assert.ok(r.ok, JSON.stringify(r.issues.map((i) => i.code)));
    const M = boardMeshes(r.model.grid, buildRuler(r.model, BRD).coords, r.model.trims);
    assert.equal(M.changed.size, 2, JSON.stringify(r.model.trims.map((t) => [t.parts, t.through, t.dash]))); for (const p of M.parts) assert.ok(checkClosed(p.positions).closed);
    return r.model.trims.map((t) => t.parts.map((id) => t.through.indexOf(id)).join()).join('/');
  };
  assert.equal(go([oval(SOLID), cir(10, 16, 4, DASH)]), '0/1');
  assert.equal(go([cir(10, 16, 4, DASH), oval(SOLID)]), '1/0');
  assert.equal(go([cir(10, 16, 4), cir(10, 16, 2, DASH)]), '0/1');
  assert.equal(go([cir(10, 16, 4), cir(10, 16, 2)]), '0/1', '手前の穴ごしに見える、奥の穴');
  assert.equal(go([cir(7, 16, 2), cir(12, 16, 3, DASH)]), '0/1');
  assert.equal(go([...box(SOLID), cir(10, 16, 4, DASH)]), '1/0');
  assert.equal(go([...box(DASH), cir(10, 16, 4)]), '0/1');
  // ほかの図に、それぞれの穴のかくれ線をかいてもよい
  assert.equal(go([cir(7, 16, 2), cir(12, 16, 3, DASH)], (d) => { for (const v of [14, 18]) L(d.front, 31, v, 32, v, DASH); for (const v of [13, 19]) L(d.front, 2, v, 3, v, DASH); }), '0/1');
});
