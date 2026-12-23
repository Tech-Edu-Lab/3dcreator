// 見本の図面（object: true は造形物の見本）
//
// 正しい図面は、板のならべ方（立体）から図をつくるので、かならず3つの図がそろう。
// 「直すところのある図面」は、生徒がよくかく形をまねたもの。

import { labelsFromBoards, drawLine, drawRect, SOLID, DASH } from './model.js';
import { trimCorner } from './curves.js';
import { renderViews } from './render.js';
import { drawingFromProblem, emptyDrawing } from './drawing.js';

const W = 30, D = 15, H = 22; // 本立ての大きさ（マス）。1マス10mmなら はば300×奥行き150×高さ220mm
const M = 2; // わくの左下からのあき

const SHELF_BOARDS = [
  { x0: 0, x1: 1, y0: 0, y1: D, z0: 0, z1: H }, // 左の側板
  { x0: W - 1, x1: W, y0: 0, y1: D, z0: 0, z1: H }, // 右の側板
  { x0: 1, x1: W - 1, y0: 0, y1: D, z0: 0, z1: 1 }, // 底板
  { x0: 1, x1: W - 1, y0: D - 1, y1: D, z0: 1, z1: H }, // 背板
];

/** 用紙に入るように、見本の大きさを決める */
function fit(sizes) {
  const w = Math.min(W, sizes.front.cols - 2 * M), h = Math.min(H, sizes.front.rows - 2 * M), d = Math.min(D, sizes.top.rows - 2 * M);
  return { w, h, d };
}

function shelfBoards(w, d, h) {
  return SHELF_BOARDS.map((b) => ({
    x0: b.x0 === W - 1 ? w - 1 : b.x0, x1: b.x1 === W ? w : b.x1 === W - 1 ? w - 1 : b.x1,
    y0: b.y0 === D - 1 ? d - 1 : b.y0, y1: b.y1 === D ? d : b.y1,
    z0: b.z0, z1: b.z1 === H ? h : b.z1,
  }));
}

/** 図面のかくれ線を全部消す */
function strip(d) {
  for (const n of ['front', 'top', 'side']) for (const k of ['V', 'H']) for (let i = 0; i < d[n][k].length; i++) if (d[n][k][i] === DASH) d[n][k][i] = 0;
  return d;
}

function shelfDrawing(sizes) {
  const { w, h, d } = fit(sizes);
  const labels = labelsFromBoards(shelfBoards(w, d, h), w, d, h);
  return { drawing: drawingFromProblem(renderViews(labels, w, d, h), sizes, { u: M, v: M }), w, h, d };
}

/**
 * 基本本棚: 側板2枚・底板・後ろの横板（側板の後ろにつく）。
 * A3横の用紙では、はば32×奥行き16×高さ22マス。1マス10mm・板12mmなら、内のりを 300 にして
 * はば 324mm（12＋300＋12）にできる。先生が授業で使う基本の作品で、図の位置も先生の図面に合わせてある
 *（正面図・平面図は左から4マス、右側面図はわくの左はしから。下はわくの下の線から）。
 * 小さい用紙では、入る大きさにちぢめる。
 * かくれ線は、「全部かく」の設定のときだけ入れる（「必要なものだけ」では、実線だけで形が決まる）。
 */
function basicShelf(sizes, settings = {}) {
  const w = Math.min(32, sizes.front.cols), h = Math.min(22, sizes.front.rows), d = Math.min(16, sizes.top.rows, sizes.side.cols);
  const z0 = Math.round((h * 14) / 22), z1 = Math.min(h, z0 + 4); // 横板の高さ
  const boards = [
    { x0: 0, x1: 1, y0: 0, y1: d - 1, z0: 0, z1: h }, // 左の側板
    { x0: w - 1, x1: w, y0: 0, y1: d - 1, z0: 0, z1: h }, // 右の側板
    { x0: 1, x1: w - 1, y0: 0, y1: d - 1, z0: 0, z1: 1 }, // 底板
    { x0: 0, x1: w, y0: d - 1, y1: d, z0, z1 }, // 後ろの横板
  ];
  const u = Math.min(4, sizes.front.cols - w);
  const drawing = drawingFromProblem(renderViews(labelsFromBoards(boards, w, d, h), w, d, h), sizes, { front: { u, v: 0 }, top: { u, v: 0 }, side: { u: 0, v: 0 } });
  return settings.hiddenLines === 'all' ? drawing : strip(drawing);
}

/**
 * 基本本棚の、はじめから入れておく寸法（先生の作品の寸法）:
 * 側板のあいだ（内のり）300mm、側板の奥行き 150mm。板が12mmなら、はば 324・奥行き 162・高さ 220mm になる。
 * 用紙が小さくて図をちぢめたときは、入れない（マスの数どおりになる）。
 */
function basicDims(sizes) {
  const w = Math.min(32, sizes.front.cols), d = Math.min(16, sizes.top.rows, sizes.side.cols);
  return {
    x: { total: null, pins: w === 32 ? { '1-31': 300 } : {} },
    y: { total: null, pins: d === 16 ? { '0-15': 150 } : {} },
    z: { total: null, pins: {} },
  };
}

// make(sizes, settings): settings.hiddenLines が 'all' のときは、かくれ線を全部かいた図面にする
export const SAMPLES = [
  {
    id: 'shelf',
    name: '本立て（正しい図面）',
    note: '板4枚（側板2・底板・背板）。板の厚さは1マスでかく。',
    make(sizes, settings = {}) {
      const { drawing, d } = shelfDrawing(sizes);
      if (settings.hiddenLines === 'all') return drawing;
      // 必要なかくれ線だけ: 底板の上の面（右側面図）。背板の前の面は、アプリがおぎなう。
      strip(drawing);
      drawLine(drawing.side, M, M + 1, M + d, M + 1, DASH);
      return drawing;
    },
  },
  {
    id: 'basic',
    name: '基本本棚',
    note: '板4枚（側板2・底板・後ろの横板）。横板は、側板の後ろにつく。',
    make: basicShelf,
    dims: basicDims,
  },
  {
    id: 'hidden',
    name: 'かくれ線がたりない図面',
    note: '底板と背板のつなぎ目が、どの図からも見えない。',
    make(sizes) {
      return strip(shelfDrawing(sizes).drawing);
    },
  },
  {
    id: 'nothick',
    name: '板の厚さを考えていない図面',
    note: '外形の長方形と、たな板の線1本だけ。',
    make(sizes) {
      const { w, h, d } = fit(sizes);
      const dr = emptyDrawing(sizes);
      const mid = M + Math.floor(h / 2);
      drawRect(dr.front, M, M, M + w, M + h);
      drawLine(dr.front, M, mid, M + w, mid);
      drawRect(dr.top, M, M, M + w, M + d);
      drawRect(dr.side, M, M, M + d, M + h);
      drawLine(dr.side, M, mid, M + d, mid);
      return dr;
    },
  },
  {
    id: 'noseam',
    name: 'つなぎ目のない図面',
    note: '板の厚さはかいてあるが、側板と底板の境目がない。',
    make(sizes) {
      const { w, h, d } = fit(sizes);
      const labels = labelsFromBoards(shelfBoards(w, d, h), w, d, h);
      // 側板2枚と底板を「1つの部品」にしてしまう
      for (let i = 0; i < labels.length; i++) if (labels[i] === 2 || labels[i] === 3) labels[i] = 1;
      return drawingFromProblem(renderViews(labels, w, d, h), sizes, { u: M, v: M });
    },
  },
];

// ---- 造形物の見本 ----
const curve = {
  arc: (u1, v1, u2, v2, c, t = SOLID) => ({ k: 'arc', u1, v1, u2, v2, c, t }),
  circle: (u, v, r, t = SOLID) => ({ k: 'circle', u, v, r, t }),
  line: (u1, v1, u2, v2, t = SOLID) => ({ k: 'line', u1, v1, u2, v2, t }),
};
function objectSample(w, d, h, draw) {
  return (sizes) => {
    if (w + 2 * M > sizes.front.cols || h + M > sizes.front.rows || d + M > sizes.top.rows || d + M > sizes.side.cols) return null;
    const dr = emptyDrawing(sizes);
    draw(dr, M);
    return dr;
  };
}

SAMPLES.splice(2, 0, {
  id: 'round-shelf',
  name: '側板を丸くした本立て',
  note: '側板の前の上のかどを、円弧で丸くした本立て。',
  make(sizes, settings = {}) {
    const { drawing, d, h } = shelfDrawing(sizes);
    if (settings.hiddenLines !== 'all') { strip(drawing); drawLine(drawing.side, M, M + 1, M + d, M + 1, DASH); }
    const r = Math.min(8, d - 3, h - 3), e = curve.arc(M, M + h - r, M + r, M + h, 1);
    trimCorner(drawing.side, e);
    drawing.side.curves.push(e);
    return drawing;
  },
});
SAMPLES.push(
  {
    id: 'cup', object: true, name: 'ペン立て（円の形）', note: '丸い筒。中の穴は、かくれ線でかく。',
    make: objectSample(10, 10, 12, (d, m) => {
      for (const n of ['front', 'side']) {
        drawRect(d[n], m, m, m + 10, m + 12);
        drawLine(d[n], m + 1, m + 1, m + 1, m + 12, DASH); drawLine(d[n], m + 9, m + 1, m + 9, m + 12, DASH); drawLine(d[n], m + 1, m + 1, m + 9, m + 1, DASH);
      }
      d.top.curves.push(curve.circle(m + 5, m + 5, 5), curve.circle(m + 5, m + 5, 4));
    }),
  },
  {
    id: 'stand', object: true, name: 'スマホ立て（曲線とななめ）', note: '右側面図の形を、そのまま左右にのばした形。',
    make: objectSample(14, 11, 11, (d, m) => {
      const s = d.side;
      // 前の受け → 背もたれ（ななめ）→ 丸い背中
      drawLine(s, m, m, m + 11, m); drawLine(s, m, m, m, m + 3); drawLine(s, m, m + 3, m + 1, m + 3); drawLine(s, m + 1, m + 2, m + 1, m + 3); drawLine(s, m + 1, m + 2, m + 4, m + 2);
      s.curves.push(curve.line(m + 4, m + 2, m + 7, m + 11), curve.arc(m + 8, m + 11, m + 11, m, 0));
      drawLine(s, m + 7, m + 11, m + 8, m + 11);
      drawRect(d.front, m, m, m + 14, m + 11); drawLine(d.front, m, m + 3, m + 14, m + 3);
      drawRect(d.top, m, m, m + 14, m + 11);
      for (const v of [1, 4, 7]) drawLine(d.top, m, m + v, m + 14, m + v);
    }),
  },
  {
    id: 'cone', object: true, name: '円すいをのせた台', note: '回転させた形（円すい）と、四角い台。',
    make: objectSample(12, 12, 11, (d, m) => {
      for (const n of ['front', 'side']) {
        drawRect(d[n], m, m, m + 12, m + 3);
        d[n].curves.push(curve.line(m + 2, m + 3, m + 6, m + 11), curve.line(m + 10, m + 3, m + 6, m + 11));
      }
      drawRect(d.top, m, m, m + 12, m + 12);
      d.top.curves.push(curve.circle(m + 6, m + 6, 4));
    }),
  },
);

export function makeSample(id, sizes, settings = {}) {
  const s = SAMPLES.find((x) => x.id === id) || SAMPLES[0];
  return s.make(sizes, settings);
}

/** 見本にはじめから入れておく寸法（ruler.js の dims の形）。なければ null */
export function sampleDims(id, sizes) {
  const s = SAMPLES.find((x) => x.id === id);
  return s && s.dims ? s.dims(sizes) : null;
}
