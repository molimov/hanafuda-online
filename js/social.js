// スタンプとチャット（対局中に相手とやりとりする）
//
// スタンプ: 手札の右上の丸いボタンから 2 タップで送れる。札の絵＋ひとこと。いくつかは声つき（VOICEVOX:青山龍星）。
//   送りすぎ防止に 1.2 秒に 1 回まで（Clash Royale などの「エモート」と同じ考え）。
// チャット: 記録の下の入力欄から。閉じているときに届いたら、相手の吹き出しと未読の数を出す。
// 相手のスタンプ・チャットは「相手の発言を隠す」で見えなくできる（Hearthstone の「ミュート」と同じ）。
import { cardSrc } from './cardface.js';
import * as sound from './sound.js';

export const STAMPS = [
  { id: 'yoroshiku', text: 'よろしく', card: 0 },
  { id: 'yo', text: 'よっ！', card: 24, voice: 'よっ' },
  { id: 'omigoto', text: 'おみごと！', card: 8, voice: 'お見事' },
  { id: 'deta', text: 'でた！', card: 28, voice: 'でた' },
  { id: 'koi', text: 'こいこい？', card: 44 },
  { id: 'matte', text: 'ちょっと待って', card: 36 },
  { id: 'shimatta', text: 'しまった…', card: 43 },
  { id: 'maitta', text: '参りました', card: 40 },
  { id: 'arigato', text: 'ありがとう', card: 32 },
  { id: 'mouikkai', text: 'もう一回！', card: 20 },
];
const byId = Object.fromEntries(STAMPS.map((s) => [s.id, s]));
const STAMP_GAP = 1200;
const CHAT_GAP = 700;
const CHAT_MAX = 80;

let send = () => {};
let oppName = () => '相手';
let muted = false;
let lastStamp = 0;
let lastChat = 0;
let unread = 0;
let root = null;

const $ = (id) => document.getElementById(id);

export function initSocial(opts) {
  send = opts.onSend;
  oppName = opts.oppName || oppName;
  root = $('table');

  // スタンプのボタンと一覧
  const btn = document.createElement('button');
  btn.id = 'btn-stamp';
  btn.className = 'stamp-btn';
  btn.type = 'button';
  btn.setAttribute('aria-haspopup', 'true');
  btn.setAttribute('aria-expanded', 'false');
  btn.title = 'スタンプを送る';
  btn.innerHTML = '<span aria-hidden="true">印</span><span class="sr">スタンプ</span>';
  const pal = document.createElement('div');
  pal.id = 'stamp-pal';
  pal.className = 'stamp-pal';
  pal.hidden = true;
  pal.setAttribute('role', 'menu');
  pal.innerHTML =
    `<div class="stamp-grid">${STAMPS.map((s) => `<button type="button" role="menuitem" class="stamp-item" data-id="${s.id}"><img src="${cardSrc(s.card)}" alt=""><span>${s.text}</span></button>`).join('')}</div>` +
    '<label class="stamp-mute"><input type="checkbox" id="mute-opp"> 相手のスタンプ・チャットを隠す</label>';
  $('z-my-hand').parentElement.append(btn, pal);
  const close = () => { pal.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    pal.hidden = !pal.hidden;
    btn.setAttribute('aria-expanded', String(!pal.hidden));
  });
  pal.addEventListener('click', (e) => {
    const item = e.target.closest('.stamp-item');
    if (!item) return;
    sendStamp(item.dataset.id);
    close();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!pal.hidden && !e.target.closest('#stamp-pal, #btn-stamp')) close();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  pal.querySelector('#mute-opp').addEventListener('change', (e) => {
    muted = e.target.checked;
    root.querySelectorAll('.bubble.opp').forEach((b) => b.remove());
  });

  // チャット（記録の下）
  const chat = document.createElement('section');
  chat.className = 'chat';
  chat.innerHTML =
    '<h2>チャット</h2><ol id="chat-list" class="chat-list" aria-live="polite"></ol>' +
    `<form id="chat-form" class="chat-form" autocomplete="off"><input id="chat-input" maxlength="${CHAT_MAX}" placeholder="メッセージ" aria-label="メッセージ" enterkeyhint="send"><button class="btn btn-line" type="submit">送る</button></form>`;
  const panel = root.querySelector('.log-panel');
  panel.insertBefore(chat, panel.querySelector('.credit'));
  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chat-input');
    if (sendChat(input.value)) input.value = '';
  });
  // パネルを開いたら未読を消す
  $('btn-log').addEventListener('click', () => setUnread(0));
}

function setUnread(n) {
  unread = n;
  const b = $('btn-log');
  if (!b) return;
  b.dataset.unread = n ? String(n) : '';
}

function panelVisible() {
  const panel = root.querySelector('.log-panel');
  return getComputedStyle(panel).display !== 'none';
}

function bubble(who, html, { stamp = false } = {}) {
  root.querySelectorAll(`.bubble.${who}`).forEach((b) => b.remove());
  const el = document.createElement('div');
  el.className = `bubble ${who}${stamp ? ' is-stamp' : ''}`;
  el.innerHTML = html;
  root.appendChild(el);
  setTimeout(() => el.classList.add('out'), stamp ? 2600 : 4200);
  setTimeout(() => el.remove(), stamp ? 3000 : 4600);
}

function stampHtml(s) {
  return `<img src="${cardSrc(s.card)}" alt=""><span>${s.text}</span>`;
}

function escapeText(t) {
  const d = document.createElement('div');
  d.textContent = t;
  return d.innerHTML;
}

function addChat(who, text) {
  const li = document.createElement('li');
  li.className = who;
  const name = document.createElement('b');
  name.textContent = who === 'me' ? 'あなた' : oppName();
  const body = document.createElement('span');
  body.textContent = text;
  li.append(name, body);
  const list = $('chat-list');
  list.appendChild(li);
  while (list.children.length > 60) list.firstChild.remove();
  list.scrollTop = list.scrollHeight;
}

export function sendStamp(id) {
  const s = byId[id];
  const now = Date.now();
  if (!s || now - lastStamp < STAMP_GAP) return false;
  lastStamp = now;
  bubble('me', stampHtml(s), { stamp: true });
  if (s.voice) sound.say([s.voice]);
  send({ type: 'stamp', id });
  return true;
}

export function sendChat(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
  const now = Date.now();
  if (!text || now - lastChat < CHAT_GAP) return false;
  lastChat = now;
  addChat('me', text);
  send({ type: 'chat', text });
  return true;
}

// 相手から届いたもの（CPU のスタンプもここを通る）
export function receiveSocial(msg) {
  if (muted) return;
  if (msg.type === 'stamp' && byId[msg.id]) {
    const s = byId[msg.id];
    bubble('opp', stampHtml(s), { stamp: true });
    if (s.voice) sound.say([s.voice]);
  } else if (msg.type === 'chat' && typeof msg.text === 'string') {
    const text = msg.text.replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
    if (!text) return;
    addChat('opp', text);
    if (!panelVisible()) {
      bubble('opp', `<span class="chat-text">${escapeText(text)}</span>`);
      setUnread(unread + 1);
    }
  }
}

export function resetSocial() {
  const list = $('chat-list');
  if (list) list.innerHTML = '';
  setUnread(0);
}
