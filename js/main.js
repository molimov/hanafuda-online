import { CARDS } from './cards.js';
import { cardFace, preloadCards } from './cardface.js';
import { newGame, applyAction, viewFor, BIG_HAND, RULE_LABELS, DEAL_LABELS, normRules } from './game.js';
import * as AI from './ai.js';
import { Board, wait } from './board.js';
import * as fx from './fx.js';
import * as sound from './sound.js';

const $ = (id) => document.getElementById(id);
const PREFIX = 'hanafuda-koikoi-';
const KANJI = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];

// ===== 通信 =====
// ホスト（部屋を作った人）がゲーム状態を持ち、ゲストは操作だけを送る。
let peer = null;
let conn = null;
let isHost = false;
let state = null; // ホストのみ
let view = null; // 最新の状態（アニメーション再生後に確定）
let selected = null; // 合う札が2枚ある手札を選んだとき
let sending = false; // 操作を送ってから結果が届くまで

// ===== 部屋のルール =====
function chosenRules() {
  const r = {};
  document.querySelectorAll('.rules-set input[data-rule]').forEach((el) => (r[el.dataset.rule] = el.checked));
  r.dealMode = (document.querySelector('.rules-set input[name="deal"]:checked') || {}).value || 'random';
  return normRules(r);
}

export function rulesText(rules) {
  const on = Object.keys(RULE_LABELS).filter((k) => rules[k]).map((k) => RULE_LABELS[k]);
  if (rules.dealMode && rules.dealMode !== 'random') on.push(`配り方: ${DEAL_LABELS[rules.dealMode]}`);
  return on.length ? on.join('・') : '基本ルール';
}

function syncRulesSummary() {
  $('rules-summary').textContent = rulesText(chosenRules());
}

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

let roomRules = normRules();

function createRoom() {
  isHost = true;
  roomRules = chosenRules();
  $('wait-rules').textContent = `ルール: ${rulesText(roomRules)}`;
  const code = randomCode();
  peer = new Peer(PREFIX + code);
  lobbyMsg('');
  $('btn-create').disabled = true;
  peer.on('open', () => {
    $('invite-url').value = `${location.origin}${location.pathname}#${code}`;
    $('room-code').textContent = code;
    $('lobby-start').hidden = true;
    $('lobby-wait').hidden = false;
  });
  peer.on('connection', (c) => {
    if (conn && conn.open) {
      c.on('open', () => {
        c.send({ type: 'full' });
        setTimeout(() => c.close(), 500);
      });
      return;
    }
    conn = c;
    conn.on('open', () => {
      if (!state) state = newGame(Math.random, roomRules);
      showTable();
      broadcast();
    });
    conn.on('data', (msg) => msg.type === 'action' && doAction(1, msg.action));
    conn.on('close', () => toast('相手との接続が切れました'));
  });
  peer.on('error', onPeerError);
}

function joinRoom(code) {
  isHost = false;
  code = code.trim().toUpperCase();
  if (!code) return;
  lobbyMsg('接続しています…');
  peer = new Peer();
  peer.on('open', () => {
    conn = peer.connect(PREFIX + code, { reliable: true });
    conn.on('data', onGuestData);
    conn.on('close', () => toast('相手との接続が切れました'));
  });
  peer.on('error', onPeerError);
}

function onPeerError(err) {
  const msg =
    {
      'peer-unavailable': 'その部屋が見つかりません。招待コードを確かめてください。',
      'unavailable-id': '部屋をつくれませんでした。もう一度押してください。',
      network: 'インターネットに接続できません。',
    }[err.type] || `接続できませんでした（${err.type}）`;
  $('btn-create').disabled = false;
  lobbyMsg(msg);
  toast(msg);
}

function onGuestData(msg) {
  if (msg.type === 'state') {
    showTable();
    receive(msg.view);
  } else if (msg.type === 'error') {
    sending = false;
    toast(msg.message);
  } else if (msg.type === 'full') lobbyMsg('この部屋はすでに二人そろっています。');
}

function doAction(p, action) {
  try {
    applyAction(state, p, action);
  } catch (e) {
    if (p === 0) {
      sending = false;
      toast(e.message);
    } else conn.send({ type: 'error', message: e.message });
    return;
  }
  broadcast();
}

function broadcast() {
  receive(viewFor(state, 0));
  if (conn && conn.open) conn.send({ type: 'state', view: viewFor(state, 1) });
  if (botMode) scheduleBot();
}

// ===== 動作確認用: ?cpu を付けると、相手を簡単なCPUにして一人で動かせる =====
// ===== CPU 戦 =====
// あなたがホスト（親から）、CPU は相手側（プレイヤー1）。CPU は js/ai.js の考えで打つ。
const params = new URLSearchParams(location.search);
const labMode = params.has('lab');
let botMode = false;
let botLevel = 'normal';
let botBusy = false;

function scheduleBot() {
  const s = state;
  if (botBusy || s.turn !== 1 || !['play', 'chooseDraw', 'koikoi'].includes(s.phase)) return;
  botBusy = true;
  const seq = s.seq;
  board.queue.then(() => wait(650)).then(() => {
    botBusy = false;
    if (s.turn !== 1 || s.seq !== seq) return;
    const action = AI.decide(s, 1, botLevel);
    if (action) doAction(1, action);
  });
}

function startCpu(level, rules) {
  isHost = true;
  botMode = true;
  botLevel = level;
  roomRules = rules;
  const name = `CPU（${AI.LEVELS[level]}）`;
  $('opp-name').textContent = name;
  $('score-opp-name').textContent = 'CPU';
  state = newGame(Math.random, rules);
  showTable();
  broadcast();
}

function send(action) {
  if (sending) return;
  sending = true;
  selected = null;
  $('modal').hidden = true;
  board.decorate({});
  if (isHost) doAction(0, action);
  else conn.send({ type: 'action', action });
}

// ===== 卓 =====
const board = new Board({
  table: $('table'),
  layer: $('cards-layer'),
  zones: {
    oppHand: $('z-opp-hand'),
    oppCap: $('z-opp-cap'),
    deck: $('z-deck'),
    reveal: $('z-reveal'),
    field: $('z-field'),
    myCap: $('z-my-cap'),
    myHand: $('z-my-hand'),
    deckCount: $('deck-count'),
  },
  hooks: {
    onCardClick,
    onHover,
    onSettled,
    announce,
    land: onLand,
    yaku: onYaku,
    sound: (name) => sound[name] && sound[name](),
  },
});

// 札が場に着いたとき: パチンとランク別の演出
function onLand(id, el) {
  const card = CARDS[id];
  sound.pachin(card.type === 'hikari' ? 1.35 : 1);
  sound.landExtra(card.type);
  fx.land(el, card);
}

// 役ができたとき: 全画面の演出と役の音（点数で派手さが上がる）
async function onYaku(list, who) {
  const names = [...list].sort((a, b) => b.points - a.points).map((y) => y.name);
  const points = list.reduce((a, y) => a + y.points, 0);
  sound.yaku(names, points);
  await fx.yaku({ names, points, who });
}

function receive(v) {
  sending = false;
  // 新しい手が届いたら、前の状態のダイアログは閉じる（必要なら再生後にまた開く）
  if (!view || v.phase !== view.phase || v.round !== view.round) $('modal').hidden = true;
  sizeTable();
  updateHead(v, true);
  board.update(v);
}

// 札の大きさを画面に合わせて決める
function sizeTable() {
  const t = $('table');
  const narrow = window.innerWidth <= 820;
  let w;
  if (narrow) {
    // 縦: 見出し・相手・場（3段）・自分の取り札・手札が、画面の高さにちょうど収まる札の大きさ
    const byHeight = (window.innerHeight - 246) / 5.6 / 1.6875;
    const byWidth = (window.innerWidth - 40) / 6.9;
    w = Math.min(byHeight, byWidth, 64);
  }
  else {
    const avail = t.clientWidth - 44 - 254 - 46;
    w = Math.min(avail / 11.95, (window.innerHeight - 360) / 7.95);
  }
  w = Math.max(narrow ? 28 : 44, Math.min(84, w));
  t.style.setProperty('--cw', `${Math.floor(w)}px`);
}
window.addEventListener('resize', () => {
  sizeTable();
  if (board.model) board.render({ instant: true });
});

const isMyTurn = (v) => v.turn === v.me;

function updateHead(v, early = false) {
  const me = v.me;
  $('round-info').textContent = `第${KANJI[v.round] ?? v.round}局 ／ ${KANJI[v.totalRounds] ?? v.totalRounds}局`;
  $('rules-info').textContent = `ルール: ${rulesText(normRules(v.rules))}`;
  $('oya-info').textContent = `親　${v.oya === me ? 'あなた' : '相手'}`;
  if (early) return; // 点数や手番はアニメーションが終わってから更新する
  $('score-me').textContent = v.scores[me];
  $('score-opp').textContent = v.scores[1 - me];
  const ended = v.phase === 'roundEnd' || v.phase === 'gameEnd';
  const turn = $('turn');
  turn.textContent = ended ? '局の終わり' : isMyTurn(v) ? 'あなたの番' : '相手の番';
  turn.classList.toggle('mine', !ended && isMyTurn(v));
  $('opp-koikoi').hidden = !v.koikoi[1 - me];
  $('my-koikoi').hidden = !v.koikoi[me];
  const yakuText = (list) => list.map((y) => `${y.name} ${y.points}文`).join('　');
  $('my-yaku').textContent = yakuText(v.yaku[me]);
  $('opp-yaku').textContent = yakuText(v.yaku[1 - me]);
}

function onSettled(v) {
  view = v;
  updateHead(v);
  const [meName, oppName] = v.me === 0 ? ['ホスト', 'ゲスト'] : ['ゲスト', 'ホスト'];
  $('log').innerHTML = v.log
    .map((l) => l.replaceAll(meName, 'あなた').replaceAll(oppName, '相手'))
    .map((l) => `<div>${escapeHtml(l)}</div>`)
    .join('');
  $('log').scrollTop = $('log').scrollHeight;
  refreshMarks();
  renderModal(v);
}

function matchesIn(field, id) {
  return field.filter((f) => CARDS[f].month === CARDS[id].month);
}

// スマホ: 1回目のタップで手札を持ち上げて合う札を光らせ、もう一度タップ（またはダブルタップ）で出す
let armed = null;

function refreshMarks(hoverId = null) {
  const v = view;
  if (!v || board.busy) return;
  const canPlay = isMyTurn(v) && v.phase === 'play' && !sending;
  const choosingDraw = isMyTurn(v) && v.phase === 'chooseDraw' && !sending;
  if (!canPlay || (armed != null && !v.hand.includes(armed))) armed = null;
  let targets = [];
  if (selected != null) targets = matchesIn(v.field, selected);
  else if (choosingDraw) targets = v.drawMatches;
  const focus = hoverId ?? armed;
  const glow = focus != null && canPlay && selected == null ? matchesIn(v.field, focus) : [];
  board.decorate({ playable: canPlay ? v.hand : [], targets, selected, glow, armed });

  const armedMatches = armed != null ? matchesIn(v.field, armed).length : 0;
  $('hint').textContent =
    selected != null
      ? '重ねる札を場から選んでください。手札をもう一度押すと取り消せます。'
      : armed != null
        ? armedMatches ? `光っている札と重なります。もう一度タップで出します。` : '合う札がありません。もう一度タップで場に出します。'
      : choosingDraw
        ? 'めくった札を、どちらに重ねるか選んでください。'
        : canPlay
          ? '手札から一枚出してください。'
          : v.phase === 'play' || v.phase === 'chooseDraw'
            ? '相手の番です。'
            : '';
}

function onHover(id, on) {
  if (!view || !view.hand.includes(id)) return;
  refreshMarks(on ? id : null);
}

function onCardClick(id, kind = 'mouse') {
  const v = view;
  if (!v || board.busy || sending) return;
  if (isMyTurn(v) && v.phase === 'play' && v.hand.includes(id)) {
    // 指で触ったときは、1回目は「選ぶ」だけ（2回目で出す）
    if (kind === 'touch' && selected == null && armed !== id) {
      armed = id;
      refreshMarks();
      return;
    }
    armed = null;
    if (selected === id) {
      selected = null;
      refreshMarks();
      return;
    }
    const m = matchesIn(v.field, id);
    if (m.length === 2) {
      selected = id;
      refreshMarks();
      return;
    }
    send({ type: 'play', cardId: id });
    return;
  }
  if (selected != null && matchesIn(v.field, selected).includes(id)) {
    send({ type: 'play', cardId: selected, targetId: id });
    return;
  }
  if (v.phase === 'chooseDraw' && isMyTurn(v) && v.drawMatches.includes(id)) {
    send({ type: 'drawTarget', targetId: id });
  }
}

// 卓の中央に役名・こいこいを掲げる
async function announce(text, who) {
  const el = $('announce');
  el.querySelector('.who').textContent = who;
  el.querySelector('.name').textContent = text;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  await wait(1650);
  el.classList.remove('show');
}

// ===== ダイアログ =====
function renderModal(v) {
  const me = v.me;
  const actions = $('modal-actions');
  actions.innerHTML = '';
  const button = (label, cls, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.className = `btn ${cls}`;
    b.onclick = fn;
    actions.appendChild(b);
    return b;
  };
  const total = (list) => list.reduce((a, y) => a + y.points, 0);
  const yakuList = (list) => `<ul class="yaku-list">${list.map((y) => `<li>${y.name}<span>${y.points}文</span></li>`).join('')}</ul>`;
  let first = null;

  // 上がったときの点: 7文以上は2倍、相手がこいこいしていたらさらに2倍
  const scoring = (base, oppKoikoi) => {
    const big = base >= BIG_HAND;
    const pts = base * (big ? 2 : 1) * (oppKoikoi ? 2 : 1);
    const why = [big ? `${BIG_HAND}文以上で2倍` : '', oppKoikoi ? 'こいこい返しで2倍' : ''].filter(Boolean).join('・');
    return { pts, why };
  };
  const oyaName = (p) => (p === me ? 'あなた' : '相手');

  if (v.phase === 'koikoi' && v.turn === me) {
    const base = total(v.yaku[me]);
    const { pts, why } = scoring(base, v.koikoi[1 - me]);
    $('modal-eyebrow').textContent = '役ができました';
    $('modal-title').textContent = '勝負か、こいこいか';
    $('modal-body').innerHTML =
      yakuList(v.yaku[me]) +
      `<p class="total"><strong>${pts}</strong><span>文</span></p>` +
      (why ? `<p class="note">${base}文 → ${why}</p>` : '') +
      `<p class="note">こいこいすると続けて役を伸ばせます。ただし相手が先に上がると、相手の得点が倍になります。</p>`;
    first = button('勝負する', 'btn-shu', () => send({ type: 'stop' }));
    button('こいこい', 'btn-line', () => send({ type: 'koikoi' }));
  } else if (v.phase === 'roundEnd' || v.phase === 'gameEnd') {
    const r = v.result;
    let body = '';
    if (r.winner == null) {
      $('modal-eyebrow').textContent = `第${KANJI[v.round]}局`;
      $('modal-title').textContent = '流局';
      body =
        `<p class="note">最後までどちらも上がれませんでした。親権で親（${oyaName(r.oya)}）に入ります。</p>` +
        `<p class="total"><strong>${r.points}</strong><span>文</span></p>` +
        `<p class="note">親は${oyaName(r.oya)}のままです。</p>`;
    } else {
      $('modal-eyebrow').textContent = `第${KANJI[v.round]}局`;
      $('modal-title').textContent = r.winner === me ? 'あなたの上がり' : '相手の上がり';
      const why = r.special
        ? `${r.special}（${r.months.map((m) => `${m}月`).join('・')}）で配られた時点の上がり`
        : [r.big ? `${BIG_HAND}文以上で2倍` : '', r.doubled ? 'こいこい返しで2倍' : ''].filter(Boolean).join('・');
      body =
        yakuList(r.yaku) +
        `<p class="total"><strong>${r.points}</strong><span>文</span></p>` +
        (why ? `<p class="note">${r.special ? why : `${r.base}文 → ${why}`}</p>` : '') +
        (v.phase === 'roundEnd' ? `<p class="note">次の親は${oyaName(r.winner)}です。</p>` : '');
    }
    if (v.phase === 'gameEnd') {
      const a = v.scores[me];
      const b = v.scores[1 - me];
      body += `<p class="final">${a > b ? 'あなたの勝ち' : a < b ? '相手の勝ち' : '引き分け'}　${a}文 対 ${b}文</p>`;
    }
    $('modal-body').innerHTML = body;
    first = button(v.phase === 'gameEnd' ? 'もう一度遊ぶ' : '次の局へ', 'btn-shu', () => send({ type: 'next' }));
  } else if (v.phase === 'koikoi') {
    $('modal-eyebrow').textContent = '相手に役ができました';
    $('modal-title').textContent = '相手が考えています';
    $('modal-body').innerHTML = `${yakuList(v.yaku[1 - me])}<p class="note">勝負するか、こいこいで続けるかを選んでいます。</p>`;
  } else {
    $('modal').hidden = true;
    return;
  }
  $('modal').hidden = false;
  if (first) first.focus({ preventScroll: true });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ===== 画面 =====
function showTable() {
  if (!$('table').hidden) return;
  $('lobby').hidden = true;
  $('table').hidden = false;
  document.body.classList.add('in-game');
  sizeTable();
}

function lobbyMsg(t) {
  $('lobby-msg').textContent = t;
}

let toastTimer;
function toast(t) {
  const el = $('toast');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3200);
}

// ロビーの扇（各月の代表札を一枚ずつ）
function buildFan() {
  const fan = $('fan');
  const ids = [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44];
  ids.forEach((id, i) => {
    const el = document.createElement('div');
    el.className = 'fan-card';
    el.style.setProperty('--r', `${-33 + (66 / 11) * i}deg`);
    el.style.transitionDelay = `${i * 45}ms`;
    el.innerHTML = cardFace(id);
    fan.appendChild(el);
  });
  requestAnimationFrame(() => requestAnimationFrame(() => fan.classList.add('open')));
}

$('btn-create').addEventListener('click', createRoom);
$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  joinRoom($('join-code').value);
});
$('btn-copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('invite-url').value);
  $('btn-copy').textContent = 'コピーしました';
  setTimeout(() => ($('btn-copy').textContent = 'リンクをコピー'), 2000);
});

fx.initFx();
// スマホ: 記録を開く・閉じる
$('btn-log').addEventListener('click', () => {
  const open = $('table').querySelector('.log-panel').classList.toggle('open');
  $('btn-log').setAttribute('aria-expanded', String(open));
});
// 札以外のところをタップしたら、選んでいた手札をおろす
document.addEventListener('pointerdown', (ev) => {
  if (armed != null && !ev.target.closest('.c')) {
    armed = null;
    refreshMarks();
  }
});
document.querySelectorAll('.rules-set input').forEach((el) => el.addEventListener('change', syncRulesSummary));
preloadCards();
buildFan();

// 効果音のオン・オフ
const soundBtn = $('btn-sound');
const syncSoundBtn = () => {
  soundBtn.setAttribute('aria-pressed', String(sound.isEnabled()));
  soundBtn.textContent = sound.isEnabled() ? '音 あり' : '音 なし';
};
soundBtn.addEventListener('click', () => {
  sound.setEnabled(!sound.isEnabled());
  syncSoundBtn();
  if (sound.isEnabled()) sound.pachin(0.8);
});
syncSoundBtn();

// 演出の試験台（?lab）: 着地・役・音をボタンで出して、みんなで相談するため
function buildLab() {
  const sample = (type) => ({ type, name: type === 'tan-blue' ? '青短' : '', ...(type === 'tan-blue' ? { type: 'tan' } : {}) });
  const fieldEl = () => {
    const id = board.model && board.model.field[0];
    return id != null ? board.els.get(String(id)) : null;
  };
  const yakuList = [['カス', 1], ['タネ', 1], ['タン', 1], ['赤短', 5], ['青短', 5], ['猪鹿蝶', 5], ['花見で一杯', 5], ['月見で一杯', 5], ['三光', 5], ['雨四光', 7], ['四光', 8], ['赤短・青短の重複', 10], ['五光', 10]];
  const panel = document.createElement('div');
  panel.className = 'lab';
  panel.innerHTML = `<button class="lab-toggle" type="button">演出の試験台 ▾</button><h3>着地（場の左上の札で）</h3><div class="row" data-g="land"></div>
    <h3>役（全画面）</h3><div class="row" data-g="yaku"></div>
    <h3>音</h3><div class="row" data-g="sound"></div>`;
  const add = (g, label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = fn;
    panel.querySelector(`[data-g="${g}"]`).appendChild(b);
  };
  [['光札', 'hikari'], ['タネ', 'tane'], ['短冊', 'tan'], ['青短', 'tan-blue'], ['カス', 'kasu']].forEach(([label, type]) => add('land', label, () => {
    const card = sample(type);
    sound.pachin(card.type === 'hikari' ? 1.35 : 1);
    sound.landExtra(card.type);
    fx.land(fieldEl(), card);
  }));
  yakuList.forEach(([name, pts]) => add('yaku', `${name} ${pts}`, () => onYaku([{ name, points: pts }], 'あなた')));
  [['パチン', () => sound.pachin()], ['めくり', sound.flip], ['取る', sound.swish], ['配る', sound.deal], ['こいこい', sound.koikoi], ['勝負', sound.shoubu]].forEach(([l, f]) => add('sound', l, f));
  panel.querySelector('.lab-toggle').onclick = () => panel.classList.toggle('closed');
  document.body.appendChild(panel);

  // ?lab&fire=光札 / ?lab&fire=五光 のように、読み込み後に自動で出す（確認・共有用）
  const fire = params.get('fire');
  if (fire) {
    const go = () => {
      // 配り終わって卓が落ち着いてから
      if (board.busy || !board.model) return setTimeout(go, 100);
      const btn = [...panel.querySelectorAll('button')].find((b) => b.textContent === fire || b.textContent.startsWith(`${fire} `));
      if (btn) btn.click();
    };
    setTimeout(go, Number(params.get('at') || 2200));
  }
}
if (labMode) buildLab();

// 招待リンク（#コード）から開いた場合は自動で参加
const hashCode = location.hash.slice(1);
$('btn-cpu').addEventListener('click', () => {
  const level = (document.querySelector('input[name="cpu-level"]:checked') || {}).value || 'normal';
  startCpu(level, chosenRules());
});

// 確認用: ?cpu=strong&rules=teshi,twelve&deal=big のように URL でも始められる（?lab は演出の試験台つき）
if (params.has('cpu') || labMode) {
  const fromUrl = Object.fromEntries((params.get('rules') || '').split(',').filter(Boolean).map((k) => [k, true]));
  if (params.get('deal')) fromUrl.dealMode = params.get('deal');
  const lv = params.get('cpu');
  startCpu(AI.LEVELS[lv] ? lv : 'normal', normRules(fromUrl));
} else if (hashCode) {
  $('join-code').value = hashCode;
  joinRoom(hashCode);
}

// 招待リンクを開き直した（#以降だけ変わった）場合は読み込み直して参加し直す
window.addEventListener('hashchange', () => location.reload());
