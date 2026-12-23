// 図面 → 立体 の入口。つくるもの（板材の作品 / 造形物）と、曲線があるかで、読み方を分ける。
//   settings.boardCheck が true  … 板材の作品（analyze.js。曲線があれば、板を決めてから切る）
//   settings.boardCheck が false … 造形物（たて・よこの線だけで決まるならそのまま。曲線などがあれば shape.js）
// もどり値は analyze() と同じ形。造形物の model には object: true がつく。

import { VIEW_NAMES, SOLID } from './model.js';
import { analyze } from './analyze.js';
import { extractViews } from './extract.js';
import { describeIssue, describeObjectIssue } from './messages.js';
import { hasCurves } from './curves.js';
import { solveShape } from './shape.js';
import { squareCurves, dropEchoes, assignTrims, holeEchoes } from './boardcurve.js';

export const isObject = (settings) => settings.boardCheck === false;

export function make(drawing, settings = {}) {
  return isObject(settings) ? makeObject(drawing, settings) : makeBoards(drawing, settings);
}

function makeBoards(drawing, settings) {
  if (!hasCurves(drawing)) return analyze(drawing, settings);
  const T = Math.max(1, settings.thickness | 0 || 1);
  // 図のかき方の点検は、もとの図面で
  const ex = extractViews(drawing, { solidOnly: settings.hiddenLines !== 'all' });
  if (ex.issues.length) return { ok: false, stage: 'layout', issues: ex.issues.map((i) => describeIssue({ level: 'error', marks: [], ...i }, T)), model: null };
  const sq = squareCurves(drawing);
  if (sq.issues.length) return { ok: false, stage: 'curve', issues: sq.issues.map((i) => describeObjectIssue({ level: 'error', ...i })), model: null };
  let first = null;
  for (const only of [null, 'short', 'all']) {
    const { drawing: d, removed } = only ? dropEchoes(sq.drawing, sq.coords, T, only) : { drawing: sq.drawing, removed: [] };
    if (only && !removed.length) continue;
    const r = analyze(d, settings);
    if (!first) first = r;
    if (!r.ok) continue;
    for (const m of [r.model, ...(r.alternatives || [])]) {
      m.trims = assignTrims(sq.trims, m, removed, m.origin);
      if (settings.hiddenLines === 'all') continue;
      const add = holeEchoes(m, drawing);
      m.supplement = Object.fromEntries(VIEW_NAMES.map((n) => [n, [...((m.supplement && m.supplement[n]) || []), ...add[n]]]));
    }
    return r;
  }
  return first;
}

function makeObject(drawing, settings) {
  const curved = hasCurves(drawing);
  const mark = (m) => Object.assign(m, { object: true });
  let plain = null;
  if (!curved) {
    plain = analyze(drawing, settings);
    if (plain.ok) { mark(plain.model); (plain.alternatives || []).forEach(mark); plain.issues = plain.issues.filter((i) => i.level !== 'warn'); return plain; }
    if (plain.stage === 'layout') return plain;
  }
  const allHidden = settings.hiddenLines === 'all';
  const ex = extractViews(drawing, { solidOnly: !allHidden });
  const fail = (stage, list) => ({ ok: false, stage, model: null, issues: list.map((i) => describeObjectIssue({ level: 'error', marks: [], ...i })) });
  if (ex.issues.length) return { ok: false, stage: 'layout', model: null, issues: ex.issues.map((i) => describeIssue({ level: 'error', marks: [], ...i })) };
  const shape = solveShape(ex.unit, { allHidden });
  if (shape.fail) return fail('solve', [{ code: 'OBJ_OPEN', view: shape.view }]);
  // かいてある線とのちがいを、線の種類ごとにまとめて伝える
  const issues = [];
  for (const view of VIEW_NAMES)
    for (const code of ['EXTRA', 'LACK', 'SHOULD_SOLID', 'EXTRA_DASH']) {
      const g = shape.bad.filter((b) => b.view === view && b.code === code);
      if (!g.length) continue;
      const o = ex.origin[view], dots = g.filter((b) => !b.src || b.src[0] !== 'C').flatMap((b) => b.pts.map(([u, v]) => [u + o.u, v + o.v]));
      issues.push({ code: `OBJ_${code}`, view, len: g.reduce((a, b) => a + b.len, 0), marks: [{ view, dots, segs: g.filter((b) => b.src && b.src[0] === 'C').map((b) => ['C', b.src[1], 0]) }] });
    }
  const wrong = shape.visLen;
  const anyOn = shape.cells.some((c) => c.on);
  if (!anyOn || wrong > shape.drawnLen * 0.22) {
    if (plain) return plain;
    return fail('solve', issues.length ? issues : [{ code: 'OBJ_INCONSISTENT' }]);
  }
  const { W, D, H } = ex.size;
  return {
    ok: true,
    stage: 'done',
    issues: issues.map((i) => describeObjectIssue({ ...i, level: 'warn' })),
    alternatives: [],
    model: { object: true, shape, W, D, H, origin: ex.origin, parts: [], supplement: null, grid: { bx: [0, W], by: [0, D], bz: [0, H] } },
  };
}
