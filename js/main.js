import { CARDS, MONTHS, TYPE_LABEL } from './cards.js';
import { newGame, applyAction, viewFor } from './game.js';

const $ = (id) => document.getElementById(id);
const PREFIX = 'hanafuda-koikoi-';

// ===== 通信 =====
// ホスト（部屋を作った人）がゲーム状態を持ち、ゲストは操作だけを送る。
let peer = null;
let conn = null;
let isHost = false;
let state = null; // ホストのみ
let view = null; // 自分に見えている状態
let selected = null; // 2枚合う札を選んだ時の手札

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function createRoom() {
  isHost = true;
  const code = randomCode();
  peer = new Peer(PREFIX + code);
  lobbyMsg('部屋を作成中…');
  peer.on('open', () => {
    lobbyMsg('');
    const url = `${location.origin}${location.pathname}#${code}`;
    $('invite-url').value = url;
    $('room-code').textContent = code;
    $('lobby-start').hidden = true;
    $('lobby-wait').hidden = false;
  });
  peer.on('connection', (c) => {
    if (conn && conn.open) {
      c.on('open', () => { c.send({ type: 'full' }); setTimeout(() => c.close(), 500); });
      return;
    }
    conn = c;
    conn.on('open', () => {
      if (!state) state = newGame();
      showTable();
      broadcast();
    });
    conn.on('data', onHostData);
    conn.on('close', () => toast('相手との接続が切れました'));
  });
  peer.on('error', onPeerError);
}

function joinRoom(code) {
  isHost = false;
  code = code.trim().toUpperCase();
  if (!code) return;
  lobbyMsg('接続中…');
  peer = new Peer();
  peer.on('open', () => {
    conn = peer.connect(PREFIX + code, { reliable: true });
    conn.on('data', onGuestData);
    conn.on('close', () => toast('相手との接続が切れました'));
  });
  peer.on('error', onPeerError);
}

function onPeerError(err) {
  const msg = {
    'peer-unavailable': 'その部屋が見つかりません。コードを確認してください。',
    'unavailable-id': 'コードが重複しました。もう一度作り直してください。',
    network: 'ネットワークに接続できません。',
  }[err.type] || `接続エラー: ${err.type}`;
  lobbyMsg(msg);
  toast(msg);
}

// ホスト側: ゲストからの操作を受け取る
function onHostData(msg) {
  if (msg.type === 'action') doAction(1, msg.action);
}

// ゲスト側: ホストから状態を受け取る
function onGuestData(msg) {
  if (msg.type === 'state') {
    view = msg.view;
    showTable();
    render();
  } else if (msg.type === 'error') toast(msg.message);
  else if (msg.type === 'full') lobbyMsg('この部屋はすでに満員です。');
}

function doAction(p, action) {
  try {
    applyAction(state, p, action);
  } catch (e) {
    if (p === 0) toast(e.message);
    else conn.send({ type: 'error', message: e.message });
    return;
  }
  broadcast();
}

function broadcast() {
  view = viewFor(state, 0);
  render();
  if (conn && conn.open) conn.send({ type: 'state', view: viewFor(state, 1) });
}

function send(action) {
  selected = null;
  if (isHost) doAction(0, action);
  else conn.send({ type: 'action', action });
}

// ===== 描画 =====
function cardEl(id, opts = {}) {
  const c = CARDS[id];
  const m = MONTHS[c.month];
  const el = document.createElement('div');
  el.className = `card t-${c.type}${c.tag ? ` g-${c.tag}` : ''}`;
  el.style.setProperty('--mc', m.color);
  el.dataset.id = id;
  el.title = `${c.month}月 ${m.name}（${c.name}）`;
  el.innerHTML = `
    <span class="mon">${c.month}月</span>
    <span class="plant">${m.name}</span>
    ${c.type === 'tan' ? `<span class="strip ${c.tag || 'plain'}">${c.tag === 'akatan' ? 'あ' : c.tag === 'aotan' ? '青' : ''}</span>` : ''}
    ${c.type === 'hikari' ? '<span class="sun"></span>' : ''}
    <span class="kind">${c.type === 'kasu' ? '' : c.name.replace(m.name + 'に', '')}</span>
    <span class="badge">${TYPE_LABEL[c.type]}</span>`;
  if (opts.onClick) {
    el.classList.add('clickable');
    el.addEventListener('click', opts.onClick);
  }
  return el;
}

function backEl() {
  const el = document.createElement('div');
  el.className = 'card back';
  return el;
}

function renderCaptured(container, ids, yaku) {
  container.innerHTML = '';
  for (const type of ['hikari', 'tane', 'tan', 'kasu']) {
    const group = ids.filter((id) => CARDS[id].type === type);
    const g = document.createElement('div');
    g.className = 'cap-group';
    g.innerHTML = `<span class="cap-label">${TYPE_LABEL[type]} ${group.length}</span>`;
    const row = document.createElement('div');
    row.className = 'cap-row';
    group.forEach((id) => row.appendChild(cardEl(id)));
    g.appendChild(row);
    container.appendChild(g);
  }
  const y = document.createElement('div');
  y.className = 'yaku-list';
  y.textContent = yaku.length ? yaku.map((x) => `${x.name} ${x.points}点`).join(' / ') : '';
  container.appendChild(y);
}

function render() {
  if (!view) return;
  const v = view;
  const me = v.me;
  const opp = 1 - me;
  const myTurn = v.turn === me;

  $('round-info').textContent = `第${v.round}局 / 全${v.totalRounds}局　親: ${v.oya === me ? 'あなた' : '相手'}`;
  $('score-info').textContent = `あなた ${v.scores[me]}点 − 相手 ${v.scores[opp]}点`;
  $('turn-info').textContent = v.phase === 'roundEnd' || v.phase === 'gameEnd' ? '局終了' : myTurn ? 'あなたの番' : '相手の番';
  $('turn-info').classList.toggle('mine', myTurn);

  // 相手
  $('opp-hand').innerHTML = '';
  for (let i = 0; i < v.oppHandCount; i++) $('opp-hand').appendChild(backEl());
  renderCaptured($('opp-captured'), v.captured[opp], v.yaku[opp]);
  $('opp-koikoi').hidden = !v.koikoi[opp];
  $('my-koikoi').hidden = !v.koikoi[me];

  // 山札・場
  $('deck-count').textContent = v.deckCount;
  $('drawn-slot').innerHTML = '';
  if (v.drawn != null) $('drawn-slot').appendChild(cardEl(v.drawn));

  const canPlay = myTurn && v.phase === 'play';
  const choosingDraw = myTurn && v.phase === 'chooseDraw';
  let targets = [];
  if (selected != null) targets = matchesIn(v.field, selected);
  if (choosingDraw) targets = v.drawMatches;

  $('field').innerHTML = '';
  for (const id of v.field) {
    const isTarget = targets.includes(id);
    const el = cardEl(id, isTarget ? { onClick: () => onFieldClick(id) } : {});
    if (isTarget) el.classList.add('target');
    $('field').appendChild(el);
  }

  // 自分
  renderCaptured($('my-captured'), v.captured[me], v.yaku[me]);
  $('my-hand').innerHTML = '';
  for (const id of v.hand) {
    const el = cardEl(id, canPlay ? { onClick: () => onHandClick(id) } : {});
    if (selected === id) el.classList.add('selected');
    if (canPlay && matchesIn(v.field, id).length) el.classList.add('matchable');
    el.addEventListener('mouseenter', () => highlightField(id, true));
    el.addEventListener('mouseleave', () => highlightField(id, false));
    $('my-hand').appendChild(el);
  }

  $('hint').textContent = selected != null
    ? '取る札を場から選んでください（もう一度手札を押すと取り消し）'
    : choosingDraw ? '山札の札で取る札を場から選んでください'
    : canPlay ? '手札から1枚出してください' : '';

  const [meName, oppName] = me === 0 ? ['ホスト', 'ゲスト'] : ['ゲスト', 'ホスト'];
  $('log').innerHTML = v.log
    .map((l) => l.replaceAll(meName, 'あなた').replaceAll(oppName, '相手'))
    .map((l) => `<div>${escapeHtml(l)}</div>`).join('');
  $('log').scrollTop = $('log').scrollHeight;

  renderModal(v);
}

function matchesIn(field, id) {
  return field.filter((f) => CARDS[f].month === CARDS[id].month);
}

function highlightField(id, on) {
  for (const el of $('field').children) {
    if (CARDS[+el.dataset.id].month === CARDS[id].month) el.classList.toggle('hover-match', on);
  }
}

function onHandClick(id) {
  if (selected === id) { selected = null; render(); return; }
  const matches = matchesIn(view.field, id);
  if (matches.length === 2) {
    selected = id;
    render();
    return;
  }
  send({ type: 'play', cardId: id });
}

function onFieldClick(id) {
  if (view.phase === 'chooseDraw') send({ type: 'drawTarget', targetId: id });
  else if (selected != null) send({ type: 'play', cardId: selected, targetId: id });
}

function renderModal(v) {
  const me = v.me;
  const modal = $('modal');
  const actions = $('modal-actions');
  actions.innerHTML = '';
  const button = (label, cls, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    if (cls) b.className = cls;
    b.onclick = fn;
    actions.appendChild(b);
  };

  if (v.phase === 'koikoi' && v.turn === me) {
    $('modal-title').textContent = '役ができました！';
    $('modal-body').innerHTML = yakuHtml(v.yaku[me]) + '<p>このまま勝負しますか？それとも「こいこい」で続けますか？</p>';
    button('勝負する', 'primary', () => send({ type: 'stop' }));
    button('こいこい', '', () => send({ type: 'koikoi' }));
    modal.hidden = false;
  } else if (v.phase === 'roundEnd' || v.phase === 'gameEnd') {
    const r = v.result;
    let body = '';
    if (r.winner == null) {
      $('modal-title').textContent = '流局';
      body = '<p>どちらも役を上がれませんでした。</p>';
    } else {
      $('modal-title').textContent = r.winner === me ? 'あなたの勝ち！' : '相手の勝ち';
      body = yakuHtml(r.yaku) + (r.doubled ? '<p>こいこい返しで得点2倍！</p>' : '') + `<p class="big">${r.points}点</p>`;
    }
    if (v.phase === 'gameEnd') {
      const a = v.scores[me], b = v.scores[1 - me];
      body += `<hr><p class="big">最終結果: ${a} − ${b}　${a > b ? 'あなたの勝利！' : a < b ? '相手の勝利' : '引き分け'}</p>`;
    }
    $('modal-body').innerHTML = body;
    button(v.phase === 'gameEnd' ? 'もう一度遊ぶ' : '次の局へ', 'primary', () => send({ type: 'next' }));
    modal.hidden = false;
  } else if (v.phase === 'koikoi') {
    $('modal-title').textContent = '相手が考えています…';
    $('modal-body').innerHTML = '<p>相手に役ができました。勝負かこいこいかを選んでいます。</p>';
    modal.hidden = false;
  } else {
    modal.hidden = true;
  }
}

const yakuHtml = (yaku) => `<ul class="yaku">${yaku.map((y) => `<li>${y.name}<span>${y.points}点</span></li>`).join('')}</ul>`;

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ===== 画面 =====
function showTable() {
  $('lobby').hidden = true;
  $('table').hidden = false;
}

function lobbyMsg(t) { $('lobby-msg').textContent = t; }

let toastTimer;
function toast(t) {
  const el = $('toast');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3000);
}

$('btn-create').addEventListener('click', createRoom);
$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  joinRoom($('join-code').value);
});
$('btn-copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('invite-url').value);
  toast('コピーしました');
});

// 招待リンク（#コード）から開いた場合は自動で参加
const hashCode = location.hash.slice(1);
if (hashCode) {
  $('join-code').value = hashCode;
  joinRoom(hashCode);
}
