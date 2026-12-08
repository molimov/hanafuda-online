// CPU の考え（弱い・普通・強い）
//
// CPU が使うのは、人が見て分かる情報だけ: 自分の手札、場の札、両者の取り札、山札の枚数、こいこいの状態。
// 相手の手札と山札の並びは見ない（強いは「残りの札」をランダムに割り振って何十通りも試す）。
//
//   弱い: ほぼでたらめに出す。こいこいも気まぐれ。
//   普通: 取れる札の値打ちと、役が近づく・できることを重く見て、一番よい手を選ぶ。こいこいは安全そうなときだけ。
//   強い: 見えていない札を何十通りにも割り振って、局の終わりまで先読み（モンテカルロ）し、平均で一番得な手を選ぶ。
//         こいこいか、あがりかも同じように先読みして決める。
import { CARDS } from './cards.js';
import { applyAction, fieldMatches, card, cardValue, yakuPoints, yakuHints, BIG_HAND } from './game.js';

export const LEVELS = { weak: '弱い', normal: '普通', strong: '強い' };

const pick = (arr, rng) => arr[Math.floor(rng() * arr.length)];

// その局面でとれる行動の一覧
function options(s, p) {
  if (s.phase === 'play') {
    const out = [];
    for (const id of s.hands[p]) {
      const m = fieldMatches(s, id);
      if (m.length === 2) m.forEach((t) => out.push({ type: 'play', cardId: id, targetId: t }));
      else out.push({ type: 'play', cardId: id });
    }
    return out;
  }
  if (s.phase === 'chooseDraw') return s.drawMatches.map((t) => ({ type: 'drawTarget', targetId: t }));
  if (s.phase === 'koikoi') return [{ type: 'stop' }, { type: 'koikoi' }];
  return [];
}

// ---- 普通: その場の値打ちで選ぶ ----
function takenBy(s, id, targetId) {
  const m = fieldMatches(s, id);
  if (m.length === 0) return [];
  if (m.length === 1 || m.length === 3) return m;
  return [targetId];
}

function greedyScore(s, p, a) {
  const mine = s.captured[p].concat(s.stacks.flatMap((st) => [st.base, ...st.tops]));
  const before = yakuPoints(mine, s.rules);
  const id = a.type === 'play' ? a.cardId : s.drawn;
  const taken = a.type === 'play' ? takenBy(s, id, a.targetId) : [a.targetId];
  if (taken.length === 0) {
    // 場に捨てる: 値打ちの高い札ほど、相手に取られる危険がある
    return -cardValue(id) * 0.7;
  }
  const got = [id, ...taken];
  const after = yakuPoints(mine.concat(got), s.rules);
  let v = got.reduce((acc, c) => acc + cardValue(c), 0) + (after - before) * 6;
  // 相手があと少しで作れる役の札を取れば、その分も得（邪魔をする）
  const oppHints = yakuHints(s.captured[1 - p], mine, s.rules);
  const oppNeeds = new Set(Object.values(oppHints).flat().flatMap((h) => h.missing));
  v += got.filter((c) => oppNeeds.has(c)).length * 2.5;
  return v;
}

function greedyChoice(s, p, rng, noise = 0) {
  const opts = options(s, p);
  let best = opts[0];
  let bestV = -Infinity;
  for (const a of opts) {
    const v = greedyScore(s, p, a) + (noise ? (rng() - 0.5) * noise : 0);
    if (v > bestV) {
      bestV = v;
      best = a;
    }
  }
  return best;
}

// ---- 強い: 山札から引く見込みと、相手に取られる危険まで見る ----
function unknownCards(s, p) {
  const known = new Set([
    ...s.hands[p], ...s.field, ...s.captured[0], ...s.captured[1],
    ...s.stacks.flatMap((st) => [st.base, ...st.tops]),
    ...(s.drawn != null ? [s.drawn] : []),
  ]);
  return CARDS.map((x) => x.id).filter((id) => !known.has(id));
}

// 組み合わせの数の比（相手の手札 h 枚に、ある月の札が1枚も無い確率を出すため）
function pNone(total, k, h) {
  if (h <= 0 || k <= 0) return 1;
  let pr = 1;
  for (let i = 0; i < h; i++) pr *= Math.max(0, total - k - i) / (total - i);
  return pr;
}

// 強いの重み（引く見込み・取られる危険）
export const WEIGHTS = { draw: 0.6, danger: 1.3 };

function smartScore(s, p, a, unknown, oppNeeds) {
  let v = greedyScore(s, p, a);
  if (a.type !== 'play') return v;
  // この手のあとの場
  const id = a.cardId;
  const taken = takenBy(s, id, a.targetId);
  let field = s.field.filter((f) => !taken.includes(f));
  if (taken.length === 0) field = field.concat([id]);
  const byMonth = new Map();
  for (const f of field) {
    const m = card(f).month;
    byMonth.set(m, (byMonth.get(m) || 0) + cardValue(f) + (oppNeeds.has(f) ? 2.5 : 0));
  }
  // 山札から引いて取れる見込み（見えていない札から一様に引くとみなす）
  let draw = 0;
  for (const u of unknown) {
    const m = card(u).month;
    if (byMonth.has(m)) draw += cardValue(u) + byMonth.get(m);
  }
  v += (draw / Math.max(1, unknown.length)) * WEIGHTS.draw;
  // 相手の番で取られる危険: 相手がその月の札を持っている確率 × 取られる値打ち
  const h = s.hands[1 - p].length;
  let danger = 0;
  for (const [m, val] of byMonth) {
    const k = unknown.filter((u) => card(u).month === m).length;
    const pHas = 1 - pNone(unknown.length, k, h);
    const avgU = k ? unknown.filter((u) => card(u).month === m).reduce((acc, u) => acc + cardValue(u), 0) / k : 0;
    danger += pHas * (val + avgU);
  }
  v -= danger * WEIGHTS.danger;
  return v;
}

function smartChoice(s, p) {
  const opts = options(s, p);
  const unknown = unknownCards(s, p);
  const oppHints = yakuHints(s.captured[1 - p], s.captured[p], s.rules);
  const oppNeeds = new Set(Object.values(oppHints).flat().flatMap((x) => x.missing));
  let best = opts[0];
  let bestV = -Infinity;
  for (const a of opts) {
    const v = smartScore(s, p, a, unknown, oppNeeds);
    if (v > bestV) {
      bestV = v;
      best = a;
    }
  }
  return best;
}

// 相手があと一枚でできる役があるか
function oppThreat(s, p) {
  const hints = yakuHints(s.captured[1 - p], s.captured[p], s.rules);
  const all = Object.values(hints).flat();
  return all.some((h) => /\d+\/\d+/.test(h.text) && (() => {
    const [a, b] = h.text.match(/(\d+)\/(\d+)/).slice(1).map(Number);
    return b - a <= 1;
  })());
}

function koikoiHeuristic(s, p) {
  const base = yakuPoints(s.captured[p], s.rules);
  const pts = base * (base >= BIG_HAND ? 2 : 1) * (s.koikoi[1 - p] ? 2 : 1);
  const handLeft = s.hands[p].length;
  if (pts >= 6 || handLeft <= 3 || oppThreat(s, p) || s.koikoi[p]) return { type: 'stop' };
  return { type: 'koikoi' };
}

// ---- 強い: 見えない札を割り振って先読み ----
function cloneState(s) {
  const { rng, ...rest } = s;
  const c = structuredClone(rest);
  c.rng = rng;
  return c;
}

function determinize(s, p, rng) {
  const c = cloneState(s);
  const known = new Set([
    ...s.hands[p], ...s.field, ...s.captured[0], ...s.captured[1],
    ...s.stacks.flatMap((st) => [st.base, ...st.tops]),
    ...(s.drawn != null ? [s.drawn] : []),
  ]);
  const unknown = CARDS.map((x) => x.id).filter((id) => !known.has(id));
  for (let i = unknown.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [unknown[i], unknown[j]] = [unknown[j], unknown[i]];
  }
  const oppN = s.hands[1 - p].length;
  c.hands[1 - p] = unknown.slice(0, oppN);
  c.deck = unknown.slice(oppN, oppN + s.deck.length);
  return c;
}

// 局が終わるまで、両者「普通」の考えで進める（役ができたらすぐあがる）。p から見た点の差を返す。
function playout(c, p, rng, startScores) {
  let guard = 0;
  while (c.phase !== 'roundEnd' && c.phase !== 'gameEnd' && guard++ < 200) {
    const who = c.turn;
    const a = c.phase === 'koikoi' ? { type: 'stop' } : greedyChoice(c, who, rng, 0.8);
    applyAction(c, who, a);
  }
  return (c.scores[p] - startScores[p]) - (c.scores[1 - p] - startScores[1 - p]);
}

function monteCarlo(s, p, rng, runs) {
  const opts = options(s, p);
  if (opts.length === 1) return opts[0];
  // どの手も「同じ割り振り」で比べる（運のばらつきで判断がぶれないように）
  const worlds = Array.from({ length: runs }, () => determinize(s, p, rng));
  let best = opts[0];
  let bestV = -Infinity;
  for (const a of opts) {
    let total = 0;
    for (const w of worlds) {
      const c = cloneState(w);
      const start = c.scores.slice();
      applyAction(c, p, a);
      total += playout(c, p, rng, start);
    }
    const v = total / runs;
    if (v > bestV) {
      bestV = v;
      best = a;
    }
  }
  return best;
}

// CPU の一手を決める
export function decide(s, p, level, rng = Math.random) {
  const opts = options(s, p);
  if (!opts.length) return null;
  if (level === 'weak') {
    if (s.phase === 'koikoi') return { type: rng() < 0.6 ? 'koikoi' : 'stop' };
    // たまに値打ちを見るが、ほとんど気まぐれ
    return rng() < 0.25 ? greedyChoice(s, p, rng, 6) : pick(opts, rng);
  }
  if (level === 'normal') {
    if (s.phase === 'koikoi') return koikoiHeuristic(s, p);
    return greedyChoice(s, p, rng, 0.6);
  }
  // strong
  // 札の出し方は「見込み＋危険」まで見て決め、こいこいか、あがりかは先読みで決める
  if (s.phase === 'koikoi') return monteCarlo(s, p, rng, 220);
  return smartChoice(s, p);
}

export { card };
