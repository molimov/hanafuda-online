import { CARDS } from './cards.js';
import { cardFace, preloadCards } from './cardface.js';
import { newGame, applyAction, viewFor, BIG_HAND, RULE_LABELS, DEAL_LABELS, normRules } from './game.js';
import * as AI from './ai.js';
import { Board, wait, whoName } from './board.js';
import { runNetCheck } from './netcheck.js';
import * as fx from './fx.js';
import * as sound from './sound.js';
import { maybePlayIntro, playIntro } from './intro.js';
import { initSocial, receiveSocial, resetSocial, sendStamp } from './social.js';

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

// ----- 部屋の名前 -----
// 招待コード（6 文字）でも、好きな名前（「こいこい部屋」など、20 文字まで）でも入れる。
// 英数字だけの名前はそのまま、それ以外は短い文字列に変えて、通信の仲介サーバー（PeerJS）の部屋 ID にする。
// 合言葉（任意）を付けると「名前:合言葉」を部屋の ID にする。同じ名前でも合言葉が違えば別の部屋になる。
const NAME_MAX = 20;
const PASS_MAX = 12;
function normName(raw) {
  return String(raw || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, NAME_MAX + PASS_MAX + 1);
}
function makeCode(name, pass) {
  const n = normName(name).replace(/:/g, '').slice(0, NAME_MAX);
  const k = normName(pass).replace(/[:\s]/g, '').slice(0, PASS_MAX);
  return n && k ? `${n}:${k}` : n;
}
const roomLabel = (code) => String(code).split(':')[0];
const hasPass = (code) => String(code).includes(':');
// よく使われそうな名前: 知らない人と同じ部屋になりやすい
const COMMON = ['こいこい', '花札', 'はなふだ', 'へや', '部屋', 'ROOM', 'TEST', 'テスト', 'あ', 'A', '1', '123', '1234', 'HANAFUDA', 'KOIKOI', 'こいこい部屋', '花札部屋'];
function isCommonName(name) {
  const n = normName(name);
  return n.length <= 2 || COMMON.includes(n) || /^(.)\1*$/.test(n) || /^\d{1,4}$/.test(n);
}
function hash53(str, seed) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
function peerIdFor(name) {
  if (/^[A-Z0-9]{1,20}$/.test(name)) return PREFIX + name;
  return `${PREFIX}n${hash53(name, 1).toString(36)}${hash53(name, 2).toString(36)}`;
}
function inviteHash(code) {
  return String(code).split(':').map(encodeURIComponent).join(':');
}
function inviteUrl(code) {
  return `${location.origin}${location.pathname}#${inviteHash(code)}`;
}

// ----- 再接続 -----
// ・ゲストは端末ごとの合言葉（token）を覚えておき、つなぐたびに送る。ホストは同じ合言葉なら古い接続と入れ替える。
// ・両者 2.5 秒ごとに合図（ping）を送り、相手は pong で返す（往復の時間を画面に出す）。8 秒届かなければ切れたとみなす。
// ・ゲストは、つながらなければ待ち時間をのばしながら自動でやり直す（入る前は 1 分ほど探し続ける）。
//   1 回の接続は 8 秒で打ち切る（つながりも切れもしないまま止まるのを防ぐ）。
// ・ホストは一手ごとに状態を保存する。画面が裏に回って仲介サーバーから外れても、表に戻れば同じ部屋を開き直す。
// ・どちらも「再接続」ボタンでいつでもやり直せる。「退出」で部屋を出ると相手にも伝わる。
const HOST_SAVE = 'hf_host_room';
const GUEST_TOKEN = 'hf_guest_token';
const PING_MS = 2500;
const DEAD_MS = 8000;
const OPEN_MS = 8000;
const SEARCH_MAX = 20; // 入る前に探す回数（3 秒おき、約 1 分）
const REJOIN_MAX = 40; // 入ったあと、自動でつなぎ直す回数
let guestToken = null; // ホスト: この部屋のゲストの合言葉
let lastSeen = 0; // 相手から最後に何か届いた時刻
let pingTimer = null;
let roomCode = ''; // 部屋の名前（招待コードもこれ）
let joinedOnce = false; // ゲスト: 一度でも入れたか
let retryTimer = null;
let openTimer = null;
let attempt = 0; // ゲスト: 探した・つなぎ直した回数
let stopped = false; // 相手が退出した・部屋が満員: 自動ではやり直さない
let leaving = false;
let rtt = 0; // 往復の時間（ミリ秒）

// 今の接続を手放してから壊す
function dropPeer() {
  const old = peer;
  const oldConn = conn;
  peer = null;
  conn = null;
  clearInterval(pingTimer);
  try { if (oldConn) oldConn.close(); } catch (_) { /* もう閉じている */ }
  try { if (old) old.destroy(); } catch (_) { /* もう壊れている */ }
}

function myToken() {
  let tk = '';
  try { tk = localStorage.getItem(GUEST_TOKEN) || ''; } catch (_) { /* 保存できない環境 */ }
  if (!tk) {
    tk = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { localStorage.setItem(GUEST_TOKEN, tk); } catch (_) { /* そのまま使う */ }
  }
  return tk;
}

function linked() {
  return Boolean(conn && conn.open && Date.now() - lastSeen < DEAD_MS);
}

function startPing(onDead) {
  clearInterval(pingTimer);
  lastSeen = Date.now();
  pingTimer = setInterval(() => {
    if (conn && conn.open) conn.send({ type: 'ping', t: Date.now() });
    if (Date.now() - lastSeen > DEAD_MS) onDead();
  }, PING_MS);
}

// ping / pong（どちらの側でも）。処理したら true
function onLinkMsg(c, msg) {
  if (msg.type === 'ping') {
    if (msg.t) c.send({ type: 'pong', t: msg.t });
    return true;
  }
  if (msg.type === 'pong') {
    rtt = Math.max(1, Date.now() - msg.t);
    renderNet();
    return true;
  }
  return false;
}

function saveHost() {
  if (!isHost || botMode || !state || leaving) return;
  const { rng, ...rest } = state;
  try {
    localStorage.setItem(HOST_SAVE, JSON.stringify({ code: roomCode, rules: roomRules, guestToken, state: rest, t: Date.now() }));
  } catch (_) { /* 保存できなくても遊べる */ }
}

// このタブで開いていた部屋（読み込み直しても残り、ほかのタブとは分かれる）
const HOST_TAB = 'hf_host_tab';
function hostedHere(name) {
  try { return sessionStorage.getItem(HOST_TAB) === name; } catch (_) { return false; }
}

function loadHostSave() {
  try {
    const s = JSON.parse(localStorage.getItem(HOST_SAVE) || 'null');
    if (s && s.state && Date.now() - s.t < 3 * 60 * 60 * 1000 && s.state.phase !== 'gameEnd') return s;
  } catch (_) { /* 壊れていれば無視 */ }
  return null;
}

// ----- 接続の状態を画面に出す -----
// connecting: 部屋をつくっている・つないでいる / searching: 部屋を探している / waiting: 相手を待っている（ホスト）
// ok: つながっている / reconnecting: 切れたのでつなぎ直している / lost: 自動ではつながらない / left: 相手が退出した
let net = { s: 'idle', text: '' };
const NET_SHORT = { connecting: '接続しています', searching: '部屋を探しています', waiting: '相手を待っています', reconnecting: 'つなぎ直しています', lost: 'つながっていません', left: '相手が退出しました' };

function setNet(s, text = '') {
  net = { s, text };
  if (s !== 'ok') rtt = 0;
  renderNet();
}

function renderNet() {
  const { s, text } = net;
  const show = !botMode && s !== 'idle';
  // 見出しの小さな表示
  const pill = $('net');
  pill.hidden = !show;
  pill.dataset.s = s;
  const label = s === 'ok' ? `接続中${rtt ? ` ${rtt}ms` : ''}` : NET_SHORT[s] || '';
  pill.querySelector('.net-text').textContent = label;
  pill.title = text || label;
  // 対局中の帯（つながっていないときだけ）
  const bar = $('net-bar');
  const inGame = !$('table').hidden;
  bar.hidden = !(show && inGame && s !== 'ok');
  bar.dataset.s = s;
  $('net-bar-text').textContent = text || label;
  $('net-retry').hidden = s === 'left';
  $('net-lobby').hidden = s !== 'left';
  // ロビー（入る前・相手を待っているあいだ）
  const box = $('lobby-conn');
  const wait = !$('lobby-wait').hidden;
  box.hidden = !(show && !inGame && !wait && s !== 'ok');
  box.dataset.s = s;
  $('lobby-conn-text').textContent = text || label;
  $('conn-host').hidden = !(isHost === false && !joinedOnce && attempt >= 3);
  const ws = $('wait-status');
  if (ws) ws.textContent = s === 'waiting' || s === 'ok' ? '相手の参加を待っています' : text || label;
}

// ----- ホスト -----
function createRoom() {
  resetSocial();
  isHost = true;
  roomRules = chosenRules();
  state = null;
  guestToken = null;
  openHost(randomCode(), { fresh: true });
}

function resumeRoom(saved) {
  isHost = true;
  roomRules = normRules(saved.rules);
  state = { ...saved.state, rng: Math.random };
  guestToken = saved.guestToken;
  openHost(saved.code, { resume: true });
}

// 名前で入る: その名前の部屋がなければ自分がつくる（ルールは自分の設定）。あれば相手の部屋に入る。
function enterRoom(raw) {
  const name = normName(raw);
  if (!name) return;
  const saved = loadHostSave();
  if (saved && saved.code === name && hostedHere(name)) return resumeRoom(saved);
  resetSocial();
  isHost = true;
  roomRules = chosenRules();
  state = null;
  guestToken = null;
  openHost(name, { enter: true });
}

// opts: fresh（新しくつくる）/ enter（名前で入る: 使われていれば参加に切りかえる）/ resume（前回の部屋）/ reopen（裏から戻った・再接続）
function openHost(code, opts = {}, tries = 0) {
  roomCode = code;
  stopped = false;
  clearTimeout(retryTimer);
  retryTimer = null;
  $('wait-rules').textContent = `ルール: ${rulesText(roomRules)}`;
  $('btn-create').disabled = true;
  if (!state && $('lobby-wait').hidden) $('lobby-start').hidden = true;
  setNet(opts.reopen && conn && conn.open ? 'ok' : 'connecting', opts.resume || opts.reopen ? '部屋を開き直しています…' : `部屋「${roomLabel(code)}」を開いています…`);
  const keep = opts.reopen && conn && conn.open; // 相手とはつながったまま: 仲介サーバーへの登録だけやり直す
  if (!keep) dropPeer();
  else if (peer) { const old = peer; peer = null; try { old.disconnect(); } catch (_) { /* もう外れている */ } }
  const p = new Peer(peerIdFor(code));
  peer = p;
  // 仲介サーバーにつながらないまま止まったら、開き直す
  clearTimeout(openTimer);
  openTimer = setTimeout(() => {
    if (peer !== p || p.open || leaving) return;
    if (tries >= 20) return onPeerError({ type: 'server-error' });
    setNet(linked() ? 'ok' : 'reconnecting', `通信の仲介サーバーに時間がかかっています。もう一度試しています…（${tries + 1}回目）`);
    openHost(code, opts, tries + 1);
  }, OPEN_MS + 2000);
  p.on('open', () => {
    if (peer !== p) return;
    clearTimeout(openTimer);
    history.replaceState(null, '', `${location.pathname}${location.search}#${inviteHash(code)}`);
    try { sessionStorage.setItem(HOST_TAB, code); } catch (_) { /* そのまま */ }
    $('invite-url').value = inviteUrl(code);
    const label = roomLabel(code);
    $('room-code').textContent = label;
    $('room-code').classList.toggle('long', label.length > (/^[\x20-\x7e]*$/.test(label) ? 8 : 4));
    $('room-pass').hidden = !hasPass(code);
    $('room-common').hidden = hasPass(code) || !isCommonName(label);
    $('qr-box').hidden = true;
    if (!state) {
      $('lobby-start').hidden = true;
      $('lobby-wait').hidden = false;
      lobbyMsg('');
    }
    setNet(linked() ? 'ok' : 'waiting', state && guestToken ? '相手がつなぎ直すのを待っています（相手の画面は自動でつなぎ直します）' : '');
    if (state && $('table').hidden) showTable(), receive(withClock(viewFor(state, 0)));
    keepAwake(true);
  });
  p.on('connection', (c) => {
    c.on('data', (msg) => {
      if (msg.type === 'hello') return acceptGuest(c, msg.token);
      if (c !== conn) return onSpectatorData(c, msg);
      lastSeen = Date.now();
      if (onLinkMsg(c, msg)) return;
      if (msg.type === 'action') doAction(1, msg.action);
      else if (msg.type === 'stamp' || msg.type === 'chat') receiveSocial(msg);
      else if (msg.type === 'leave') onOppLeft();
      else if (msg.type === 'away') setOppAway(msg.away);
    });
  });
  // 仲介サーバーから外れた（画面が裏に回ったなど）: 少し待って登録し直す。相手との接続はそのまま
  p.on('disconnected', () => {
    if (peer !== p || p.destroyed || leaving) return;
    if (!linked()) setNet('reconnecting', '通信の仲介サーバーから外れました。つなぎ直しています…');
    setTimeout(() => { if (peer === p && p.disconnected && !p.destroyed) { try { p.reconnect(); } catch (_) { /* 次の見回りで */ } } }, 1000);
  });
  p.on('error', (err) => {
    if (peer !== p || leaving) return;
    // 名前で入ろうとしたら、もう誰かがその名前の部屋を開いている: 参加する
    if (err.type === 'unavailable-id' && opts.enter && !state) {
      p.destroy();
      joinRoom(code);
      return;
    }
    // 前の接続がまだ部屋の名前を持っている（読み込み直した・裏から戻った直後）: 少し待って開き直す
    if (err.type === 'unavailable-id' && (opts.resume || opts.reopen) && tries < 20) {
      setNet(linked() ? 'ok' : 'reconnecting', `部屋を開き直しています…（${tries + 1}回目）`);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { retryTimer = null; openHost(code, opts.resume ? { resume: true } : { reopen: true }, tries + 1); }, 3000);
      return;
    }
    // 部屋を開いたあとの通信の失敗は、見回り（heal）でやり直す
    if (state || !$('lobby-wait').hidden) {
      if (!linked()) setNet('reconnecting', '通信が不安定です。つなぎ直しています…');
      return;
    }
    // 部屋をつくる途中の失敗（仲介サーバーの調子が悪いなど）: 何度か自動でやり直す
    if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(err.type) && tries < 4) {
      setNet('connecting', `通信の仲介サーバーにつながりにくいようです。もう一度試しています…（${tries + 1}回目）`);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => { retryTimer = null; openHost(code, opts, tries + 1); }, 1500 * (tries + 1));
      return;
    }
    onPeerError(err);
  });
}

// ----- 観戦 -----
// 二人そろった部屋にあとから入った人は観戦になる（4 人まで）。見えるのは場・取り札・点数だけ（手札はどちらも裏向き）。
// 一度観戦で入った人は、つなぎ直しても観戦のまま（ゲストが切れている間に席を取らない）。
const SPEC_MAX = 4;
let spectators = []; // ホスト: [{ c, token, seen }]
const specTokens = new Set();

function specView() {
  return { ...viewFor(state, 0), hand: [], myHandCount: state.hands[0].length, drawMatches: [], spectator: true, log: state.log.slice(-12) };
}

function addSpectator(c, token) {
  spectators = spectators.filter((x) => x.token !== token && x.c.open);
  if (spectators.length >= SPEC_MAX || !state) {
    c.send({ type: 'full' });
    setTimeout(() => c.close(), 500);
    return;
  }
  specTokens.add(token);
  const sp = { c, token, seen: Date.now() };
  spectators.push(sp);
  c.on('close', () => { spectators = spectators.filter((x) => x !== sp); broadcast(); });
  toast('観戦の人が入りました');
  broadcast();
}

function onSpectatorData(c, msg) {
  const sp = spectators.find((x) => x.c === c);
  if (!sp) return;
  sp.seen = Date.now();
  if (onLinkMsg(c, msg)) return;
  if (msg.type === 'leave') { spectators = spectators.filter((x) => x !== sp); try { c.close(); } catch (_) { /* もう閉じている */ } broadcast(); }
}

function acceptGuest(c, token) {
  const alive = linked();
  // 二人そろっている（または観戦で入った人）: 観戦にする
  if ((guestToken && token !== guestToken && alive) || specTokens.has(token)) {
    addSpectator(c, token);
    return;
  }
  if (conn && conn !== c) {
    try { conn.close(); } catch (_) { /* もう閉じている */ }
  }
  const back = Boolean(guestToken) && state != null;
  guestToken = token;
  conn = c;
  setOppAway(false);
  const lost = () => {
    if (conn !== c || leaving) return;
    setNet('waiting', '相手との接続が切れました。戻ってくるのを待っています（相手の画面は自動でつなぎ直します）');
  };
  c.on('close', lost);
  if (!state) state = newGame(Math.random, roomRules);
  showTable();
  setNet('ok');
  broadcast();
  if (back) toast('相手が戻ってきました');
  startPing(() => {
    if (conn === c && c.open) {
      try { c.close(); } catch (_) { /* もう閉じている */ }
    }
    lost();
  });
}

// ----- ゲスト -----
function joinRoom(raw, { retry = false } = {}) {
  const name = normName(raw);
  if (!name) return;
  if (!retry) {
    resetSocial();
    joinedOnce = false;
    attempt = 0;
    stopped = false;
  }
  clearTimeout(retryTimer);
  retryTimer = null;
  clearTimeout(openTimer);
  isHost = false;
  roomCode = name;
  setNet(joinedOnce ? 'reconnecting' : attempt ? 'searching' : 'connecting',
    joinedOnce ? `つなぎ直しています…（${attempt + 1}回目）` : attempt ? `部屋「${roomLabel(name)}」を探しています…（${attempt + 1}回目）` : `部屋「${roomLabel(name)}」に接続しています…`);
  // 毎回つくり直す（仲介サーバーから外れたままの古いものを使い回さない）。
  // 先に手放してから壊す（壊すときに出る「切れた」の知らせで、またやり直しが始まらないように）
  dropPeer();
  const p = new Peer();
  peer = p;
  p.on('open', () => { if (peer === p) connectToHost(); });
  // 仲介サーバーにつながらないまま止まることもあるので、これも打ち切る
  openTimer = setTimeout(() => { if (peer === p && !p.open) guestFail({ type: 'timeout' }); }, OPEN_MS);
  p.on('error', (err) => { if (peer === p) guestFail(err); });
  p.on('disconnected', () => {
    // 相手とつながっていれば困らない。つながっていなければ、やり直しに任せる
    if (peer === p && !p.destroyed && !linked()) guestFail({ type: 'disconnected' });
  });
  keepAwake(true);
}

function connectToHost() {
  const c = peer.connect(peerIdFor(roomCode), { reliable: true });
  conn = c;
  let ok = false;
  clearTimeout(openTimer);
  // つながりも切れもしないまま止まることがあるので、8 秒で打ち切る
  openTimer = setTimeout(() => {
    if (conn === c && !ok) {
      try { c.close(); } catch (_) { /* もう閉じている */ }
      guestFail({ type: 'timeout' });
    }
  }, OPEN_MS);
  c.on('open', () => {
    c.send({ type: 'hello', token: myToken() });
    startPing(() => {
      if (conn !== c) return;
      try { c.close(); } catch (_) { /* もう閉じている */ }
      guestFail({ type: 'dead' });
    });
  });
  c.on('data', (msg) => {
    if (conn !== c) return;
    lastSeen = Date.now();
    if (onLinkMsg(c, msg)) return;
    if (msg.type === 'state' && !ok) {
      ok = true;
      clearTimeout(openTimer);
      attempt = 0;
      setNet('ok');
    }
    onGuestData(msg);
  });
  c.on('error', () => { if (conn === c) guestFail({ type: 'conn' }); });
  c.on('close', () => { if (conn === c) guestFail({ type: 'closed' }); });
}

// つながらなかった・切れた: 待ち時間をのばしながら、やり直す
function guestFail(err) {
  if (window.__net) (window.__fails ||= []).push(`${err.type}@${Math.round(performance.now())}`);
  clearInterval(pingTimer);
  clearTimeout(openTimer);
  if (leaving || stopped || retryTimer) return;
  if (['browser-incompatible', 'ssl-unavailable', 'invalid-id'].includes(err.type)) {
    setNet('lost', 'このブラウザでは接続できません。別のブラウザでお試しください。');
    return;
  }
  attempt++;
  const max = joinedOnce ? REJOIN_MAX : SEARCH_MAX;
  if (attempt >= max) {
    setNet('lost', joinedOnce
      ? '相手につながりません。相手の画面が閉じているかもしれません。「再接続」でもう一度試せます。'
      : `部屋「${roomLabel(roomCode)}」が見つかりません。名前と合言葉を確かめるか、相手に部屋を開いてもらってから「もう一度探す」を押してください。`);
    return;
  }
  const delay = joinedOnce ? Math.min(8000, 1000 * 2 ** Math.min(attempt - 1, 3)) : 3000;
  const why = joinedOnce
    ? `接続が切れました。つなぎ直しています…（${attempt}回目）`
    : `部屋「${roomLabel(roomCode)}」を探しています…（${attempt}回目）${attempt >= 3 ? '　相手がまだ部屋を開いていないか、画面を閉じているかもしれません。' : ''}`;
  setNet(joinedOnce ? 'reconnecting' : 'searching', why);
  retryTimer = setTimeout(() => { retryTimer = null; joinRoom(roomCode, { retry: true }); }, delay);
}

function onPeerError(err) {
  const msg =
    {
      'peer-unavailable': 'その部屋が見つかりません。部屋の名前を確かめてください。',
      'unavailable-id': '部屋をつくれませんでした。もう一度押してください。',
      network: 'インターネットに接続できません。',
    }[err.type] || `接続できませんでした（${err.type}）`;
  $('btn-create').disabled = false;
  $('lobby-start').hidden = false;
  $('lobby-wait').hidden = true;
  roomCode = ''; // 見回りでやり直さない
  setNet('idle');
  lobbyMsg(msg);
  toast(msg);
}

function onGuestData(msg) {
  if (msg.type === 'state') {
    joinedOnce = true;
    if (msg.view.spectator && !spectating) startSpectating();
    if (msg.view.spectators != null) showSpecCount(msg.view.spectators);
    showTable();
    renderNet();
    receive(msg.view);
  } else if (msg.type === 'error') {
    sending = false;
    toast(msg.message);
  } else if (msg.type === 'timeout') {
    toast('時間切れ。自動で打ちました');
  } else if (msg.type === 'full') {
    stopped = true;
    setNet('lost', 'この部屋はいっぱいです（観戦も満員です）。別の名前の部屋をお使いください。');
  } else if (msg.type === 'leave') {
    if (spectating) setNet('left', 'プレイヤーが部屋を出ました。');
    else onOppLeft();
  } else if (msg.type === 'away') setOppAway(msg.away);
  else if (msg.type === 'stamp' || msg.type === 'chat') { if (!spectating) receiveSocial(msg); }
}

// ----- 相手が画面を離れている -----
function setOppAway(away) {
  const el = $('opp-away');
  if (!el) return;
  const was = !el.hidden;
  el.hidden = !away;
  if (away && !was && !$('table').hidden) toast(spectating ? 'プレイヤーが画面を離れています' : '相手が画面を離れています');
}
function tellAway(away) {
  if (botMode || spectating) return;
  try { if (conn && conn.open) conn.send({ type: 'away', away }); } catch (_) { /* 届かなくてもよい */ }
}

// ----- 観戦する側 -----
let spectating = false;
function startSpectating() {
  spectating = true;
  document.body.classList.add('spectating');
  $('score-me-name').textContent = 'ホスト';
  $('score-opp-name').textContent = 'ゲスト';
  $('me-name').textContent = 'ホスト';
  $('opp-name').textContent = 'ゲスト';
  toast('二人そろっているので、観戦で入りました');
}
function showSpecCount(n) {
  const el = $('spec-count');
  el.hidden = !n;
  el.textContent = `観戦 ${n}人`;
}

// ----- いつでもやり直せるように -----
// 見回り: 4 秒ごと・画面が表に戻ったとき・回線が戻ったときに、外れていればつなぎ直す
function heal(force = false) {
  if (botMode || leaving || !roomCode || peer == null) return;
  if (isHost) {
    if (peer.destroyed) return openHost(roomCode, state ? { reopen: true } : { fresh: true });
    if (peer.disconnected) {
      try { peer.reconnect(); } catch (_) { openHost(roomCode, { reopen: true }); }
      return;
    }
    // ボタン: 仲介サーバーへの登録を確かめ直す（相手とつながっていなければ開き直す）
    if (force && !linked()) openHost(roomCode, { reopen: true });
  } else {
    if (linked()) return;
    if (force) {
      stopped = false;
      attempt = 0;
      clearTimeout(retryTimer);
      retryTimer = null;
      joinRoom(roomCode, { retry: true });
    }
  }
}

function retryNow() {
  toast('つなぎ直しています…');
  heal(true);
}

function onOppLeft() {
  if (isHost) {
    // 席を空ける（招待リンクで別の人が入れば、続きから遊べる）。持ち時間も止める
    guestToken = null;
    armTurnTimer();
  } else {
    stopped = true;
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  try { conn && conn.close(); } catch (_) { /* もう閉じている */ }
  conn = null;
  clearInterval(pingTimer);
  setNet('left', isHost ? '相手が部屋を出ました。招待リンクから別の人が入ると、続きから遊べます。' : '相手が部屋を出ました。');
  toast('相手が部屋を出ました');
}

// 部屋を出る（CPU 戦ではロビーに戻るだけ）
function leaveRoom() {
  const playing = !$('table').hidden && view && view.phase !== 'gameEnd';
  if (playing && !confirm(botMode ? '対局をやめてロビーに戻りますか？' : '部屋を出ますか？\n対局はここで終わり、相手にも伝わります。')) return;
  leaving = true;
  clearTimeout(retryTimer);
  clearTimeout(openTimer);
  try { localStorage.removeItem(HOST_SAVE); sessionStorage.removeItem(HOST_TAB); } catch (_) { /* そのまま */ }
  try { if (conn && conn.open) conn.send({ type: 'leave' }); } catch (_) { /* 届かなくてもよい */ }
  setTimeout(() => {
    try { if (peer) peer.destroy(); } catch (_) { /* もう閉じている */ }
    location.replace(location.pathname);
  }, 250);
}

// 画面を消さない（対局中にスマホが眠ると接続が切れやすいため）。使えない環境では何もしない
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
    }
  } catch (_) { /* 許可されないこともある */ }
}

// 動作確認用（?debug）: 接続を外から切って、つなぎ直しを試せるようにする
if (new URLSearchParams(location.search).has('debug')) window.__net = { get peer() { return peer; }, get conn() { return conn; }, get net() { return net; }, get specs() { return spectators.map((x) => x.c.open); } };

setInterval(() => heal(false), 4000);
document.addEventListener('visibilitychange', () => {
  if (!botMode && roomCode) tellAway(document.visibilityState !== 'visible');
  if (document.visibilityState !== 'visible' || botMode || !roomCode) return;
  keepAwake(true);
  // 裏から戻った: すぐ確かめる（ゲストはつながっていなければ、待たずにやり直す）
  if (!isHost && !linked() && !stopped) heal(true);
  else heal(false);
});
// 長く裏にあると visibilitychange が来ないことがあるので、戻ってきた合図はほかにも拾う
window.addEventListener('pagehide', () => tellAway(true));
['pageshow', 'focus'].forEach((ev) => window.addEventListener(ev, () => { if (roomCode && !botMode && !isHost && !linked() && !stopped && !retryTimer) heal(true); else heal(false); }));
window.addEventListener('online', () => { if (roomCode && !botMode && !linked() && !stopped) heal(true); });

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

// ----- 持ち時間（オンライン対戦: 1 手 30 秒。過ぎたら、その人の代わりに「普通」の CPU の考えで打つ） -----
// 相手が席を外した・接続が切れたままでも、対局が止まらないようにする。
// 札の動き（数秒）を見ている間に時間が減らないよう、少し猶予を足してから数え始める。
const TURN_MS = 30000;
const TURN_GRACE = 3500;
let turnDeadline = 0; // ホスト: この時刻までに打つ
let turnSeq = -1;
let turnTimer = null;
let localDeadline = 0; // 画面の残り時間表示用（自分の時計）

function online() {
  return !botMode && (isHost ? Boolean(guestToken) : true);
}

function armTurnTimer() {
  clearTimeout(turnTimer);
  const waiting = state && ['play', 'chooseDraw', 'koikoi'].includes(state.phase);
  if (!isHost || !online() || !waiting) {
    turnDeadline = 0;
    return;
  }
  if (state.seq !== turnSeq) {
    turnSeq = state.seq;
    turnDeadline = Date.now() + TURN_MS + TURN_GRACE;
  }
  turnTimer = setTimeout(onTurnTimeout, Math.max(0, turnDeadline - Date.now()));
}

function onTurnTimeout() {
  if (!state || state.seq !== turnSeq) return;
  const p = state.turn;
  // こいこいの判断は、席にいない人の代わりなので安全に「あがり」
  const action = state.phase === 'koikoi' ? { type: 'stop' } : AI.decide(state, p, 'normal');
  if (!action) return;
  const who = p === 0 ? 'ホスト' : 'ゲスト';
  state.log.push(`${who}: 時間切れ（自動で打ちました）`);
  doAction(p, action);
  toast(p === 0 ? '時間切れ。自動で打ちました' : '相手の時間切れ。自動で打ちました');
  if (conn && conn.open && p === 1) conn.send({ type: 'timeout' });
}

function withClock(v) {
  return turnDeadline ? { ...v, timeLeft: Math.max(0, turnDeadline - Date.now()) } : v;
}

function broadcast() {
  armTurnTimer();
  receive(withClock(viewFor(state, 0)));
  const specs = spectators.length;
  if (conn && conn.open) conn.send({ type: 'state', view: { ...withClock(viewFor(state, 1)), spectators: specs } });
  for (const sp of spectators) if (sp.c.open) sp.c.send({ type: 'state', view: withClock(specView()) });
  showSpecCount(specs);
  saveHost();
  if (botMode) scheduleBot();
}

// ===== 動作確認用: ?cpu を付けると、相手を簡単なCPUにして一人で動かせる =====
// ===== CPU 戦 =====
// あなたがホスト（親から）、CPU は相手側（プレイヤー1）。CPU は js/ai.js の考えで打つ。
const params = new URLSearchParams(location.search);
const labMode = params.has('lab');
let cpuReactSeq = -1;
let botMode = false;
let botLevel = 'normal';
let botBusy = false;

function scheduleBot() {
  const s = state;
  if (s.phase === 'gameEnd' && s.rematch && s.rematch[0] && !s.rematch[1]) {
    setTimeout(() => { if (state === s && s.phase === 'gameEnd') doAction(1, { type: 'next' }); }, 900);
    return;
  }
  if ((s.phase === 'roundEnd' || s.phase === 'gameEnd') && s.result && s.seq !== cpuReactSeq) {
    cpuReactSeq = s.seq;
    const r = s.result;
    const pick = r.winner === 1 ? (Math.random() < 0.7 ? 'yo' : null) : r.winner === 0 ? (Math.random() < 0.6 ? (r.points >= 7 ? 'omigoto' : 'shimatta') : null) : null;
    if (pick) setTimeout(() => receiveSocial({ type: 'stamp', id: pick }), 1800);
  }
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
  resetSocial();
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
  else if (conn && conn.open) conn.send({ type: 'action', action });
  else {
    sending = false;
    toast('接続が切れています。つながり直してから打ってください');
    heal(true);
  }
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
  localDeadline = v.timeLeft != null ? Date.now() + v.timeLeft : 0;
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

const isMyTurn = (v) => v.turn === v.me && !v.spectator;

function updateHead(v, early = false) {
  const me = v.me;
  $('round-info').textContent = `第${KANJI[v.round] ?? v.round}局 ／ ${KANJI[v.totalRounds] ?? v.totalRounds}局`;
  $('rules-info').textContent = `ルール: ${rulesText(normRules(v.rules))}`;
  $('oya-info').textContent = `親　${whoName(v.oya, v)}`;
  if (early) return; // 点数や手番はアニメーションが終わってから更新する
  $('score-me').textContent = v.scores[me];
  $('score-opp').textContent = v.scores[1 - me];
  const ended = v.phase === 'roundEnd' || v.phase === 'gameEnd';
  const turn = $('turn');
  turn.textContent = ended ? '局の終わり' : `${whoName(v.turn, v)}の番`;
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
    .map((l) => (v.spectator ? l : l.replaceAll(meName, 'あなた').replaceAll(oppName, '相手')))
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
  $('hint').textContent = v.spectator ? '観戦中です。' :
    selected != null
      ? '重ねる札を場から選んでください。手札をもう一度押すと取り消せます。'
      : armed != null
        ? armedMatches ? `光っている場の札をタップすると重ねて出します（手札をもう一度タップでも出せます）。` : '合う札がありません。もう一度タップで場に出します。'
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
  // 手札を 1 回タップして選んだあと、光っている場の札をタップしたら、そのまま出して重ねる
  if (armed != null && isMyTurn(v) && v.phase === 'play') {
    const m = matchesIn(v.field, armed);
    if (m.includes(id)) {
      const cardId = armed;
      armed = null;
      send(m.length === 2 ? { type: 'play', cardId, targetId: id } : { type: 'play', cardId });
      return;
    }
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
  const oyaName = (p) => whoName(p, v);

  if (v.phase === 'koikoi' && v.turn === me && !v.spectator) {
    const base = total(v.yaku[me]);
    const { pts, why } = scoring(base, v.koikoi[1 - me]);
    $('modal-eyebrow').textContent = '役ができました';
    $('modal-title').textContent = 'こいこいか、あがりか';
    $('modal-body').innerHTML =
      yakuList(v.yaku[me]) +
      `<p class="total"><strong>${pts}</strong><span>文</span></p>` +
      (why ? `<p class="note">${base}文 → ${why}</p>` : '') +
      `<p class="note">こいこいすると続けて役を伸ばせます。ただし相手が先に上がると、相手の得点が倍になります。</p>`;
    first = button('あがり', 'btn-shu', () => send({ type: 'stop' }));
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
      $('modal-title').textContent = `${whoName(r.winner, v)}の上がり`;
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
      body += `<p class="final">${a > b ? `${whoName(me, v)}の勝ち` : a < b ? `${whoName(1 - me, v)}の勝ち` : '引き分け'}　${a}文 対 ${b}文</p>`;
    }
    if (v.spectator) {
      $('modal-body').innerHTML = `${body}<p class="note">観戦中です。プレイヤーが次へ進むのを待っています。</p>`;
    } else if (v.phase === 'gameEnd') {
      // 再戦は両者が「再戦する」を押したときだけ始まる
      const mine = v.rematch && v.rematch[me];
      const theirs = v.rematch && v.rematch[1 - me];
      if (theirs && !mine) body += '<p class="rematch-note want">相手が再戦を希望しています</p>';
      if (mine) body += `<p class="rematch-note">${botMode ? '' : '相手の返事を待っています…'}</p>`;
      $('modal-body').innerHTML = body;
      first = button(mine ? '再戦を希望しました' : theirs ? '再戦する（相手も希望）' : '再戦する', 'btn-shu', () => send({ type: 'next' }));
      if (mine) first.disabled = true;
    } else {
      $('modal-body').innerHTML = body;
      first = button('次の局へ', 'btn-shu', () => send({ type: 'next' }));
    }
  } else if (v.phase === 'koikoi') {
    $('modal-eyebrow').textContent = `${whoName(v.turn, v)}に役ができました`;
    $('modal-title').textContent = `${whoName(v.turn, v)}が考えています`;
    $('modal-body').innerHTML = `${yakuList(v.yaku[v.turn])}<p class="note">あがるか、こいこいで続けるかを選んでいます。</p>`;
  } else {
    $('modal').hidden = true;
    return;
  }
  // こいこいか、あがりかを選ぶ間は、卓（手札・場・取り札）が透けて見えるようにする
  $('modal').classList.toggle('peek', v.phase === 'koikoi');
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

const CPU_REPLY = { yoroshiku: 'yoroshiku', omigoto: 'arigato', yo: 'omigoto', deta: 'shimatta', koi: 'koi', arigato: 'yoroshiku', mouikkai: 'mouikkai', maitta: 'arigato' };
initSocial({
  oppName: () => (botMode ? 'CPU' : '相手'),
  onSend: (msg) => {
    if (botMode) {
      if (msg.type === 'stamp' && CPU_REPLY[msg.id] && Math.random() < 0.7) setTimeout(() => receiveSocial({ type: 'stamp', id: CPU_REPLY[msg.id] }), 900 + Math.random() * 700);
      return;
    }
    if (conn && conn.open) conn.send(msg);
  },
});

// 持ち時間の表示（自分の番は 10 秒を切ると朱に）
setInterval(() => {
  const el = $('turn-clock');
  if (!el) return;
  const v = view;
  const waiting = v && localDeadline && ['play', 'chooseDraw', 'koikoi'].includes(v.phase);
  if (!waiting) { el.hidden = true; return; }
  const secs = Math.max(0, Math.min(30, Math.ceil((localDeadline - Date.now() - TURN_GRACE) / 1000)));
  el.hidden = false;
  el.textContent = `残り ${secs} 秒`;
  el.classList.toggle('hurry', secs <= 10 && isMyTurn(v));
}, 250);

$('btn-create').addEventListener('click', createRoom);
$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = makeCode($('join-code').value, $('join-pass').value);
  if (!code) return lobbyMsg('部屋の名前か招待コードを入れてください。');
  lobbyMsg('');
  $('lobby-start').hidden = true;
  enterRoom(code);
});
$('btn-copy').addEventListener('click', async () => {
  const url = $('invite-url').value;
  // スマホは共有メニュー（LINE などへそのまま送れる）。使えなければコピー
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title: '花札こいこい', text: `花札こいこいの部屋「${roomLabel(roomCode)}」に招待します`, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); } catch (_) { $('invite-url').select(); document.execCommand('copy'); }
  $('btn-copy').textContent = 'コピーしました';
  setTimeout(() => ($('btn-copy').textContent = 'リンクを送る'), 2000);
});
// 招待の QR コード（読み込みに時間がかからないよう、押したときに初めて部品を読み込む）
let qrLib = null;
function loadQrLib() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  if (!qrLib) {
    qrLib = new Promise((ok, no) => {
      const sc = document.createElement('script');
      sc.src = 'https://unpkg.com/qrcode-generator@1.4.4/qrcode.js';
      sc.onload = () => ok(window.qrcode);
      sc.onerror = () => { qrLib = null; no(new Error('qr')); };
      document.head.appendChild(sc);
    });
  }
  return qrLib;
}
$('btn-qr').addEventListener('click', async () => {
  const box = $('qr-box');
  if (!box.hidden) { box.hidden = true; $('btn-qr').textContent = 'QRコードを出す'; return; }
  try {
    const qrcode = await loadQrLib();
    const qr = qrcode(0, 'M');
    qr.addData(unescape(encodeURIComponent($('invite-url').value))); // 日本語の部屋名も読めるよう UTF-8 で
    qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
    box.hidden = false;
    $('btn-qr').textContent = 'QRコードを閉じる';
  } catch (_) {
    toast('QRコードを作れませんでした。リンクを送ってください');
  }
});

// よくある名前なら、合言葉をすすめる
function syncJoinHelp() {
  const name = $('join-code').value;
  const common = name.trim() && !$('join-pass').value.trim() && isCommonName(name);
  const help = $('join-help');
  help.classList.toggle('warn', Boolean(common));
  help.textContent = common
    ? `「${normName(name)}」はよく使われる名前です。知らない人と同じ部屋にならないよう、合言葉も入れるのがおすすめです（相手にも同じ合言葉を伝えてください）。`
    : '二人で同じ名前を入れると、同じ部屋に入ります。先に入った人のルールで遊びます。合言葉を付けると、同じ名前のほかの人と混ざりません。';
}
['join-code', 'join-pass'].forEach((id) => $(id).addEventListener('input', syncJoinHelp));

// 回線チェック
$('btn-netcheck').addEventListener('click', async () => {
  const btn = $('btn-netcheck');
  const list = $('netcheck-list');
  const box = $('netcheck');
  if (btn.disabled) return;
  btn.disabled = true;
  box.hidden = false;
  list.innerHTML = '';
  $('netcheck-sum').textContent = '';
  const row = (key, st, title, text) => {
    let li = list.querySelector(`[data-k="${key}"]`);
    if (!li) { li = document.createElement('li'); li.dataset.k = key; list.appendChild(li); }
    li.dataset.s = st;
    li.innerHTML = `<b>${title}</b><span></span>`;
    li.querySelector('span').textContent = text;
  };
  const r = await runNetCheck(row);
  $('netcheck-sum').textContent = !r.basic
    ? '×の項目があります。Wi-Fi に切り替える・ブラウザを変える・少し時間をおく、を試してください。'
    : r.natOk
      ? 'この端末は問題なく対戦できます。つながらないときは、相手の端末でもチェックしてもらってください。'
      : 'この端末から対戦できます。ただ、相手も直接つながりにくい回線だと、つながらないことがあります。そのときはどちらかが Wi-Fi に切り替えてください。';
  btn.disabled = false;
  btn.textContent = 'もう一度チェックする';
});

// 再接続・退出
['net-retry', 'conn-retry'].forEach((id) => $(id).addEventListener('click', retryNow));
['btn-leave', 'net-leave', 'net-lobby', 'conn-cancel', 'wait-leave'].forEach((id) => $(id).addEventListener('click', leaveRoom));
$('conn-host').addEventListener('click', () => {
  // 見つからない名前の部屋を、自分でつくって相手を待つ
  const name = roomCode;
  stopped = true;
  clearTimeout(retryTimer);
  retryTimer = null;
  dropPeer();
  resetSocial();
  isHost = true;
  roomRules = chosenRules();
  state = null;
  guestToken = null;
  openHost(name, { enter: true });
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
  [['光', 'hikari'], ['タネ', 'tane'], ['短冊', 'tan'], ['青短', 'tan-blue'], ['カス', 'kasu']].forEach(([label, type]) => add('land', label, () => {
    const card = sample(type);
    sound.pachin(card.type === 'hikari' ? 1.35 : 1);
    sound.landExtra(card.type);
    fx.land(fieldEl(), card);
  }));
  yakuList.forEach(([name, pts]) => add('yaku', `${name} ${pts}`, () => onYaku([{ name, points: pts }], 'あなた')));
  [['パチン', () => sound.pachin()], ['めくり', sound.flip], ['取る', sound.swish], ['配る', sound.deal], ['こいこい', sound.koikoi], ['あがり', sound.agari]].forEach(([l, f]) => add('sound', l, f));
  panel.querySelector('.lab-toggle').onclick = () => panel.classList.toggle('closed');
  document.body.appendChild(panel);

  // ?lab&fire=光 / ?lab&fire=五光 のように、読み込み後に自動で出す（確認・共有用）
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
  // 招待リンク: 前回自分が開いていた部屋なら開き直す。そうでなければ参加する（見つかるまで 1 分ほど探す）
  let name = hashCode;
  try { name = hashCode.split(':').map(decodeURIComponent).join(':'); } catch (_) { /* そのまま */ }
  name = normName(name);
  $('join-code').value = roomLabel(name);
  $('lobby-start').hidden = true;
  const saved = loadHostSave();
  if (saved && saved.code === name && hostedHere(name)) resumeRoom(saved);
  else if (hostedHere(name)) { isHost = true; roomRules = chosenRules(); openHost(name, { enter: true }); } // 相手を待っていた部屋を読み込み直した
  else joinRoom(name);
} else {
  // 初めて開いたときだけオープニング映像（招待リンクで来た人は、すぐ参加できるよう流さない）
  maybePlayIntro();
  // 部屋をつくった人が読み込み直した: 対局の続きに戻れるようにする
  const saved = loadHostSave();
  if (saved) {
    const b = $('btn-resume');
    b.hidden = false;
    b.textContent = `前回の部屋に戻る（${roomLabel(saved.code)}・第${KANJI[saved.state.round] || ''}局）`;
    b.addEventListener('click', () => { b.hidden = true; resumeRoom(saved); });
  }
}
$('btn-intro').addEventListener('click', playIntro);

// 招待リンクを開き直した（#以降だけ変わった）場合は読み込み直して参加し直す
window.addEventListener('hashchange', () => location.reload());
