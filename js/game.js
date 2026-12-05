// こいこいのゲームロジック（DOMにもネットワークにも依存しない純粋なロジック）
// 状態はホスト側だけが持ち、ゲストには viewFor() で見せてよい部分だけを送る。
import { CARDS } from './cards.js';

export const card = (id) => CARDS[id];
const other = (p) => 1 - p;

function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newGame(rng = Math.random, totalRounds = 3) {
  const s = { scores: [0, 0], round: 0, totalRounds, oya: 0, rng };
  startRound(s);
  return s;
}

function startRound(s) {
  // 場に同じ月が4枚揃ったら配り直し
  let deck;
  do {
    deck = shuffle(CARDS.map((c) => c.id), s.rng);
  } while (hasFourOfMonth(deck.slice(16, 24)));
  s.round += 1;
  s.hands = [deck.slice(0, 8), deck.slice(8, 16)];
  s.field = deck.slice(16, 24);
  s.deck = deck.slice(24);
  s.captured = [[], []];
  s.turn = s.oya;
  s.phase = 'play'; // play | chooseDraw | koikoi | roundEnd | gameEnd
  s.drawn = null;
  s.drawMatches = null;
  s.koikoi = [false, false];
  s.lastYakuPoints = [0, 0];
  s.result = null;
  s.log = [`第${s.round}局 開始（親: ${playerName(s.oya)}）`];
}

function hasFourOfMonth(ids) {
  const cnt = {};
  for (const id of ids) {
    const m = card(id).month;
    cnt[m] = (cnt[m] || 0) + 1;
    if (cnt[m] === 4) return true;
  }
  return false;
}

export const playerName = (p) => (p === 0 ? 'ホスト' : 'ゲスト');

export function fieldMatches(s, id) {
  const m = card(id).month;
  return s.field.filter((f) => card(f).month === m);
}

// 札を場に合わせる。matchが複数（2枚）の場合は targetId が必須。3枚なら全部取る。
function capture(s, p, id, targetId) {
  const matches = fieldMatches(s, id);
  if (matches.length === 0) {
    s.field.push(id);
    return [];
  }
  let taken;
  if (matches.length === 1 || matches.length === 3) taken = matches;
  else {
    if (!matches.includes(targetId)) throw new Error('取る札を選んでください');
    taken = [targetId];
  }
  s.field = s.field.filter((f) => !taken.includes(f));
  s.captured[p].push(id, ...taken);
  return taken;
}

// アクションを適用する。不正なら例外を投げる。
export function applyAction(s, p, action) {
  switch (action.type) {
    case 'play': {
      if (s.phase !== 'play' || s.turn !== p) throw new Error('今はあなたの番ではありません');
      const { cardId, targetId } = action;
      if (!s.hands[p].includes(cardId)) throw new Error('手札にない札です');
      s.hands[p] = s.hands[p].filter((h) => h !== cardId);
      const taken = capture(s, p, cardId, targetId);
      s.log.push(`${playerName(p)}: ${describe(cardId)} を出す${taken.length ? ` → ${taken.map(describe).join('・')} を取る` : ''}`);
      drawStep(s, p);
      return;
    }
    case 'drawTarget': {
      if (s.phase !== 'chooseDraw' || s.turn !== p) throw new Error('今は選べません');
      const taken = capture(s, p, s.drawn, action.targetId);
      s.log.push(`${playerName(p)}: 山札 ${describe(s.drawn)} → ${taken.map(describe).join('・')} を取る`);
      s.drawn = null;
      s.drawMatches = null;
      afterCapture(s, p);
      return;
    }
    case 'koikoi': {
      if (s.phase !== 'koikoi' || s.turn !== p) throw new Error('今は選べません');
      s.koikoi[p] = true;
      s.lastYakuPoints[p] = yakuPoints(s.captured[p]);
      s.log.push(`${playerName(p)}: こいこい！`);
      endTurn(s);
      return;
    }
    case 'stop': {
      if (s.phase !== 'koikoi' || s.turn !== p) throw new Error('今は選べません');
      finishRound(s, p);
      return;
    }
    case 'next': {
      if (s.phase === 'gameEnd') {
        s.scores = [0, 0];
        s.round = 0;
      } else if (s.phase !== 'roundEnd') throw new Error('まだ局は終わっていません');
      startRound(s);
      return;
    }
    default:
      throw new Error('不明なアクション');
  }
}

function drawStep(s, p) {
  const id = s.deck.shift();
  const matches = fieldMatches(s, id);
  if (matches.length === 2) {
    s.drawn = id;
    s.drawMatches = matches;
    s.phase = 'chooseDraw';
    return;
  }
  const taken = capture(s, p, id);
  s.log.push(`${playerName(p)}: 山札 ${describe(id)}${taken.length ? ` → ${taken.map(describe).join('・')} を取る` : ' を場に置く'}`);
  afterCapture(s, p);
}

function afterCapture(s, p) {
  const pts = yakuPoints(s.captured[p]);
  if (pts > s.lastYakuPoints[p]) {
    // 新しい役ができた（または役が伸びた）
    if (s.hands[p].length === 0) return finishRound(s, p); // 手札が無ければ自動で勝負
    s.phase = 'koikoi';
    return;
  }
  endTurn(s);
}

function endTurn(s) {
  if (s.hands[0].length === 0 && s.hands[1].length === 0) {
    s.log.push('流局（親の勝ち扱いなし・0点）');
    s.result = { winner: null, points: 0, yaku: [] };
    s.phase = 'roundEnd';
    nextOyaOrEnd(s, s.oya);
    return;
  }
  s.turn = other(s.turn);
  s.phase = 'play';
}

function finishRound(s, p) {
  const yaku = computeYaku(s.captured[p]);
  let points = yaku.reduce((a, y) => a + y.points, 0);
  const doubled = s.koikoi[other(p)];
  if (doubled) points *= 2; // 相手がこいこいしていたら倍
  s.scores[p] += points;
  s.result = { winner: p, points, yaku, doubled };
  s.log.push(`${playerName(p)}: 勝負！ ${points}点`);
  s.phase = 'roundEnd';
  nextOyaOrEnd(s, p);
}

function nextOyaOrEnd(s, nextOya) {
  s.oya = nextOya;
  if (s.round >= s.totalRounds) s.phase = 'gameEnd';
}

const describe = (id) => `${card(id).month}月${card(id).name}`;

// ===== 役判定 =====
export function computeYaku(ids) {
  const cs = ids.map(card);
  const has = (tag) => cs.some((c) => c.tag === tag);
  const count = (type) => cs.filter((c) => c.type === type).length;
  const yaku = [];

  const hikari = count('hikari');
  const rain = has('ame');
  if (hikari === 5) yaku.push({ name: '五光', points: 10 });
  else if (hikari === 4) yaku.push(rain ? { name: '雨四光', points: 7 } : { name: '四光', points: 8 });
  else if (hikari === 3 && !rain) yaku.push({ name: '三光', points: 5 });

  if (has('sakura') && has('sakazuki')) yaku.push({ name: '花見で一杯', points: 5 });
  if (has('tsuki') && has('sakazuki')) yaku.push({ name: '月見で一杯', points: 5 });

  const tane = count('tane');
  if (has('inoshishi') && has('shika') && has('cho')) yaku.push({ name: '猪鹿蝶', points: 5 + (tane - 3) });
  if (tane >= 5) yaku.push({ name: 'タネ', points: tane - 4 });

  const aka = cs.filter((c) => c.tag === 'akatan').length === 3;
  const ao = cs.filter((c) => c.tag === 'aotan').length === 3;
  const tan = count('tan');
  if (aka && ao) yaku.push({ name: '赤短・青短の重複', points: 10 + (tan - 6) });
  else if (aka) yaku.push({ name: '赤短', points: 5 + (tan - 3) });
  else if (ao) yaku.push({ name: '青短', points: 5 + (tan - 3) });
  if (tan >= 5) yaku.push({ name: 'タン', points: tan - 4 });

  const kasu = count('kasu');
  if (kasu >= 10) yaku.push({ name: 'カス', points: kasu - 9 });

  return yaku;
}

export const yakuPoints = (ids) => computeYaku(ids).reduce((a, y) => a + y.points, 0);

// プレイヤーpに見せてよい情報だけを返す（相手の手札と山札の中身は隠す）
export function viewFor(s, p) {
  return {
    me: p,
    scores: s.scores,
    round: s.round,
    totalRounds: s.totalRounds,
    oya: s.oya,
    turn: s.turn,
    phase: s.phase,
    hand: s.hands[p],
    oppHandCount: s.hands[other(p)].length,
    field: s.field,
    deckCount: s.deck.length,
    captured: s.captured,
    drawn: s.drawn,
    drawMatches: s.drawMatches,
    koikoi: s.koikoi,
    yaku: [computeYaku(s.captured[0]), computeYaku(s.captured[1])],
    result: s.result,
    log: s.log.slice(-8),
  };
}
