// ブラウザでの通し確認（曲線・造形物・色ぬり）: node build.mjs && node test/e2e-curves.mjs [スクリーンショットの保存先]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { launch } from '../tools/browser.mjs';
import { checkClosed } from '../src/core/mesh.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), '3dcreator-curves-'));
fs.mkdirSync(out, { recursive: true });
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true });
await ctx.route(/^https?:/, (r) => r.abort());
const page = await ctx.newPage(), problems = [];
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()); });
page.on('pageerror', (e) => problems.push(e.message));
const app = (f, a) => page.evaluate(f, a), step = (s) => console.log(`・${s}`);
const pos = (n, u, v) => app(([n, u, v]) => { const e = window.__app.editor(), b = e.tpl.boxes[n], r = e.canvas.getBoundingClientRect(); return [r.left + (b.x + u * 5 - e.vx) * e.scale, r.top + (b.y + b.h - v * 5 - e.vy) * e.scale]; }, [n, u, v]);
const trace = async (n, pts) => { for (let i = 0; i < pts.length; i++) { const [x, y] = await pos(n, ...pts[i]); await page.mouse.move(x, y, { steps: 5 }); if (!i) await page.mouse.down(); } await page.mouse.up(); await page.waitForTimeout(60); };
const click = async (n, u, v) => { const [x, y] = await pos(n, u, v); await page.mouse.click(x, y); await page.waitForTimeout(60); };
const shape = (s) => page.click(`[data-shape="${s}"]`), tool = (s) => page.click(`[data-tool="${s}"]`);
const rect = async (n, a, b, c, d) => { await trace(n, [[a, b], [c, b]]); await trace(n, [[c, b], [c, d]]); await trace(n, [[c, d], [a, d]]); await trace(n, [[a, d], [a, b]]); };
const curves = (n) => app((n) => window.__app.editor().getDrawing()[n].curves, n);
const st = () => app(() => { const s = window.__app.state; return { ok: !!(s.result && s.result.ok), codes: s.result ? s.result.issues.map((i) => i.code) : null, vol: s.meshes && s.meshes.volume, groups: s.meshes && s.meshes.parts[0].groups && s.meshes.parts[0].groups.length, kind: document.getElementById('kind').textContent, paint: !document.getElementById('paint').hidden }; });
const save = async (id) => { const [dl] = await Promise.all([page.waitForEvent('download'), page.click(id)]); const f = path.join(out, dl.suggestedFilename()); await dl.saveAs(f); return fs.readFileSync(f); };

await page.goto(`file://${root}/dist/index.html`);
await page.waitForFunction(() => window.__app && window.__app.viewer());

step('造形物をえらび、箱をかいて、円弧でかどを丸くする（かどの線は自動で消える）');
await page.click('#btnClear');
await page.click('[data-make="object"][role="radio"]');
await rect('front', 3, 2, 15, 12); await rect('top', 3, 2, 15, 12); await rect('side', 2, 2, 12, 12);
await page.click('#btnBuild'); await page.waitForTimeout(500);
let s = await st();
assert.deepEqual([s.ok, s.kind, s.paint, s.groups], [true, '造形物', true, 6]);
assert.ok(Math.abs(s.vol - 1200e3) < 1, String(s.vol));
await shape('arc');
await trace('side', [[2, 7], [2.6, 9.6], [4.4, 11.4], [7, 12]]);
await page.waitForTimeout(500);
s = await st();
assert.deepEqual((await curves('side')).map((e) => [e.k, e.c]), [['arc', 1]]);
assert.ok(s.ok, JSON.stringify(s)); assert.deepEqual(s.codes, []);
assert.ok(Math.abs(s.vol / 1e3 - 12 * (75 + Math.PI * 25 / 4)) < 2, String(s.vol));

step('円弧をおすと向きが変わり、もう一度おすともどる');
await click('side', 3.46, 10.54); await page.waitForTimeout(400);
assert.equal((await curves('side'))[0].c, 0);
await page.screenshot({ path: path.join(out, 'a-flip.png') });
await click('side', 5.54, 8.46); await page.waitForTimeout(400);
assert.equal((await curves('side'))[0].c, 1);

step('円の道具で穴をあける');
await shape('circle');
await trace('front', [[9, 6], [11.5, 6], [12, 6]]);
await page.waitForTimeout(600);
s = await st();
assert.ok(s.ok, JSON.stringify(s));
await page.screenshot({ path: path.join(out, 'b-hole.png') });

step('面をおして色をぬる。大きさを変えても、図面を読みこみ直しても、色がのこる');
await page.click('[data-color="#3f7fd6"]'); await page.click('#paintAll');
await page.click('[data-color="#f7d046"]');
const box = await page.locator('#view3d canvas').boundingBox();
await page.click('[data-view="iso"]');
await page.mouse.click(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40);
await page.waitForTimeout(200);
let p = await app(() => window.__app.state.paint);
assert.equal(p.base, '#3f7fd6'); assert.equal(p.faces.length, 1);
await page.fill('#dim-x-total', '200'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
const used = () => app(() => { const a = window.__app.viewer().parts[0].mesh.geometry.getAttribute('color').array, k = new Set(); for (let i = 0; i < a.length; i += 3) k.add([a[i], a[i + 1], a[i + 2]].map((v) => v.toFixed(2)).join()); return k.size; });
assert.equal(await used(), 2);
await page.screenshot({ path: path.join(out, 'c-paint.png') });
await page.reload(); await page.waitForFunction(() => window.__app && window.__app.viewer() && window.__app.viewer().parts.length); await page.waitForTimeout(300);
assert.equal(await used(), 2);

step('STL は閉じた形、GLB は色ごとに分かれて入る');
const stl = await save('#btnStl'), n = stl.readUInt32LE(80), tri = new Float32Array(n * 9);
for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) tri[t * 9 + k] = stl.readFloatLE(84 + t * 50 + 12 + k * 4);
assert.ok(checkClosed(tri).closed);
const glb = await save('#btnGlb'), json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
assert.equal(json.materials.length, 2);

step('自由な曲線: なぞった形が、なめらかな線になる。消しゴムと「元に戻す」');
await page.click('#btnClear');
await tool('solid'); await shape('straight');
await trace('front', [[3, 2], [15, 2]]); await trace('front', [[3, 2], [3, 6]]); await trace('front', [[15, 2], [15, 6]]);
await shape('free');
await trace('front', Array.from({ length: 21 }, (_, i) => [3 + i * 0.6, 6 + 5 * Math.sin((Math.PI * i) / 20)]));
assert.equal((await curves('front'))[0].k, 'free');
await shape('straight'); await rect('top', 3, 2, 15, 10); await rect('side', 2, 2, 10, 11);
await page.click('#btnBuild'); await page.waitForTimeout(700);
s = await st(); assert.ok(s.ok, JSON.stringify(s));
await page.screenshot({ path: path.join(out, 'd-free.png') });
await tool('erase'); await click('front', 9, 11); assert.equal((await curves('front')).length, 0);
await page.click('#btnUndo'); assert.equal((await curves('front')).length, 1);

step('板材の作品にもどし、本立ての側板のかどを、ななめに切る');
await page.selectOption('#sampleSelect', 'shelf'); await page.waitForTimeout(400);
await tool('solid'); await shape('slant');
await trace('side', [[2, 18], [8, 24]]); await page.waitForTimeout(600);
s = await st();
assert.deepEqual([s.ok, s.kind, s.paint], [true, '板材の作品', false], JSON.stringify(s));
assert.match(await page.innerText('#parts'), /ふちに曲線・ななめの加工/);
await page.locator('#explode').fill('50'); await page.waitForTimeout(200);
await page.screenshot({ path: path.join(out, 'e-board.png') });

step('点と点をクリックすると線ができる。Esc・同じ点・道具の切りかえで、えらんだ点を取り消せる');
await page.click('#btnClear'); await tool('solid'); await shape('straight');
const count = () => app(() => { const d = window.__app.editor().getDrawing(); return ['front', 'top', 'side'].map((n) => [...d[n].V, ...d[n].H].filter(Boolean).length + d[n].curves.length); });
const anchor = () => app(() => { const a = window.__app.editor().anchor; return a && [a.start.name, a.start.u, a.start.v]; });
await click('front', 3, 2); assert.deepEqual(await anchor(), ['front', 3, 2]); assert.deepEqual(await count(), [0, 0, 0]);
{ const [x, y] = await pos('front', 9, 2.3); await page.mouse.move(x, y); }
await page.screenshot({ path: path.join(out, 'g-anchor.png') });
await page.keyboard.press('Escape'); assert.equal(await anchor(), null);
await click('front', 15, 2); assert.deepEqual(await count(), [0, 0, 0], 'Esc のあとのクリックは、新しい始点');
await click('front', 3, 2.2); assert.deepEqual(await count(), [12, 0, 0]); assert.equal(await anchor(), null);
await click('front', 3, 2); await click('front', 3, 2); assert.equal(await anchor(), null);
await click('front', 3, 2); await click('top', 3, 2); assert.deepEqual(await anchor(), ['top', 3, 2], '別の図をおしたら、そこが始点');
await page.selectOption('#setScale', '20'); await page.focus('#setScale'); await page.keyboard.press('Escape'); assert.equal(await anchor(), null, '選択らんにいても Esc が効く');
await page.selectOption('#setScale', '10');
await click('front', 3, 2); await tool('dash'); assert.equal(await anchor(), null);
await tool('solid');
// クリックだけで箱をかき、かどを円弧にし、円の穴をあける
const crect = async (n, a, b, c, d) => { for (const [p, q] of [[[a, b], [c, b]], [[c, b], [c, d]], [[c, d], [a, d]], [[a, d], [a, b]]]) { await click(n, ...p); await click(n, ...q); } };
await crect('front', 3, 2, 15, 12); await crect('top', 3, 2, 15, 12); await crect('side', 2, 2, 12, 12);
await page.click('[data-make="object"][role="radio"]');
await shape('arc'); await click('side', 2, 7); await click('side', 2, 11); assert.deepEqual(await anchor(), ['side', 2, 7]); await click('side', 7, 12);
assert.deepEqual((await curves('side')).map((e) => [e.k, e.c]), [['arc', 1]]);
await click('side', 3.46, 10.54); assert.equal((await curves('side'))[0].c, 0); await click('side', 5.54, 8.46); assert.equal((await curves('side'))[0].c, 1);
await shape('circle'); await click('front', 9, 6); await click('front', 11, 6);
await page.click('#btnBuild'); await page.waitForTimeout(700);
s = await st(); assert.ok(s.ok, JSON.stringify(s));
assert.ok(Math.abs(s.vol / 1e3 - (12 * (75 + Math.PI * 25 / 4) - Math.PI * 4 * 10)) < 8, String(s.vol));
// 曲線: 点を順にクリックし、最後の点をもう1回
await shape('free'); for (const q of [[20, 4], [23, 8], [27, 6], [30, 9]]) await click('front', ...q);
await page.screenshot({ path: path.join(out, 'h-spline.png') });
await click('front', 30, 9); assert.equal((await curves('front')).length, 2);
for (const q of [[20, 12], [23, 14], [26, 12]]) await click('front', ...q); await page.keyboard.press('Enter'); assert.equal((await curves('front')).length, 3);
await click('front', 20, 16); await click('front', 22, 17); await page.keyboard.press('Escape'); assert.equal((await curves('front')).length, 3);
// 消しゴム: まじわる所まで、まとめて消える
await tool('erase'); await click('front', 23, 8); await click('front', 23, 14); assert.equal((await curves('front')).length, 1);
await click('front', 8.5, 12); assert.equal((await count())[0], 12 + 10 + 10 + 1);
await page.click('#btnUndo'); assert.equal((await count())[0], 44 + 1);

step('かどをかき直すと前の線と入れかわり、二重のままの図面は知らせる');
await page.selectOption('#sampleSelect', 'round-shelf'); await page.waitForTimeout(400);
await tool('solid'); await shape('slant'); await click('side', 2, 18); await click('side', 7, 24); await page.waitForTimeout(500);
assert.deepEqual((await curves('side')).map((e) => e.k), ['line']); assert.ok((await st()).ok);
assert.match(await page.innerText('#toast'), /入れかえました/);
await app(() => { const e = window.__app.editor(), d = e.getDrawing(); d.side.curves.push({ k: 'arc', u1: 2, v1: 13, u2: 10, v2: 24, c: 1, t: 1 }); e.setDrawing(d); window.__app.run(); });
await page.waitForTimeout(500);
s = await st(); assert.deepEqual([s.ok, s.codes], [false, ['CURVE_DOUBLE']]);
await page.screenshot({ path: path.join(out, 'i-double.png') });
await tool('erase'); await click('side', 2.35, 15.6); await page.waitForTimeout(500); assert.ok((await st()).ok, 'いらないほうを消すと立体になる');

step('穴をあける板を、チェックでえらぶ');
await tool('solid'); await shape('circle'); await click('side', 10, 14); await click('side', 13, 14); await page.waitForTimeout(600);
assert.match(await page.innerText('#holeRows'), /右側面図の穴\s*右の板\s*左の板/);
const checks = () => app(() => [...document.querySelectorAll('#holeRows input')].map((c) => c.checked));
const holed = () => app(() => window.__app.state.shown.trims.find((t) => t.mode === 'hole').parts.length);
assert.deepEqual(await checks(), [true, false]);
await page.check('#hole-0-1'); await page.waitForTimeout(600);
assert.deepEqual([await checks(), await holed()], [[true, true], 2]);
await page.screenshot({ path: path.join(out, 'j-holes.png') });
await page.reload(); await page.waitForFunction(() => window.__app && window.__app.viewer() && window.__app.viewer().parts.length); assert.deepEqual(await checks(), [true, true]);
await page.uncheck('#hole-0-0'); await page.waitForTimeout(600); assert.deepEqual([await checks(), await holed()], [[false, true], 1]);
assert.equal((await page.innerText('#parts')).match(/220 × 150 × 12/g).length, 2, '穴のある板とない板は、別の部品');
await page.click('#hole-0-1'); await page.waitForTimeout(400); assert.deepEqual(await checks(), [false, true], '全部は外せない');
await page.click('#btnUndo'); await page.waitForTimeout(600); assert.deepEqual(await checks(), [true, true]);

step('左右でちがう穴: 手前は実線、奥はかくれ線。重なっていてもよい');
await tool('erase'); await click('side', 13, 14); await tool('solid'); await shape('free');
for (const q of [[5, 13], [10, 16], [15, 13], [10, 11], [5, 13]]) await click('side', ...q);
await tool('dash'); await shape('circle'); await click('side', 10, 13); await click('side', 14, 13); await page.waitForTimeout(700);
s = await st(); assert.ok(s.ok, JSON.stringify(s));
assert.deepEqual((await curves('side')).map((e) => [e.k, e.t]).slice(-2), [['free', 1], ['circle', 2]]);
assert.deepEqual(await checks(), [true, false, false, true]);
await page.screenshot({ path: path.join(out, 'k-two-holes.png') });

step('せまい画面でも、はみ出さない');
await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
assert.ok(await app(() => document.documentElement.scrollWidth <= innerWidth));
await page.screenshot({ path: path.join(out, 'f-phone.png') });
assert.deepEqual(problems, []);
await browser.close();
console.log(`OK（${out}）`);
