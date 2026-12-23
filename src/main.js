// アプリ全体の流れ（画面のボタンと、図面・読み取り・点検・3D表示をつなぐ）

import { TEMPLATES, getTemplate, SCALES, BOARD_MM, DEFAULT_SETTINGS, paperName } from './sheet/templates.js';
import { sheetSvg, infoItems } from './sheet/layout.js';
import { buildPdf, deflateRgb } from './sheet/pdf.js';
import { readSheet } from './reader/reader.js';
import { make, isObject } from './core/make.js';
import { loadKernel, kernel } from './core/kernel.js';
import { shapeMeshes, boardMeshes, finish } from './core/solid.js';
import { moveCurve } from './core/curves.js';
import { buildMeshes, stlBinary } from './core/mesh.js';
import { buildRuler, partSize, emptyDims } from './core/ruler.js';
import { emptyDrawing, drawingIsEmpty, pasteView, serializeDrawing, deserializeDrawing } from './core/drawing.js';
import { bounds } from './core/extract.js';
import { makeView, VIEW_NAMES } from './core/model.js';
import { SAMPLES, makeSample, sampleDims } from './core/samples.js';
import { SheetEditor } from './ui/editor.js';
import { saveFile, inArtifact, warmUpSave } from './ui/save.js';

const $ = (id) => document.getElementById(id);
const STORE_KEY = 'seizu3d.v2';
const WOOD = ['#e2bd8a', '#d3a56c', '#ecd3a8', '#c99657', '#e8c796', '#d8b27c', '#f0dcb8', '#bf8a4c'];

const state = {
  settings: { ...DEFAULT_SETTINGS },
  result: null, // analyze() の結果（まだ点検していなければ null）
  shown: null, // いま表示している立体（result.model か、ほかの形）
  alt: 0,
  dims: emptyDims(), // 生徒が入れた寸法の数字
  ruler: null, // マス → mm の読みかえ（ruler.js）
  meshes: null,
  sample: null, // 見本を開いたままなら、その id
  focus: -1,
  paint: { base: '', faces: [] }, // 造形物の色。faces: [{ c: 面の中心（全体を1とした位置）, n: 向き, color }]
  color: '#e4572e', // いまえらんでいる色
};
const CLAY = '#e9e4da'; // 造形物の、はじめの色
const PALETTE = [['#e4572e', '赤'], ['#f39c34', 'オレンジ'], ['#f7d046', '黄'], ['#5fb35f', '緑'], ['#2ba6a6', '青緑'], ['#3f7fd6', '青'], ['#8b63c7', 'むらさき'], ['#ec84a9', 'ピンク'], ['#9b6b43', '茶'], ['#ffffff', '白'], ['#9aa3ab', '灰'], ['#2f353b', '黒']];

let editor = null;
let viewer = null;
let Viewer3D = null;
let timer = 0;

// ---------- 小さな道具 ----------

let toastTimer = 0;
function toast(message, kind = '') {
  const el = $('toast');
  el.textContent = message;
  el.className = `toast ${kind}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'error' ? 9000 : 5200);
}

function busy(text) {
  $('busyText').textContent = text || '';
  $('busy').hidden = !text;
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

function stamp() {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

// おぼえておくもの:
//   設定（用紙・1マスの大きさ・板の厚さなど）… 端末におぼえる。次に開いたときも同じ設定になる。
//   図面と、入れた寸法 … 同じタブを開いている間だけおぼえる（まちがえて再読みこみしても消えない）。
//     新しく開いたときは、前に使った人の図面が残らないように、見本から始まる。
function persist() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify({ settings: state.settings })); } catch { /* 保存できなくても動く */ }
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify({ sample: state.sample, dims: state.dims, paint: state.paint, drawing: serializeDrawing(editor.getDrawing()) }));
  } catch { /* 保存できなくても動く */ }
}

/** もどり値: { settings（なければ null）, work: { drawing, sample, dims }（このタブでかいていた図面。なければ null） } */
function restore() {
  let settings = null, work = null;
  try {
    const o = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    const s = o && { ...state.settings, ...o.settings };
    if (s && TEMPLATES.some((t) => t.id === s.template) && SCALES.includes(s.scaleMm) && BOARD_MM.includes(s.boardMm)) {
      if (s.hiddenLines !== 'all') s.hiddenLines = 'needed';
      settings = s;
    }
  } catch { /* こわれていたら、はじめの設定で */ }
  try {
    const o = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
    if (o) {
      const tpl = getTemplate((settings || state.settings).template);
      const d = deserializeDrawing(o.drawing);
      if (VIEW_NAMES.every((n) => d[n].nu === tpl.sizes[n].cols && d[n].nv === tpl.sizes[n].rows)) {
        const dims = emptyDims();
        for (const a of ['x', 'y', 'z']) if (o.dims && o.dims[a]) dims[a] = { total: o.dims[a].total ?? null, cells: o.dims[a].cells, pins: { ...(o.dims[a].pins || {}) } };
        const hex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
        const paint = { base: '', faces: [] };
        if (o.paint && hex(o.paint.base)) paint.base = o.paint.base;
        if (o.paint && Array.isArray(o.paint.faces)) paint.faces = o.paint.faces.filter((f) => f && hex(f.color) && [f.c, f.n].every((a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite)));
        work = { drawing: d, sample: o.sample || null, dims, paint };
      }
    }
  } catch { /* こわれていたら、見本から */ }
  return { settings, work };
}

// ---------- 設定 ----------

function fillSelects() {
  for (const el of document.querySelectorAll('[data-setting="template"]')) el.innerHTML = TEMPLATES.map((t) => `<option value="${t.id}">${el.id === 'setTemplate' ? t.name : `${t.name}（${t.hint}）`}</option>`).join('');
  for (const el of document.querySelectorAll('[data-setting="scaleMm"]')) el.innerHTML = SCALES.map((v) => `<option value="${v}">${v}</option>`).join('');
  for (const el of document.querySelectorAll('[data-setting="boardMm"]')) el.innerHTML = BOARD_MM.map((v) => `<option value="${v}">${v}</option>`).join('');
  for (const el of document.querySelectorAll('[data-setting="thickness"]')) el.innerHTML = [1, 2, 3, 4].map((v) => `<option value="${v}">${v}</option>`).join('');
  $('sampleSelect').innerHTML = '<option value="">見本をひらく…</option>' + [['board', '板材の作品'], ['object', '造形物']].map(([k, label]) => `<optgroup label="${label}">${SAMPLES.filter((s) => (s.object ? 'object' : 'board') === k).map((s) => `<option value="${s.id}">${s.name}</option>`).join('')}</optgroup>`).join('');
  $('swatches').innerHTML = PALETTE.map(([c, name]) => `<button type="button" class="swatch" role="radio" data-color="${c}" aria-label="${name}" title="${name}" style="background:${c}"></button>`).join('');
}

function showSettings() {
  const s = state.settings;
  for (const el of document.querySelectorAll('[data-setting]')) {
    const key = el.dataset.setting;
    if (el.type === 'checkbox') el.checked = !!s[key]; else el.value = String(s[key]);
  }
  const kind = isObject(s) ? 'object' : 'board';
  $('app').dataset.make = kind; $('dlgSheet').dataset.make = kind; $('dlgMake').value = kind;
  for (const b of document.querySelectorAll('[data-make][role="radio"]')) b.setAttribute('aria-checked', String(b.dataset.make === kind));
  for (const el of document.querySelectorAll('[data-derived="thick"]')) el.textContent = `（${s.thickness}マスでかく）`;
  const tpl = getTemplate(s.template);
  if (editor) editor.setInfo(infoItems(tpl, s));
  $('dlgSize').textContent = `${paperName(tpl)}の用紙です。かける大きさ: はば ${tpl.sizes.front.cols}・高さ ${tpl.sizes.front.rows}・奥行き ${tpl.sizes.top.rows} マスまで（1マス${s.scaleMm}mmなら、およそ ${tpl.sizes.front.cols * s.scaleMm}×${tpl.sizes.front.rows * s.scaleMm}×${tpl.sizes.top.rows * s.scaleMm} mm まで）`;
  if ($('dlgSheet').open) showPreview();
}

function onSetting(el) {
  const key = el.dataset.setting;
  let value = el.type === 'checkbox' ? el.checked : el.value;
  if (key === 'template' || key === 'scaleMm' || key === 'thickness' || key === 'boardMm') value = Number(value);
  if (state.settings[key] === value) return;
  if (key === 'template') { changeTemplate(value); return; }
  state.settings[key] = value;
  showSettings();
  // 見本を開いたままなら、かくれ線のかき方に合わせて見本もかきかえる
  if (key === 'hiddenLines' && state.sample) {
    const d = makeSample(state.sample, getTemplate(state.settings.template).sizes, state.settings);
    if (d) editor.setDrawing(d);
  }
  persist();
  if (key !== 'gridTone' && state.result) run();
}

/** つくるもの（板材の作品 / 造形物）を変える */
function setMake(kind) {
  if (isObject(state.settings) === (kind === 'object')) return;
  state.settings.boardCheck = kind !== 'object';
  state.dims = emptyDims();
  if (kind !== 'object' && state.sample) state.dims = sampleDims(state.sample, getTemplate(state.settings.template).sizes) || emptyDims();
  showSettings();
  persist();
  if (state.result) run();
}

/** 用紙の種類を変える。かいてある図は、入るならそのままうつす */
function changeTemplate(id) {
  const tpl = getTemplate(id);
  const old = editor.getDrawing();
  const next = emptyDrawing(tpl.sizes);
  let kept = true;
  if (state.sample) {
    const d = makeSample(state.sample, tpl.sizes, state.settings);
    if (d) for (const n of VIEW_NAMES) next[n] = d[n];
    state.dims = sampleDims(state.sample, tpl.sizes) || emptyDims();
  } else if (!drawingIsEmpty(old)) {
    const bb = Object.fromEntries(VIEW_NAMES.map((n) => [n, bounds(old[n])]));
    const moved = {};
    for (const n of VIEW_NAMES) {
      const b = bb[n];
      if (!b) continue;
      const w = b.u1 - b.u0, h = b.v1 - b.v0;
      if (w > next[n].nu || h > next[n].nv) { kept = false; break; }
      const part = makeView(w, h);
      for (let q = 0; q < h; q++) for (let c = 0; c <= w; c++) part.V[c + q * (w + 1)] = old[n].V[b.u0 + c + (b.v0 + q) * (old[n].nu + 1)];
      for (let c = 0; c <= h; c++) for (let p = 0; p < w; p++) part.H[p + c * w] = old[n].H[b.u0 + p + (b.v0 + c) * old[n].nu];
      for (const e of old[n].curves) part.curves.push(moveCurve(e, -b.u0, -b.v0));
      moved[n] = { part, u: Math.min(b.u0, next[n].nu - w), v: Math.min(b.v0, next[n].nv - h) };
    }
    if (kept) {
      // 正面図と平面図は左右を、正面図と右側面図は上下をそろえたままにする
      if (moved.front && moved.top) moved.top.u = moved.front.u = Math.min(moved.front.u, moved.top.u);
      if (moved.front && moved.side) moved.side.v = moved.front.v = Math.min(moved.front.v, moved.side.v);
      for (const n of VIEW_NAMES) if (moved[n]) pasteView(next[n], moved[n].part, moved[n].u, moved[n].v);
    }
  }
  editor.pushUndo();
  state.settings.template = id;
  editor.photo = null; editor.uncertain = null;
  editor.setTemplate(tpl);
  editor.setDrawing(next, { remember: false });
  if (!kept) toast('新しい用紙に入りきらないので、白紙にしました。「元に戻す」で前の図面にもどせます。');
  showSettings();
  afterEdit();
}

// ---------- 点検と立体 ----------

function run({ byButton = false } = {}) {
  clearTimeout(timer);
  if (!kernel() && !run.failed) {
    // 曲線のある形をつくる部品の用意ができるまで待つ（開いた直後だけ）
    loadKernel().catch((e) => { console.error(e); run.failed = true; }).then(() => run({ byButton }));
    return;
  }
  const keepView = !!state.meshes && !byButton;
  state.result = make(editor.getDrawing(), state.settings);
  state.alt = 0;
  state.focus = -1;
  showResult(keepView);
  if (byButton) {
    if (state.result.ok) toast('立体にできました。ドラッグで回して、図面どおりかたしかめましょう。');
    else $('stage').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function afterEdit() {
  persist();
  $('sampleTag').hidden = !state.sample;
  showHint();
  if (!state.result) return;
  clearTimeout(timer);
  timer = setTimeout(() => run(), 220);
}

async function ensureViewer() {
  if (viewer) return viewer;
  if (viewer === false) return null;
  try {
    if (!Viewer3D) ({ Viewer3D } = await import('./ui/viewer3d.js'));
    viewer = new Viewer3D($('view3d'));
  } catch (e) {
    viewer = false;
    console.error(e);
    return null;
  }
  return viewer;
}

async function showResult(keepView) {
  const r = state.result;
  const ok = !!(r && r.ok);
  const status = $('status');
  status.hidden = !r;
  $('empty').hidden = !!r;
  $('feedback').hidden = !r || ok;
  $('view3d').hidden = !ok;
  $('stageNote').hidden = !ok;
  for (const id of ['resultTools', 'saveRow', 'parts', 'dims']) $(id).hidden = !ok;
  const object = isObject(state.settings);
  $('paint').hidden = !ok || !object;
  $('holes').hidden = true;
  $('stage').classList.toggle('painting', ok && object);
  $('kind').hidden = !ok;
  $('kind').className = `kind${object ? ' object' : ''}`;
  $('saveNote').textContent = `${object ? 'STL: 3Dプリンタ用（形だけ・色は入りません・単位mm）　GLB: ぬった色のついた3Dモデル' : 'STL: 3Dプリンタ用（全体が1つの形・単位mm）　GLB: 板ごとに分かれた色つきの3Dモデル'}${inArtifact() ? '　※この画面では ZIP に入れて保存されます。' : ''}`;
  $('kind').textContent = object ? '造形物' : '板材の作品';
  $('stageNote').textContent = object ? 'ドラッグで回す ／ 面をおすと色がつく ／ ホイール・ピンチで拡大' : 'ドラッグで回す ／ ホイール・ピンチで拡大';
  $('altLine').hidden = true;
  $('warnLine').hidden = true;
  $('readNote').hidden = true;
  if (!ok) { state.ruler = null; editor.setDimInfo(null); editor.setSupplement(null); }
  if (!r) { editor.setIssues([]); showHint(); return; }

  if (!ok) {
    status.className = 'status ng';
    status.textContent = `直すところ ${r.issues.length}`;
    state.shown = null; state.meshes = null;
    editor.setIssues(r.issues, state.focus);
    showHint();
    const fb = $('feedback');
    fb.innerHTML = '';
    const lead = document.createElement('p');
    lead.className = 'fb-lead';
    lead.innerHTML = 'まだ立体にできません。図面の<em>赤いところ</em>を直しましょう。';
    const list = document.createElement('ol');
    list.className = 'fb-list';
    r.issues.forEach((issue, n) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fb-item';
      b.setAttribute('aria-pressed', String(state.focus === n));
      const num = document.createElement('span'); num.className = 'fb-num'; num.textContent = String(n + 1);
      const body = document.createElement('span'); body.className = 'fb-body';
      const t = document.createElement('b'); t.textContent = issue.title;
      const x = document.createElement('span'); x.textContent = issue.text;
      body.append(t, x); b.append(num, body); li.append(b); list.append(li);
      b.addEventListener('click', () => {
        state.focus = state.focus === n ? -1 : n;
        editor.setIssues(r.issues, state.focus);
        list.querySelectorAll('.fb-item').forEach((el, i) => el.setAttribute('aria-pressed', String(state.focus === i)));
        if (state.focus >= 0) $('sheetWrap').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    });
    const foot = document.createElement('p');
    foot.className = 'fb-foot';
    foot.textContent = r.issues.length > 1 ? 'コメントをおすと、図面のその場所だけが赤くなります。直すと、ここの表示も変わります。' : '図面を直すと、ここの表示も変わります。';
    fb.append(lead, list, foot);
    if (viewer) viewer.clear();
    return;
  }

  status.className = 'status ok';
  status.textContent = r.issues.length && object ? '立体にできました（たしかめる所あり）' : '立体にできました';
  const all = [r.model, ...(r.alternatives || [])];
  state.shown = all[state.alt] || r.model;
  editor.setSupplement(state.shown.supplement || null);
  showHint();
  // かくれ線を「必要なものだけ」で読んだときの注意
  if (state.settings.hiddenLines !== 'all') {
    const added = state.shown.supplement ? Object.values(state.shown.supplement).reduce((k, a) => k + a.length, 0) : 0;
    $('readNote').hidden = false;
    $('readNote').textContent = object ? '図面にかいていないことは、読み取れません。へこみや、つきぬけていない穴は、深さが分かるように、ほかの図にかくれ線でかきましょう。' : `${added ? '図面の緑の破線は、アプリがおぎなったかくれ線です。' : ''}線のない所は「何もない」と読んでいます。ほかの板にかくれた板があるときは、かくれ線でかきたしましょう。`;
  }
  try { measure(); } catch (e) {
    console.error(e);
    status.className = 'status ng'; status.textContent = '立体をつくれませんでした';
    for (const id of ['resultTools', 'saveRow', 'parts', 'dims', 'paint', 'kind', 'view3d', 'stageNote', 'readNote']) $(id).hidden = true;
    $('empty').hidden = false;
    $('empty').firstElementChild.innerHTML = '<b>この図面の立体をつくれませんでした</b>曲線がほかの線と重なりすぎていないか、たしかめてください。';
    state.meshes = null;
    return;
  }
  editor.setIssues(r.issues.filter((i) => i.level === 'warn'));
  showHoles();
  const warn = r.issues.filter((i) => i.level === 'warn');
  if (warn.length) { $('warnLine').hidden = false; $('warnLine').textContent = `${warn[0].title}。${warn[0].text}`; }
  if (all.length > 1) {
    const al = $('altLine');
    al.hidden = false;
    al.innerHTML = '';
    const s = document.createElement('span');
    s.textContent = `この図面からは、ほかの形も考えられます（${state.alt + 1} / ${all.length}）。`;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn'; b.textContent = 'ほかの形を見る';
    b.addEventListener('click', () => { state.alt = (state.alt + 1) % all.length; showResult(true); });
    al.append(s, b);
  }
  const v = await ensureViewer();
  if (!v) {
    $('view3d').hidden = true;
    $('empty').hidden = false;
    $('empty').firstElementChild.innerHTML = '<b>3Dを表示できません</b>このブラウザやパソコンでは3D表示（WebGL）が使えません。STL・GLBの保存はできます。';
    return;
  }
  if (state.result !== r) return;
  v.resize();
  v.onFace = paintFace;
  v.setModel(state.meshes, { keepView, colors: faceColors() });
  v.setExplode(isObject(state.settings) ? 0 : $('explode').value / 100);
}

/**
 * 寸法を決め直す: マス → mm の読みかえをつくり、立体・部品表・寸法らん・図の寸法を新しくする。
 * 図面の線が変わって、数字を入れた区間がなくなっていたら、その数字はすてる。
 */
function measure() {
  const m = state.shown;
  let ruler = buildRuler(m, state.settings, state.dims);
  let changed = false;
  for (const a of ['x', 'y', 'z']) {
    const d = state.dims[a], axis = ruler.axes[a];
    const keys = new Set(axis.intervals.filter((s) => s.kind === 'free').map((s) => s.key));
    for (const k of Object.keys(d.pins)) if (!keys.has(k)) { delete d.pins[k]; changed = true; }
    if (d.total !== null && d.cells !== undefined && d.cells !== axis.cells) { d.total = null; changed = true; }
    // 全体の大きさと中の数字が合わないときは、全体を足し算で決め直す
    if (axis.conflict) { d.total = null; changed = true; }
  }
  if (changed) ruler = buildRuler(m, state.settings, state.dims);
  state.ruler = ruler;
  if (m.object) {
    if (m.shape) state.meshes = shapeMeshes(m.shape, ['x', 'y', 'z'].map((a) => ruler.axes[a].total / ruler.axes[a].cells));
    else {
      // たて・よこの線だけの造形物: 部品に分けず、1つのかたまりにする
      const g = buildMeshes(m.grid, ruler.coords), one = finish(g.shell.positions);
      state.meshes = { parts: [{ id: 1, ...one }], shell: one, size: g.size, volume: volumeOf(one.positions) };
    }
  } else state.meshes = m.trims && m.trims.length ? boardMeshes(m.grid, ruler.coords, m.trims) : buildMeshes(m.grid, ruler.coords);
  editor.setDimInfo({ origin: m.origin, cells: { x: m.W, y: m.D, z: m.H }, totals: { x: ruler.axes.x.total, y: ruler.axes.y.total, z: ruler.axes.z.total } });
  showParts();
  showDims();
}

function volumeOf(p) {
  let v = 0;
  for (let i = 0; i < p.length; i += 9) v += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) + p[i + 1] * (p[i + 5] * p[i + 6] - p[i + 3] * p[i + 8]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
  return v;
}

// ---------- 造形物の色 ----------

/** 面のまとまりの場所を、全体の大きさを1とした位置であらわす（大きさを変えても、同じ面に色がのこる） */
function faceSpot(g) { return { c: g.c.map((v, a) => v / (state.meshes.size[a] || 1)), n: g.n.slice() }; }

/** 面のまとまりごとの色。板材の作品なら null */
function faceColors() {
  const p = state.meshes && state.meshes.parts[0];
  if (!isObject(state.settings) || !p || !p.groups) return null;
  const out = p.groups.map(() => state.paint.base || CLAY);
  const spots = p.groups.map(faceSpot), best = p.groups.map(() => 0.06);
  // ぬった面と、いちばん近い（向きも同じ）面に色をつける
  for (const f of state.paint.faces) {
    let k = -1, kd = 0.06;
    spots.forEach((s, i) => {
      const d = Math.hypot(...s.c.map((v, a) => v - f.c[a])) + 0.1 * Math.hypot(...s.n.map((v, a) => v - f.n[a]));
      if (d < kd) { kd = d; k = i; }
    });
    if (k >= 0 && kd <= best[k]) { best[k] = kd; out[k] = f.color; }
  }
  return out;
}

function repaint() { if (viewer) viewer.paint(faceColors()); persist(); }

function paintFace(g) {
  if (!isObject(state.settings)) return;
  const spot = faceSpot(state.meshes.parts[0].groups[g]);
  state.paint.faces = state.paint.faces.filter((f) => Math.hypot(...f.c.map((v, a) => v - spot.c[a])) + 0.1 * Math.hypot(...f.n.map((v, a) => v - spot.n[a])) > 0.02);
  state.paint.faces.push({ ...spot, color: state.color });
  repaint();
}

function chooseColor(c) {
  state.color = c;
  for (const b of $('swatches').children) b.setAttribute('aria-checked', String(b.dataset.color === c));
}

const mmText = (v) => String(Math.round(v * 10) / 10);

/** 穴ごとに、どの板にあけるかをえらぶチェックらん（重なって見える板が2枚以上あるときだけ） */
function showHoles() {
  const m = state.shown, holes = ((m && m.trims) || []).filter((t) => t.mode === 'hole' && t.through.length > 1);
  editor.setCurveFocus(null);
  $('holes').hidden = !holes.length;
  const WORD = { front: ['手前', '奥'], top: ['上', '下'], side: ['右', '左'] };
  const VIEW = { front: '正面図', top: '平面図', side: '右側面図' };
  const box = $('holeRows'), had = document.activeElement && document.activeElement.id;
  box.innerHTML = '';
  holes.forEach((t, n) => {
    const row = document.createElement('div');
    row.className = 'hole-row'; row.setAttribute('role', 'group');
    const name = document.createElement('span');
    name.className = 'hole-name';
    name.textContent = `${VIEW[t.view]}の穴${holes.filter((q) => q.view === t.view).length > 1 ? `（${holes.slice(0, n + 1).filter((q) => q.view === t.view).length}つめ・${t.dash ? 'かくれ線' : '実線'}）` : ''}`;
    row.setAttribute('aria-label', name.textContent);
    row.append(name);
    const boxes = t.through.map((id, i) => {
      const [near, far] = WORD[t.view], last = t.through.length - 1;
      const label = document.createElement('label'), c = document.createElement('input');
      c.type = 'checkbox'; c.id = `hole-${n}-${i}`; c.checked = t.parts.includes(id);
      label.append(c, i === 0 ? `${near}の板` : i === last ? `${far}の板` : `${near}から${i + 1}枚目`);
      row.append(label);
      return c;
    });
    for (const c of boxes) c.addEventListener('change', () => {
      const h = boxes.reduce((a, q, i) => a + (q.checked ? 1 << i : 0), 0);
      if (!h) { c.checked = true; toast('穴は、どれか1枚にはあけます。穴がいらないときは、図面の線を消しゴムで消してください。'); return; }
      editor.setHoleBoards(t.view, t.src, h);
    });
    const glow = () => editor.setCurveFocus({ view: t.view, list: t.src });
    row.addEventListener('mouseenter', glow); row.addEventListener('focusin', glow);
    row.addEventListener('mouseleave', () => editor.setCurveFocus(null)); row.addEventListener('focusout', () => editor.setCurveFocus(null));
    box.append(row);
  });
  if (had && had.startsWith('hole-') && $(had)) $(had).focus({ preventScroll: true });
}

function showParts() {
  const m = state.shown, ruler = state.ruler;
  const el = $('parts');
  if (m.object) {
    const [w, d, h] = ruler.size, cm3 = state.meshes.volume / 1000;
    el.innerHTML = `<p class="dims-line"><b>大きさ</b>　はば ${mmText(w)} × 奥行き ${mmText(d)} × 高さ ${mmText(h)} mm　<b>体積</b>　およそ ${cm3 >= 10 ? Math.round(cm3).toLocaleString('ja-JP') : cm3.toFixed(1)} cm³</p>${state.meshes.pieces > 1 ? `<p class="dims-line">はなれた部分が ${state.meshes.pieces} つあります。</p>` : ''}`;
    return;
  }
  const curved = state.meshes.changed || new Set();
  const groups = new Map();
  m.parts.forEach((p, n) => {
    const size = partSize(p, ruler);
    let dims;
    if (p.isBoard) {
      const others = [0, 1, 2].filter((a) => a !== p.axis).map((a) => size[a]).sort((a, b) => b - a);
      dims = [...others, size[p.axis]];
    } else dims = [...size].sort((a, b) => b - a);
    const trims = curved.has(p.id) ? m.trims.map((t, i) => [t, i]).filter(([t]) => !t.parts || t.parts.includes(p.id)) : [];
    const hole = trims.filter(([t]) => t.mode === 'hole').map(([, i]) => i); // あいている穴
    const cut = curved.has(p.id) && trims.length > hole.length, key = `${dims.join('x')}:${p.rect ? 1 : 0}:${cut ? 1 : 0}:${hole.join()}`;
    if (!groups.has(key)) groups.set(key, { dims, rect: p.rect, cut, hole: hole.length, list: [] });
    groups.get(key).list.push(n);
  });
  const rows = [...groups.values()].map((g) => {
    const sw = g.list.map((n) => `<i class="sw" style="background:${WOOD[n % WOOD.length]}"></i>`).join('');
    return `<tr><td>${sw}</td><td class="num">${g.dims.map(mmText).join(' × ')}</td><td class="num">${g.list.length}</td><td>${[g.rect ? '' : '切り欠きあり', g.cut ? 'ふちに曲線・ななめの加工' : '', g.hole ? `穴 ${g.hole} つ` : ''].filter(Boolean).join('、')}</td></tr>`;
  }).join('');
  el.innerHTML = `<p class="dims-line"><b>部品表</b>　全体の大きさは はば ${mmText(ruler.size[0])} × 奥行き ${mmText(ruler.size[1])} × 高さ ${mmText(ruler.size[2])} mm</p>
    <div class="parts-scroll"><table><thead><tr><th>色</th><th class="num">長さ × はば × 厚さ (mm)</th><th class="num">枚数</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// ---------- 寸法らん ----------

const AXIS_LABEL = { x: ['はば', '左から右へ'], z: ['高さ', '下から上へ'], y: ['奥行き', '手前から奥へ'] };
let dimSignature = '';

/** 寸法のたし算（例: 12 ＋ 276 ＋ 12 ＝ 300）を、はば・高さ・奥行きごとにならべる */
function showDims() {
  const ruler = state.ruler, box = $('dimRows');
  const sig = ['x', 'z', 'y'].map((a) => ruler.axes[a].intervals.map((s) => `${s.key}${s.kind[0]}`).join(',')).join('|') + (state.shown.object ? 'o' : '');
  if (sig !== dimSignature) {
    // 区間のならびが変わったときだけ作り直す（数字を入れているとちゅうで入力らんが消えないように）
    dimSignature = sig;
    box.innerHTML = '';
    for (const a of ['x', 'z', 'y']) {
      const axis = ruler.axes[a];
      const row = document.createElement('div');
      row.className = 'dim-row';
      row.dataset.axis = a;
      const name = document.createElement('span');
      name.className = 'dim-name';
      name.innerHTML = `${AXIS_LABEL[a][0]}<small>${AXIS_LABEL[a][1]}</small>`;
      const chain = document.createElement('div');
      chain.className = 'dim-chain';
      const op = (t) => { const o = document.createElement('span'); o.className = 'op'; o.textContent = t; chain.append(o); };
      const single = state.shown.object && axis.intervals.length === 1; // 造形物で区切りがないときは、全体の大きさだけ
      if (!single) axis.intervals.forEach((s, i) => {
        if (i) op('＋');
        let el;
        if (s.kind === 'board') { el = document.createElement('span'); el.className = 'dim-board'; el.title = '板の厚さ'; }
        else {
          el = document.createElement('input');
          el.type = 'number'; el.inputMode = 'decimal'; el.min = '1'; el.max = '5000'; el.step = '1';
          el.className = 'dim-in'; el.id = `dim-${a}-${s.key}`;
          el.setAttribute('aria-label', `${AXIS_LABEL[a][0]}の${i + 1}番目の長さ（mm）`);
        }
        el.dataset.key = s.key; el.dataset.u0 = s.u0; el.dataset.u1 = s.u1;
        chain.append(el);
      });
      if (!single) op('＝');
      const total = document.createElement('input');
      total.type = 'number'; total.inputMode = 'decimal'; total.min = '1'; total.max = '9000'; total.step = '1';
      total.className = 'dim-in total'; total.id = `dim-${a}-total`;
      total.dataset.total = '1'; total.dataset.u0 = 0; total.dataset.u1 = axis.cells;
      total.setAttribute('aria-label', `全体の${AXIS_LABEL[a][0]}（mm）`);
      const unit = document.createElement('span'); unit.className = 'op'; unit.textContent = 'mm';
      const reset = document.createElement('button');
      reset.type = 'button'; reset.className = 'dim-reset'; reset.textContent = '↺';
      reset.title = '入れた数字を消して、マスの数からの自動計算にもどす';
      reset.setAttribute('aria-label', `${AXIS_LABEL[a][0]}の数字を自動にもどす`);
      chain.append(total, unit, reset);
      row.append(name, chain);
      box.append(row);
    }
  }
  // 数字とようすを入れ直す
  for (const a of ['x', 'z', 'y']) {
    const axis = ruler.axes[a], d = state.dims[a];
    const row = box.querySelector(`.dim-row[data-axis="${a}"]`);
    const free = axis.intervals.filter((s) => s.kind === 'free');
    for (const s of axis.intervals) {
      const el = row.querySelector(`[data-key="${s.key}"]`);
      if (!el) continue;
      if (s.kind === 'board') el.textContent = mmText(s.mm);
      else { if (document.activeElement !== el) el.value = mmText(s.mm); el.classList.toggle('auto', !s.pinned); }
    }
    const total = row.querySelector('[data-total]');
    if (document.activeElement !== total) total.value = mmText(axis.total);
    total.classList.toggle('auto', !axis.totalPinned);
    total.readOnly = free.length === 0;
    row.querySelector('.dim-reset').hidden = !(axis.totalPinned || Object.keys(d.pins).length);
  }
}

function onDimChange(el) {
  const row = el.closest('.dim-row');
  if (!row || !state.ruler) return;
  const a = row.dataset.axis, d = state.dims[a], axis = state.ruler.axes[a];
  const raw = el.value.trim();
  const val = raw === '' ? null : Number(raw);
  if (val !== null && !(val >= 1 && val <= 9000)) {
    toast('1 から 9000 までの数字（mm）を入れてください。', 'error');
    el.value = '';
    showDims();
    return;
  }
  const free = axis.intervals.filter((s) => s.kind === 'free');
  if (el.dataset.total) {
    d.total = val; d.cells = axis.cells;
    // 自由に変えられる所がないときは、いちばん長い所を自動にもどして、そこで合わせる
    if (val !== null && free.length && free.every((s) => s.pinned)) {
      const big = free.reduce((m, s) => (s.mm > m.mm ? s : m), free[0]);
      delete d.pins[big.key];
    }
  } else {
    const key = el.dataset.key;
    if (val === null) delete d.pins[key]; else d.pins[key] = val;
    // 全部の所に数字が入ったら、全体は足し算で決まる
    if (free.every((s) => (s.key === key ? val !== null : s.pinned))) d.total = null;
    else if (d.total === null) d.cells = axis.cells;
  }
  const before = state.ruler.axes[a].total;
  measure();
  persist();
  refresh3D();
  const after = state.ruler.axes[a].total;
  if (!el.dataset.total && after !== before) toast(`全体の${AXIS_LABEL[a][0]}が ${mmText(after)} mm になりました。`);
}

async function refresh3D() {
  const v = await ensureViewer();
  if (!v || !state.meshes) return;
  v.setModel(state.meshes, { keepView: true, colors: faceColors() });
  v.setExplode(isObject(state.settings) ? 0 : $('explode').value / 100);
}

function showHint() {
  const hasPhoto = !!editor.photo;
  $('photoWrap').hidden = !hasPhoto;
  const unc = editor.uncertain ? Object.values(editor.uncertain).reduce((n, a) => n + a.length, 0) : 0;
  const sup = editor.supplement ? Object.values(editor.supplement).reduce((n, a) => n + a.length, 0) : 0;
  const ghost = !!(state.result && !state.result.ok && state.result.issues.some((i) => (i.marks || []).some((m) => m.ghost && m.ghost.length)));
  let html = '<span class="legend"><i></i>実線＝見える線</span><span class="legend"><i class="dash"></i>かくれ線＝見えない線</span>';
  if (hasPhoto) html = '<span class="legend"><i class="blue"></i>青い線＝読み取った線</span>' + (unc ? '<span class="legend"><i class="amber"></i>オレンジ＝実線か破線か、はっきりしない線</span>' : '');
  if (sup) html += '<span class="legend"><i class="green"></i>緑の破線＝アプリがおぎなったかくれ線</span>';
  if (ghost) html += '<span class="legend"><i class="ghost"></i>オレンジの破線＝考えられるかくれ線</span>';
  const picked = editor.anchor && (editor.shape === 'free'
    ? '<b class="picked">次の点をクリックして、曲線をのばします。</b>最後の点をもう1回おすか Enter でできあがり。<kbd>Esc</kbd> で取り消し。'
    : `<b class="picked">${editor.shape === 'circle' ? '円のふちになる点' : '終点'}をクリックしてください。</b><kbd>Esc</kbd>（または同じ点をもう1回）で、えらんだ点を取り消せます。`);
  const how = editor.tool === 'erase' ? '消したい線をクリックします（ほかの線とまじわる所まで消えます）。一部だけ消すときは、なぞって消します。' : picked || {
    straight: '始点と終点の交点を、順にクリックすると線がひけます。',
    slant: '始点と終点の交点を、順にクリックします。かどの上にひくと、かどが切り落とされます。',
    arc: '丸くしたい部分の、はじめと終わりの交点を順にクリックします。かどの2本の線は自動で消えます。円弧のまん中をクリックすると、ふくらむ向きが変わります。',
    circle: '円の中心、ふちの順にクリックします。',
    free: '通る点を順にクリックします。最後の点をもう1回おすか Enter で、なめらかな曲線になります。',
  }[editor.shape];
  $('guide').innerHTML = hasPhoto && editor.shape === 'straight' && !editor.anchor && editor.tool !== 'erase' ? `写真とちがうところは、上の道具で直せます。${how}` : how;
  $('guide').classList.toggle('on', !!editor.anchor);
  $('hint').innerHTML = html;
}

// ---------- 図面の読みこみ ----------

async function loadImage(blob) {
  if (!blob) return;
  if (blob.type && !blob.type.startsWith('image/')) { toast('画像ファイル（JPEG・PNG）をえらんでください。PDFは、画像にしてから読みこめます。', 'error'); return; }
  busy('図面を読み取っています…');
  await nextFrame();
  try {
    let bmp;
    try { bmp = await createImageBitmap(blob); } catch { toast('この画像は開けませんでした。JPEG か PNG の画像にしてください。', 'error'); return; }
    const k = Math.min(1, 2800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    const res = readSheet(ctx.getImageData(0, 0, c.width, c.height), { fallback: state.settings });
    if (!res.ok) { toast(res.message, 'error'); return; }

    const pc = document.createElement('canvas');
    pc.width = res.rectified.width; pc.height = res.rectified.height;
    pc.getContext('2d').putImageData(new ImageData(res.rectified.data, pc.width, pc.height), 0, 0);
    editor.pushUndo();
    state.settings = { ...state.settings, ...res.settings };
    state.sample = null;
    state.dims = emptyDims();
    state.paint = { base: '', faces: [] };
    editor.setTemplate(getTemplate(res.template));
    editor.photo = { canvas: pc, originMm: res.rectified.originMm, res: res.rectified.res };
    // 実線か破線かあやしい線。多すぎるとき（うすい線・小さい写真）は、1本ずつの印はやめて、まとめて知らせる
    let drawn = 0, doubtful = 0;
    for (const n of VIEW_NAMES) {
      for (const a of [res.drawing[n].V, res.drawing[n].H]) for (const t of a) if (t) drawn++;
      drawn += res.drawing[n].curves.length * 5;
      doubtful += res.uncertain[n].length;
    }
    const faint = drawn > 0 && doubtful > drawn * 0.25;
    editor.uncertain = faint ? null : res.uncertain;
    editor.setShowPhoto(true);
    $('photoToggle').checked = true;
    editor.setDrawing(res.drawing, { remember: false });
    showSettings();
    persist();
    $('sampleTag').hidden = true;
    showHint();
    run();

    const notes = [];
    if (res.warnings.includes('NO_LINES')) notes.push('線が見つかりませんでした。こいえんぴつで、方眼の線の上にかいてください。');
    else notes.push(state.result.ok ? '用紙を読み取って、立体にしました。' : '用紙を読み取りました。');
    if (res.curveCount) notes.push(`曲線・ななめ線を ${res.curveCount} 本読み取りました。写真と合っているか、たしかめてください。`);
    if (res.warnings.includes('CODE_UNREADABLE')) notes.push('左上の設定コードが読めなかったので、いまの画面の設定で読みました。');
    if (res.warnings.includes('LOW_RESOLUTION')) notes.push('写真が小さいので、読みまちがいがあるかもしれません。');
    else if (faint) notes.push('線がうすいか、写真がぼけているので、実線と破線を読みまちがえているかもしれません。写真と見くらべてください。');
    toast(notes.join(' '), res.warnings.includes('NO_LINES') ? 'error' : '');
  } catch (e) {
    console.error(e);
    toast('読み取りのとちゅうで問題がおきました。もう一度ためしてください。', 'error');
  } finally {
    busy('');
  }
}

// ---------- 用紙の出力 ----------

/** 用紙にはじめからかいておく図面（「白紙」なら null）。見本と同じ図面を、いまの用紙と設定に合わせてつくる */
function sheetFigure() {
  const id = $('dlgFigure').value;
  return id && !isObject(state.settings) ? makeSample(id, getTemplate(state.settings.template).sizes, state.settings) : null;
}

function currentSvg() {
  return sheetSvg(getTemplate(state.settings.template), state.settings, sheetFigure());
}

function showPreview() {
  $('sheetPreview').innerHTML = currentSvg();
  const svg = $('sheetPreview').querySelector('svg');
  if (svg) { svg.removeAttribute('width'); svg.removeAttribute('height'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', '方眼用紙の見本'); }
}

async function rasterSheet(dpi) {
  const tpl = getTemplate(state.settings.template);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(currentSvg())}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = Math.round((tpl.pageW / 25.4) * dpi); c.height = Math.round((tpl.pageH / 25.4) * dpi);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { canvas: c, tpl };
}

function sheetName(ext) {
  const tpl = getTemplate(state.settings.template);
  const figure = sheetFigure() ? '-kihon-hondana' : '';
  return `hougan-${paperName(tpl)}${tpl.landscape ? 'yoko' : 'tate'}${tpl.id}-${state.settings.scaleMm}mm${figure}.${ext}`;
}

function reportSave(r) {
  if (r.ok) toast(r.zipped ? `「${r.name}」に入れて保存しました（この画面では ZIP になります。開くと中にファイルがあります）。` : `「${r.name}」を保存しました。`);
  else if (r.reason === 'declined') toast('保存をやめました。');
  else toast('この画面では保存できませんでした。', 'error');
}

async function savePdf() {
  busy('PDFをつくっています…');
  await nextFrame();
  try {
    // A3 は画素数が多くなりすぎないように、少し粗くする
    const { canvas, tpl } = await rasterSheet(paperName(getTemplate(state.settings.template)) === 'A3' ? 240 : 300);
    const ctx = canvas.getContext('2d');
    const data = await deflateRgb(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    let image;
    if (data) image = { width: canvas.width, height: canvas.height, data, filter: 'FlateDecode' };
    else {
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.93));
      image = { width: canvas.width, height: canvas.height, data: new Uint8Array(await blob.arrayBuffer()), filter: 'DCTDecode' };
    }
    busy('');
    reportSave(await saveFile(sheetName('pdf'), new Blob([buildPdf(tpl.pageW, tpl.pageH, image)], { type: 'application/pdf' })));
  } catch (e) {
    console.error(e);
    toast('PDFをつくれませんでした。「画像（PNG）で保存」をためしてください。', 'error');
  } finally {
    busy('');
  }
}

async function savePng() {
  busy('画像をつくっています…');
  await nextFrame();
  try {
    const { canvas } = await rasterSheet(paperName(getTemplate(state.settings.template)) === 'A3' ? 150 : 200);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    busy('');
    reportSave(await saveFile(sheetName('png'), blob));
  } catch (e) {
    console.error(e);
    toast('画像をつくれませんでした。', 'error');
  } finally {
    busy('');
  }
}

function printSheet() {
  const tpl = getTemplate(state.settings.template);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><title>${sheetName('pdf')}</title><style>@page{size:${tpl.pageW}mm ${tpl.pageH}mm;margin:0}html,body{margin:0;padding:0}svg{display:block;width:${tpl.pageW}mm;height:${tpl.pageH}mm}</style></head><body>${currentSvg()}</body></html>`;
  frame.onload = () => {
    setTimeout(() => {
      frame.contentWindow.focus();
      frame.contentWindow.print();
      setTimeout(() => frame.remove(), 60000);
    }, 120);
  };
  document.body.appendChild(frame);
}

// ---------- 立体の保存 ----------

async function saveStl() {
  if (!state.meshes) return;
  const buf = stlBinary(state.meshes.shell.positions, state.meshes.shell.normals, '3D Creator (mm)');
  reportSave(await saveFile(`rittai-${stamp()}.stl`, new Blob([buf], { type: 'model/stl' })));
}

async function saveGlb() {
  if (!state.meshes) return;
  const v = await ensureViewer();
  if (!v) { toast('このブラウザではGLBをつくれません。STLで保存してください。', 'error'); return; }
  try {
    const buf = await v.exportGLB(state.meshes, faceColors());
    reportSave(await saveFile(`rittai-${stamp()}.glb`, new Blob([buf], { type: 'model/gltf-binary' })));
  } catch (e) {
    console.error(e);
    toast('GLBをつくれませんでした。', 'error');
  }
}

// ---------- 起動 ----------

function openSample(id) {
  const tpl = getTemplate(state.settings.template);
  const info = SAMPLES.find((s) => s.id === id);
  if (info) state.settings.boardCheck = !info.object;
  const d = makeSample(id, tpl.sizes, state.settings);
  if (!d) { toast('この見本は、いまの用紙には入りません。もっと大きい用紙をえらんでください。', 'error'); return; }
  state.paint = { base: '', faces: [] };
  showSettings();
  editor.photo = null; editor.uncertain = null;
  state.sample = id;
  state.dims = sampleDims(id, tpl.sizes) || emptyDims();
  editor.setDrawing(d);
  $('sampleTag').hidden = false;
  showHint();
  persist();
  run();
}

function syncButtons() {
  $('btnUndo').disabled = !editor.canUndo();
  $('btnRedo').disabled = !editor.canRedo();
  $('btnZoomOut').disabled = editor.zoom <= 1;
  $('btnZoomIn').disabled = editor.zoom >= 3;
  $('btnPan').hidden = editor.zoom <= 1;
  if (editor.zoom <= 1 && editor.tool === 'pan') editor.tool = 'solid';
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === editor.tool));
  for (const b of document.querySelectorAll('[data-shape]')) b.setAttribute('aria-pressed', String(b.dataset.shape === editor.shape));
}

function start() {
  // 文字のフォント（ネットにつながらないときは、パソコンのフォントで表示される）
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=BIZ+UDPGothic:wght@400;700&family=Klee+One:wght@600&family=Zen+Maru+Gothic:wght@700;900&display=swap';
  document.head.appendChild(link);
  // フォントがとどいたら、方眼用紙の文字をかき直す
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => { if (editor) editor.render(); });

  fillSelects();
  const { settings: savedSettings, work: saved } = restore();
  if (savedSettings) state.settings = savedSettings;
  if (saved) { state.sample = saved.sample; state.dims = saved.dims; state.paint = saved.paint; }
  editor = new SheetEditor($('sheet'), $('sheetWrap'), {
    onChange: (info) => {
      if (info && info.templateChanged) { state.settings.template = editor.tpl.id; showSettings(); }
      state.sample = null;
      afterEdit();
    },
    onState: () => { syncButtons(); if (editor) showHint(); },
    onNotice: (t) => toast(t),
  });
  const tpl = getTemplate(state.settings.template);
  editor.setTemplate(tpl);
  if (saved) editor.setDrawing(saved.drawing, { remember: false });
  else { state.sample = isObject(state.settings) ? SAMPLES.find((s) => s.object).id : SAMPLES[0].id; editor.setDrawing(makeSample(state.sample, tpl.sizes, state.settings), { remember: false }); }
  $('sampleTag').hidden = !state.sample;
  showSettings();
  showHint();
  syncButtons();
  if (!drawingIsEmpty(editor.getDrawing())) run();
  else showResult(false);

  // 設定
  document.addEventListener('change', (e) => { if (e.target.dataset && e.target.dataset.setting) onSetting(e.target); });
  for (const b of document.querySelectorAll('[data-make][role="radio"]')) b.addEventListener('click', () => setMake(b.dataset.make));
  $('dlgMake').addEventListener('change', (e) => setMake(e.target.value));

  // 色ぬり
  chooseColor(state.color);
  $('swatches').addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) chooseColor(b.dataset.color); });
  $('paintPick').addEventListener('input', (e) => chooseColor(e.target.value));
  $('paintPick').addEventListener('click', (e) => chooseColor(e.target.value));
  $('paintAll').addEventListener('click', () => { state.paint = { base: state.color, faces: [] }; repaint(); });
  $('paintReset').addEventListener('click', () => { state.paint = { base: '', faces: [] }; repaint(); });

  // 道具
  $('tools').addEventListener('click', (e) => { const b = e.target.closest('[data-tool]'); if (b) editor.setTool(b.dataset.tool); });
  $('shapes').addEventListener('click', (e) => { const b = e.target.closest('[data-shape]'); if (b) { editor.setShape(b.dataset.shape); showHint(); } });
  $('btnPan').addEventListener('click', () => editor.setTool(editor.tool === 'pan' ? 'solid' : 'pan'));
  $('btnUndo').addEventListener('click', () => editor.undo());
  $('btnRedo').addEventListener('click', () => editor.redo());
  $('btnZoomIn').addEventListener('click', () => editor.setZoom(editor.zoom + 0.5));
  $('btnZoomOut').addEventListener('click', () => editor.setZoom(editor.zoom - 0.5));
  $('photoToggle').addEventListener('change', (e) => editor.setShowPhoto(e.target.checked));
  $('btnClear').addEventListener('click', () => {
    if (drawingIsEmpty(editor.getDrawing())) return;
    editor.photo = null; editor.uncertain = null;
    state.sample = null;
    state.dims = emptyDims();
    state.paint = { base: '', faces: [] };
    editor.setDrawing(emptyDrawing(getTemplate(state.settings.template).sizes));
    state.result = null;
    showResult(false);
    afterEdit();
    toast('白紙にしました。「元に戻す」で前の図面にもどせます。');
  });
  $('sampleSelect').addEventListener('change', (e) => { if (e.target.value) openSample(e.target.value); e.target.value = ''; });
  document.addEventListener('keydown', (e) => {
    // Esc: えらんだ点の取り消し。Enter: 曲線のしあげ（どこを選んでいても効くように、先に調べる）
    if (e.key === 'Escape' && !$('dlgSheet').open && editor.cancel()) { e.preventDefault(); return; }
    if (e.key === 'Enter' && editor.finish()) { e.preventDefault(); return; }
    if (e.target.closest && e.target.closest('input, select, textarea')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) editor.redo(); else editor.undo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); editor.redo(); }
    else if (!mod && e.key === '1') editor.setTool('solid');
    else if (!mod && e.key === '2') editor.setTool('dash');
    else if (!mod && e.key === '3') editor.setTool('erase');
  });

  // 手順のボタン
  const dlg = $('dlgSheet');
  $('btnSheet').addEventListener('click', () => { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); showPreview(); });
  $('dlgClose').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  $('btnLoad').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; loadImage(f); });
  $('btnBuild').addEventListener('click', () => run({ byButton: true }));
  $('dlgFigure').addEventListener('change', showPreview);
  $('btnPdf').addEventListener('click', savePdf);
  $('btnPng').addEventListener('click', savePng);
  $('btnPrint').addEventListener('click', printSheet);

  // はりつけ・ドラッグ＆ドロップ
  document.addEventListener('paste', (e) => {
    const item = [...((e.clipboardData && e.clipboardData.items) || [])].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); loadImage(item.getAsFile()); }
  });
  const app = $('app');
  app.addEventListener('dragover', (e) => { e.preventDefault(); app.classList.add('drop-on'); });
  app.addEventListener('dragleave', (e) => { if (e.target === app || !app.contains(e.relatedTarget)) app.classList.remove('drop-on'); });
  app.addEventListener('drop', (e) => {
    e.preventDefault();
    app.classList.remove('drop-on');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadImage(f);
  });

  // 寸法らん
  const rows = $('dimRows');
  rows.addEventListener('change', (e) => { if (e.target.classList.contains('dim-in')) onDimChange(e.target); });
  rows.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList.contains('dim-in')) e.target.blur(); });
  rows.addEventListener('click', (e) => {
    const b = e.target.closest('.dim-reset');
    if (!b) return;
    state.dims[b.closest('.dim-row').dataset.axis] = { total: null, pins: {} };
    measure(); persist(); refresh3D();
  });
  const pointAt = (e) => {
    const el = e.target.closest('[data-u0]');
    editor.setDimFocus(el ? { axis: el.closest('.dim-row').dataset.axis, u0: Number(el.dataset.u0), u1: Number(el.dataset.u1) } : null);
  };
  rows.addEventListener('focusin', pointAt);
  rows.addEventListener('mouseover', pointAt);
  rows.addEventListener('focusout', () => editor.setDimFocus(null));
  rows.addEventListener('mouseleave', () => { if (!rows.contains(document.activeElement)) editor.setDimFocus(null); });

  // 立体の操作
  $('views').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b && viewer) viewer.setView(b.dataset.view); });
  $('autoRotate').addEventListener('change', (e) => { if (viewer) viewer.setAutoRotate(e.target.checked); });
  $('explode').addEventListener('input', (e) => { if (viewer) viewer.setExplode(e.target.value / 100); });
  $('btnStl').addEventListener('click', saveStl);
  $('btnGlb').addEventListener('click', saveGlb);

  // claude.ai のアーティファクトとして開いているとき: 印刷はできない。STL/GLB は ZIP に入れて保存する。
  if (inArtifact()) {
    warmUpSave();
    $('btnPrint').hidden = true;
  }

  // テストや確認用に、中の状態を見られるようにしておく
  window.__app = { state, editor: () => editor, viewer: () => viewer, loadImage, run };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
