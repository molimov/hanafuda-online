// こいこいのゲームロジック（DOMにもネットワークにも依存しない純粋なロジック）
// 状態はホスト側だけが持ち、ゲストには viewFor() で見せてよい部分だけを送る。
//
// 一手の流れ（実物と同じ順番）:
//   1. 手札を1枚出す → 合う札があれば「重ねる」（まだ取り札にはしない）
//   2. 山札を1枚めくる → 合う札があれば「重ねる」
//   3. 重ねた札をまとめて自分の取り札へ
// 画面側がこの流れをアニメーションで再生できるよう、各アクションは s.events に手順を記録する。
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

// ===== 部屋ごとのルール（部屋をつくる人が選ぶ。初期値はすべてオフ） =====
export const DEFAULT_RULES = { teshi: false, kikuKasu: false, twelve: false, noSake: false, ameNagare: false, dealMode: 'random' };
export const RULE_LABELS = {
  teshi: '手四・くっつき',
  kikuKasu: '菊に盃をカスにも数える',
  twelve: '12局',
  noSake: '花見・月見なし',
  ameNagare: '雨流れ',
};
// 札の配り方
export const DEAL_LABELS = {
  random: '完全ランダム',
  balanced: '点の取りやすさをそろえる',
  big: '大きな役が出やすい',
};
export const normRules = (r) => ({ ...DEFAULT_RULES, ...(r || {}) });
export const TESHI_POINTS = 6;

export function newGame(rng = Math.random, rules = {}) {
  const R = normRules(rules);
  const s = { scores: [0, 0], round: 0, totalRounds: R.twelve ? 12 : 3, rules: R, oya: 0, rng, seq: 0 };
  startRound(s);
  s.events = [{ t: 'deal' }];
  return s;
}

// 役づくりの材料としての札の値打ち（配り方の判定と CPU の考えに使う）
export function cardValue(id) {
  const c = card(id);
  if (c.type === 'hikari') return c.tag === 'ame' ? 3 : 5;
  if (c.type === 'tane') return ['inoshishi', 'shika', 'cho', 'sakazuki'].includes(c.tag) ? 3.5 : 1.5;
  if (c.type === 'tan') return c.tag === 'akatan' || c.tag === 'aotan' ? 2.5 : 1.2;
  return 0.5;
}

// 手札の「点の取りやすさ」: 札そのものの値打ち＋場の札をすぐ取れる見込み
function handPotential(hand, field) {
  const fieldMonths = new Map();
  for (const f of field) fieldMonths.set(card(f).month, (fieldMonths.get(card(f).month) || 0) + cardValue(f));
  let v = 0;
  for (const id of hand) {
    v += cardValue(id);
    const m = card(id).month;
    if (fieldMonths.has(m)) v += 1.2 + fieldMonths.get(m) * 0.6;
  }
  return v;
}

function oneDeal(rng) {
  let deck;
  do {
    deck = shuffle(CARDS.map((c) => c.id), rng);
  } while (hasFourOfMonth(deck.slice(16, 24))); // 場に同じ月が4枚揃ったら配り直し
  return deck;
}

// 配り方: random はそのまま。balanced は二人の手札の取りやすさがそろう配りを、
// big は二人とも大きな役を狙いやすい（値打ちの高い札が手札・場・山の上にそろう）配りを、たくさんの候補から選ぶ。
function dealDeck(s) {
  const mode = s.rules.dealMode;
  if (mode !== 'balanced' && mode !== 'big') return oneDeal(s.rng);
  let best = null;
  let bestScore = -Infinity;
  for (let i = 0; i < 300; i++) {
    const deck = oneDeal(s.rng);
    const field = deck.slice(16, 24);
    const p0 = handPotential(deck.slice(0, 8), field);
    const p1 = handPotential(deck.slice(8, 16), field);
    const raw = (h) => h.reduce((a, id) => a + cardValue(id), 0);
    // 差は「取りやすさ」と「札そのものの値打ち」の両方で見る
    const gap = Math.abs(p0 - p1) + Math.abs(raw(deck.slice(0, 8)) - raw(deck.slice(8, 16)));
    let score;
    if (mode === 'balanced') {
      score = -gap * 3 + Math.min(p0, p1) * 0.3;
    } else {
      const soon = deck.slice(24, 36).reduce((a, id) => a + cardValue(id), 0);
      const onField = field.reduce((a, id) => a + cardValue(id), 0);
      score = p0 + p1 + onField * 0.6 + soon * 0.5 - gap * 0.8;
    }
    if (score > bestScore) {
      bestScore = score;
      best = deck;
    }
  }
  return best;
}

function startRound(s) {
  const deck = dealDeck(s);
  s.round += 1;
  s.hands = [deck.slice(0, 8), deck.slice(8, 16)];
  s.field = deck.slice(16, 24);
  s.deck = deck.slice(24);
  s.captured = [[], []];
  s.stacks = []; // 場で重ねている途中の札 [{ base, tops: [] }]
  s.turn = s.oya;
  s.phase = 'play'; // play | chooseDraw | koikoi | roundEnd | gameEnd
  s.drawn = null;
  s.drawMatches = null;
  s.koikoi = [false, false];
  s.lastYakuPoints = [0, 0];
  s.result = null;
  s.log = [`第${s.round}局 開始（親: ${playerName(s.oya)}）`];
  if (s.rules.teshi) checkTeshi(s);
}

// 手四: 手札に同じ月が4枚。くっつき: 手札が同じ月の2枚組4つ。どちらも配った時点で6文の上がり（親が先に見る）
export function handSpecial(hand) {
  const cnt = {};
  for (const id of hand) cnt[card(id).month] = (cnt[card(id).month] || 0) + 1;
  const four = Object.keys(cnt).filter((m) => cnt[m] === 4).map(Number);
  if (four.length) return { name: '手四', months: four };
  const counts = Object.values(cnt);
  if (counts.length === 4 && counts.every((n) => n === 2)) return { name: 'くっつき', months: Object.keys(cnt).map(Number) };
  return null;
}

function checkTeshi(s) {
  for (const p of [s.oya, other(s.oya)]) {
    const sp = handSpecial(s.hands[p]);
    if (!sp) continue;
    s.scores[p] += TESHI_POINTS;
    s.result = { winner: p, base: TESHI_POINTS, points: TESHI_POINTS, yaku: [{ name: sp.name, points: TESHI_POINTS }], special: sp.name, months: sp.months, big: false, doubled: false };
    s.log.push(`${playerName(p)}: ${sp.name}（${sp.months.map((m) => `${m}月`).join('・')}）で${TESHI_POINTS}文`);
    s.phase = 'roundEnd';
    nextOyaOrEnd(s, p);
    return;
  }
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

// 札を場に合わせる。合う札が2枚なら targetId が必須、3枚なら全部取る。
// 合った札は場から外して s.stacks に「重ねた状態」で置く。
function match(s, id, targetId) {
  const matches = fieldMatches(s, id);
  if (matches.length === 0) {
    s.field.push(id);
    return { onto: null, taken: [] };
  }
  let taken;
  if (matches.length === 1 || matches.length === 3) taken = matches;
  else {
    if (!matches.includes(targetId)) throw new Error('取る札を選んでください');
    taken = [targetId];
  }
  s.field = s.field.filter((f) => !taken.includes(f));
  taken.forEach((t, i) => s.stacks.push({ base: t, tops: i === 0 ? [id] : [] }));
  return { onto: taken[0], taken };
}

// アクションを適用する。不正なら例外を投げる。
export function applyAction(s, p, action) {
  const before = s.events;
  s.events = [];
  try {
    run(s, p, action);
  } catch (e) {
    s.events = before;
    throw e;
  }
  s.seq += 1;
}

function run(s, p, action) {
  switch (action.type) {
    case 'play': {
      if (s.phase !== 'play' || s.turn !== p) throw new Error('今はあなたの番ではありません');
      const { cardId, targetId } = action;
      if (!s.hands[p].includes(cardId)) throw new Error('手札にない札です');
      const m = fieldMatches(s, cardId);
      if (m.length === 2 && !m.includes(targetId)) throw new Error('取る札を選んでください');
      s.hands[p] = s.hands[p].filter((h) => h !== cardId);
      const { onto, taken } = match(s, cardId, targetId);
      s.events.push({ t: 'play', p, card: cardId, onto });
      s.log.push(`${playerName(p)}: ${describe(cardId)} を出す${taken.length ? ` → ${taken.map(describe).join('・')} に重ねる` : ''}`);
      drawStep(s, p);
      return;
    }
    case 'drawTarget': {
      if (s.phase !== 'chooseDraw' || s.turn !== p) throw new Error('今は選べません');
      if (!s.drawMatches.includes(action.targetId)) throw new Error('その札は選べません');
      const id = s.drawn;
      const { onto } = match(s, id, action.targetId);
      s.events.push({ t: 'drawMatch', p, card: id, onto });
      s.log.push(`${playerName(p)}: 山札 ${describe(id)} → ${describe(onto)} に重ねる`);
      s.drawn = null;
      s.drawMatches = null;
      collect(s, p);
      return;
    }
    case 'koikoi': {
      if (s.phase !== 'koikoi' || s.turn !== p) throw new Error('今は選べません');
      s.koikoi[p] = true;
      s.lastYakuPoints[p] = yakuPoints(s.captured[p], s.rules);
      s.events.push({ t: 'koikoi', p });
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
        // 再戦は両者が希望したときだけ。片方だけなら希望を記録して待つ
        s.rematch = s.rematch || [false, false];
        if (s.rematch[p]) return;
        s.rematch[p] = true;
        if (!s.rematch[other(p)]) {
          s.log.push(`${playerName(p)}: 再戦を希望`);
          return;
        }
        s.rematch = [false, false];
        s.scores = [0, 0];
        s.round = 0;
        s.oya = 0; // 新しいゲームは部屋を作った人が親
      } else if (s.phase !== 'roundEnd') throw new Error('まだ局は終わっていません');
      startRound(s);
      s.events.push({ t: 'deal' });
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
    // どちらに重ねるかはプレイヤーが選ぶ
    s.drawn = id;
    s.drawMatches = matches;
    s.phase = 'chooseDraw';
    s.events.push({ t: 'draw', p, card: id, onto: null, choose: true });
    s.log.push(`${playerName(p)}: 山札から ${describe(id)} をめくる`);
    return;
  }
  const { onto, taken } = match(s, id);
  s.events.push({ t: 'draw', p, card: id, onto });
  s.log.push(`${playerName(p)}: 山札 ${describe(id)}${taken.length ? ` → ${taken.map(describe).join('・')} に重ねる` : ' を場に置く'}`);
  collect(s, p);
}

// 重ねた札をまとめて取り札へ
function collect(s, p) {
  const cards = s.stacks.flatMap((st) => [st.base, ...st.tops]);
  s.stacks = [];
  if (cards.length) {
    s.captured[p].push(...cards);
    s.events.push({ t: 'capture', p, cards });
  }
  const pts = yakuPoints(s.captured[p], s.rules);
  if (pts > s.lastYakuPoints[p]) {
    // 新しい役ができた（または役が伸びた）
    if (s.hands[p].length === 0) return finishRound(s, p); // 手札が無ければ自動であがり
    s.phase = 'koikoi';
    return;
  }
  endTurn(s);
}

// 点数の決まり
export const OYAKEN_POINTS = 6; // 最後までどちらも上がらなかったときに親がもらう点（親権）
export const BIG_HAND = 7; // この点以上の役で上がると2倍

function endTurn(s) {
  if (s.hands[0].length === 0 && s.hands[1].length === 0) {
    // 最後までどちらも上がらなかった: 親権で親に6文、親はそのまま
    s.scores[s.oya] += OYAKEN_POINTS;
    s.result = { winner: null, oyaken: true, oya: s.oya, points: OYAKEN_POINTS, yaku: [] };
    s.log.push(`流局 — 親権で${playerName(s.oya)}（親）に${OYAKEN_POINTS}文`);
    s.phase = 'roundEnd';
    nextOyaOrEnd(s, s.oya);
    return;
  }
  s.turn = other(s.turn);
  s.phase = 'play';
}

function finishRound(s, p) {
  const yaku = computeYaku(s.captured[p], s.rules);
  const base = yaku.reduce((a, y) => a + y.points, 0);
  const big = base >= BIG_HAND; // 7文以上は2倍
  const doubled = s.koikoi[other(p)]; // 相手がこいこいしていたら2倍（重なれば4倍）
  const points = base * (big ? 2 : 1) * (doubled ? 2 : 1);
  s.scores[p] += points;
  s.result = { winner: p, base, points, yaku, big, doubled };
  s.events.push({ t: 'stop', p });
  s.log.push(`${playerName(p)}: あがり！ ${points}文${big || doubled ? `（${base}文${big ? '×2' : ''}${doubled ? '×2' : ''}）` : ''}`);
  s.phase = 'roundEnd';
  nextOyaOrEnd(s, p); // 上がった人が次の親
}

function nextOyaOrEnd(s, nextOya) {
  s.oya = nextOya;
  if (s.round >= s.totalRounds) s.phase = 'gameEnd';
}

const describe = (id) => `${card(id).month}月${card(id).name}`;

// ===== 役判定 =====
export function computeYaku(ids, rules = DEFAULT_RULES) {
  const cs = ids.map(card);
  const has = (tag) => cs.some((c) => c.tag === tag);
  const count = (type) => cs.filter((c) => c.type === type).length;
  const yaku = [];

  const hikari = count('hikari');
  const rain = has('ame');
  if (hikari === 5) yaku.push({ name: '五光', points: 10 });
  else if (hikari === 4) yaku.push(rain ? { name: '雨四光', points: 7 } : { name: '四光', points: 8 });
  else if (hikari === 3 && !rain) yaku.push({ name: '三光', points: 5 });

  // 花見・月見で一杯（「花見・月見なし」なら無し。「雨流れ」なら雨の札を持つと無効）
  const sakeOk = !rules.noSake && !(rules.ameNagare && rain);
  if (sakeOk && has('sakura') && has('sakazuki')) yaku.push({ name: '花見で一杯', points: 5 });
  if (sakeOk && has('tsuki') && has('sakazuki')) yaku.push({ name: '月見で一杯', points: 5 });

  const tane = count('tane');
  // 公式の役一覧どおり: 猪鹿蝶ができたらタネは数えない（猪鹿蝶の点にタネ 1 枚ごとの +1 が入っている）
  const isc = has('inoshishi') && has('shika') && has('cho');
  if (isc) yaku.push({ name: '猪鹿蝶', points: 5 + (tane - 3) });
  else if (tane >= 5) yaku.push({ name: 'タネ', points: tane - 4 });

  const aka = cs.filter((c) => c.tag === 'akatan').length === 3;
  const ao = cs.filter((c) => c.tag === 'aotan').length === 3;
  const tan = count('tan');
  if (aka && ao) yaku.push({ name: '赤短・青短の重複', points: 10 + (tan - 6) });
  else if (aka) yaku.push({ name: '赤短', points: 5 + (tan - 3) });
  else if (ao) yaku.push({ name: '青短', points: 5 + (tan - 3) });
  // 赤短・青短ができたらタンは数えない（同じく短冊 1 枚ごとの +1 が入っている）
  else if (tan >= 5) yaku.push({ name: 'タン', points: tan - 4 });

  const kasu = count('kasu') + (rules.kikuKasu && has('sakazuki') ? 1 : 0); // 菊に盃をカスにも数える
  if (kasu >= 10) yaku.push({ name: 'カス', points: kasu - 9 });

  return yaku;
}

export const yakuPoints = (ids, rules) => computeYaku(ids, rules).reduce((a, y) => a + y.points, 0);

// ===== 役の進み具合（あと少しでできる役を、取り札の山の下に灰色で示すため） =====
// mine: 自分の取り札、theirs: 相手の取り札（相手が取った札が必要な役は、もうできないので出さない）
// 戻り値: { hikari: [...], tane: [...], tan: [...], kasu: [...] }
//   各要素 { text, missing: [札ID] }。missing は「足りない札」で、その札が入る山に灰色の影で描く。
const TAG_ID = Object.fromEntries(CARDS.filter((c) => c.tag && !['akatan', 'aotan'].includes(c.tag)).map((c) => [c.tag, c.id]));
const AKATAN = CARDS.filter((c) => c.tag === 'akatan').map((c) => c.id);
const AOTAN = CARDS.filter((c) => c.tag === 'aotan').map((c) => c.id);

export function yakuHints(mine, theirs, rules = DEFAULT_RULES) {
  rules = normRules(rules);
  const have = new Set(mine);
  const gone = new Set(theirs);
  const done = new Set(computeYaku(mine, rules).map((y) => y.name));
  const out = { hikari: [], tane: [], tan: [], kasu: [] };
  const groupOf = (id) => card(id).type;
  const count = (type) => mine.filter((id) => card(id).type === type).length;

  // 決まった札をそろえる役: 1枚以上あり、足りない札が2枚以下で、相手に取られていないもの
  const named = (name, ids) => {
    if (done.has(name)) return;
    const missing = ids.filter((id) => !have.has(id));
    if (missing.length === 0) return; // もうそろっている（赤短・青短の重複など、別の名前で成立している）
    const got = ids.length - missing.length;
    if (got === 0 || missing.length > 2 || missing.some((id) => gone.has(id))) return;
    // 文字は「最初に足りない札」の山に、影はそれぞれの札の山に出す
    const text = `${name} ${got}/${ids.length}`;
    out[groupOf(missing[0])].push({ text, missing: [missing[0]] });
    for (const id of missing.slice(1)) out[groupOf(id)].push({ text: '', missing: [id] });
  };
  named('猪鹿蝶', [TAG_ID.inoshishi, TAG_ID.shika, TAG_ID.cho]);
  named('赤短', AKATAN);
  named('青短', AOTAN);
  if (!rules.noSake && !(rules.ameNagare && have.has(TAG_ID.ame))) {
    named('花見で一杯', [TAG_ID.sakura, TAG_ID.sakazuki]);
    named('月見で一杯', [TAG_ID.tsuki, TAG_ID.sakazuki]);
  }

  // 光札: 雨（小野道風）以外で三光、そろえば四光へ
  const lights = ['tsuru', 'sakura', 'tsuki', 'houou'].map((t) => TAG_ID[t]);
  const lightsHave = lights.filter((id) => have.has(id)).length;
  const lightsLeft = lights.filter((id) => !have.has(id) && !gone.has(id)).length;
  if (!done.has('三光') && !done.has('四光') && !done.has('雨四光') && !done.has('五光') && lightsHave >= 1 && lightsHave + lightsLeft >= 3) {
    out.hikari.push({ text: `三光 ${lightsHave}/3`, missing: [] });
  }

  // 枚数でできる役: あと少し（タネ・タンは3枚から、カスは6枚から）
  const counted = (type, name, need, from) => {
    const n = count(type);
    if (n >= from && n < need) out[type].push({ text: `${name} ${n}/${need}`, missing: [] });
  };
  counted('tane', 'タネ', 5, 3);
  counted('tan', 'タン', 5, 3);
  // カス（菊に盃もカスに数えるときは、タネの盃も1枚として足す）
  const kasuN = count('kasu') + (rules.kikuKasu && have.has(TAG_ID.sakazuki) ? 1 : 0);
  if (kasuN >= 6 && kasuN < 10) out.kasu.push({ text: `カス ${kasuN}/10`, missing: [] });
  return out;
}

// プレイヤーpに見せてよい情報だけを返す（相手の手札と山札の中身は隠す）
export function viewFor(s, p) {
  return {
    me: p,
    seq: s.seq,
    events: s.events,
    scores: s.scores,
    round: s.round,
    totalRounds: s.totalRounds,
    rules: s.rules,
    oya: s.oya,
    turn: s.turn,
    phase: s.phase,
    hand: s.hands[p],
    oppHandCount: s.hands[other(p)].length,
    field: s.field,
    stacks: s.stacks,
    deckCount: s.deck.length,
    captured: s.captured,
    drawn: s.drawn,
    drawMatches: s.drawMatches,
    koikoi: s.koikoi,
    yaku: [computeYaku(s.captured[0], s.rules), computeYaku(s.captured[1], s.rules)],
    result: s.result,
    rematch: s.rematch || [false, false],
    log: s.log.slice(-12),
  };
}
