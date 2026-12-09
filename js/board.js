// 卓の描画とアニメーション。
// すべての札を1枚ずつの絶対配置の要素として持ち、位置（transform）を変えるだけで
// 手札→場→取り札の移動がそのままアニメーションになる。
// ホストから届いた events（出す・めくる・重ねる・取る）を1手順ずつ再生する。
import { CARDS } from './cards.js';
import { cardFace, CARD_RATIO } from './cardface.js';
import { yakuHints } from './game.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const T = { move: 520, pause: 260, reveal: 420, collect: 560 };
// 別のタブを見ている間（ページが隠れている間）はアニメーションを待たずに進める
export const wait = (ms) =>
  document.hidden ? Promise.resolve() : new Promise((r) => setTimeout(r, reduceMotion ? Math.min(ms, 80) : ms));

const TYPES = ['hikari', 'tane', 'tan', 'kasu'];
const CAP_FRACTIONS = [0.18, 0.25, 0.25, 0.32]; // 光・タネ・短冊・カス の横幅の割合（CSSの列幅と一致）

// 観戦中は「あなた・相手」ではなく「ホスト・ゲスト」と呼ぶ
export function whoName(p, v) {
  if (v.spectator) return p === 0 ? 'ホスト' : 'ゲスト';
  return p === v.me ? 'あなた' : '相手';
}

function modelFrom(v) {
  return {
    me: v.me,
    spec: Boolean(v.spectator),
    specMine: v.spectator ? v.myHandCount || 0 : 0, // 観戦: ホストの手札は裏向きの枚数だけ
    hand: [...v.hand],
    opp: v.oppHandCount,
    field: [...v.field],
    stacks: v.stacks.map((s) => ({ base: s.base, tops: [...s.tops] })),
    reveal: v.drawn,
    deck: v.deckCount,
    cap: [[...v.captured[0]], [...v.captured[1]]],
  };
}

export class Board {
  constructor({ table, layer, zones, hooks }) {
    this.table = table;
    this.layer = layer;
    this.zones = zones; // { oppHand, oppCap, deck, reveal, field, myCap, myHand, deckCount }
    this.hooks = hooks; // { onCardClick, onHover, onSettled, announce, land, yaku, sound }
    this.els = new Map();
    this.slots = new Map(); // 場の札ID → 位置番号（札が抜けても他の札は動かない）
    this.model = null;
    this.view = null;
    this.busy = false;
    this.queue = Promise.resolve();
    this.marks = {};

    // 文字の読み込みや画面サイズの変化で配置がずれたら、すぐ置き直す
    let raf = 0;
    const relayout = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => this.model && !this.busy && this.render({ instant: true }));
    };
    const ro = new ResizeObserver(relayout);
    [table, ...Object.values(zones)].forEach((z) => ro.observe(z));
    if (document.fonts) document.fonts.ready.then(relayout);
    this.relayout = relayout;
  }

  update(view) {
    this.queue = this.queue.then(() => this.play(view)).catch((e) => console.error(e));
  }

  setBusy(b) {
    this.busy = b;
    this.layer.classList.toggle('busy', b);
  }

  async play(view) {
    const prev = this.view;
    this.view = view;
    this.setBusy(true);
    const events = view.events || [];
    const sequential = prev && this.model && view.seq === prev.seq + 1;

    if (!this.model || events.some((e) => e.t === 'deal')) {
      await this.deal(view);
      if (view.result && view.result.special) {
        await this.hooks.yaku([{ name: view.result.special, points: view.result.points }], whoName(view.result.winner, view));
      }
    } else if (sequential) {
      for (const e of events) await this.step(e);
    }
    this.model = modelFrom(view);
    this.render();

    // 新しくできた役を卓の中央に掲げる
    if (sequential && !events.some((e) => e.t === 'deal')) {
      for (const p of [view.me, 1 - view.me]) {
        const before = new Set(prev.yaku[p].map((y) => y.name));
        const fresh = view.yaku[p].filter((y) => !before.has(y.name));
        if (fresh.length) await this.hooks.yaku(fresh, whoName(p, view));
      }
    }
    this.setBusy(false);
    this.hooks.onSettled(view);
    this.relayout();
  }

  // ===== 一手の再生 =====
  async step(e) {
    const m = this.model;
    const mine = e.p === m.me;
    if (e.t === 'play') {
      const spawn = {};
      if (mine && m.specMine) {
        // 観戦: 裏向きの手札の一枚から出てくる
        const hr = this.rect(this.zones.myHand);
        spawn[e.card] = { cx: hr.x + hr.w / 2, cy: hr.y + hr.h / 2, s: 1 };
        m.specMine -= 1;
      } else if (mine) m.hand = m.hand.filter((id) => id !== e.card);
      else {
        spawn[e.card] = this.oppHandCenter(m.opp - 1, m.opp);
        m.opp -= 1;
      }
      this.placeOnField(m, e.card, e.onto);
      this.render({ spawn, flying: [e.card] });
      await this.landing(e.card);
    } else if (e.t === 'draw') {
      // 山札の一番上をめくって見せる
      m.deck -= 1;
      m.reveal = e.card;
      this.hooks.sound('flip');
      this.render({ spawn: { [e.card]: this.deckTop() }, flying: [e.card] });
      await wait(T.move + T.reveal);
      if (e.choose) return; // 重ねる先をプレイヤーが選ぶ
      m.reveal = null;
      this.placeOnField(m, e.card, e.onto);
      this.render({ flying: [e.card] });
      await this.landing(e.card);
    } else if (e.t === 'drawMatch') {
      m.reveal = null;
      this.placeOnField(m, e.card, e.onto);
      this.render({ flying: [e.card] });
      await this.landing(e.card);
    } else if (e.t === 'capture') {
      // 重ねた札をまとめて取り札へ
      m.field = m.field.filter((f) => !e.cards.includes(f));
      m.stacks = [];
      m.cap[e.p].push(...e.cards);
      this.hooks.sound('swish');
      this.render({ flying: e.cards });
      await wait(T.collect + 200);
    } else if (e.t === 'stop') {
      this.hooks.sound('agari');
      await wait(700);
    } else if (e.t === 'koikoi') {
      this.hooks.sound('koikoi');
      await this.hooks.announce('こいこい', whoName(e.p, { spectator: m.spec, me: m.me }));
    }
  }

  // 札が場に着く瞬間（移動の終わり際）に、音とランク別の演出を出す
  async landing(id) {
    await wait(T.move * 0.72);
    const type = CARDS[id].type;
    this.hooks.land(id, this.els.get(String(id)));
    // 光・タネは演出を少し見せてから次へ
    const linger = { hikari: 650, tane: 250, tan: 200, kasu: 0 }[type] || 0;
    await wait(T.move * 0.28 + T.pause + linger);
  }

  placeOnField(m, id, onto) {
    if (onto == null) {
      m.field.push(id);
      return;
    }
    m.field = m.field.filter((f) => f !== onto);
    let st = m.stacks.find((s) => s.base === onto);
    if (!st) m.stacks.push((st = { base: onto, tops: [] }));
    st.tops.push(id);
  }

  async deal(view) {
    if (this.els.size) {
      // 前の局の札をすべて山に戻す
      const d = this.deckTop();
      let i = 0;
      for (const el of this.els.values()) this.apply(el, { ...d, down: true, z: 100 + i++ }, false, 0);
      await wait(T.move + 200);
      for (const el of this.els.values()) el.remove();
      this.els.clear();
    }
    this.slots.clear();
    this.model = modelFrom(view);
    this.hooks.sound('deal');
    this.render({ stagger: 38 });
    await wait(38 * 26 + T.move + 120);
  }

  // ===== 配置計算 =====
  rect(el) {
    const t = this.table.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { x: r.left - t.left, y: r.top - t.top, w: r.width, h: r.height };
  }

  size() {
    const W = parseFloat(getComputedStyle(this.table).getPropertyValue('--cw')) || 64;
    return { W, H: W * CARD_RATIO };
  }

  deckTop() {
    const r = this.rect(this.zones.deck);
    const { W, H } = this.size();
    const k = Math.min(this.model ? this.model.deck : 5, 5);
    return { cx: r.x + W / 2 - k, cy: r.y + H / 2 - k, s: 1 };
  }

  oppHandCenter(i, n) {
    const r = this.rect(this.zones.oppHand);
    const { W, H } = this.size();
    const s = Math.min(0.62, (r.h - 2) / H); // 低い場所（スマホ）では裏の札も小さく
    const step = n > 1 ? Math.min(W * s * 0.72, (r.w - W * s) / (n - 1)) : 0; // 狭ければ重ねて収める
    const total = W * s + step * (n - 1);
    return { cx: r.x + (r.w - total) / 2 + (W * s) / 2 + step * i, cy: r.y + r.h / 2, s };
  }

  fieldCenter(slot, maxSlot) {
    const r = this.rect(this.zones.field);
    const { W, H } = this.size();
    // 公式と同じく、スマホでもパソコンでも横並び 2 行（8 列）
    const rows = 2;
    const cols = Math.max(8, Math.ceil((maxSlot + 1) / rows));
    const narrow = window.innerWidth <= 820;
    const gx = W * (narrow ? 0.08 : 0.18); // スマホは 8 列を横に収めるため札の間を詰める
    const gy = H * (narrow ? 0.1 : 0.14);
    const fit = Math.min(1, r.w / (cols * W + (cols - 1) * gx), r.h / (rows * H + (rows - 1) * gy));
    const w = W * fit;
    const gap = gx * fit;
    const total = cols * w + (cols - 1) * gap;
    // 中央の列から左右へ交互に埋める（札が少なくても卓の真ん中に集まる）
    const k = Math.floor(slot / rows);
    const center = Math.floor((cols - 1) / 2);
    const col = k < cols ? center + (k % 2 ? (k + 1) / 2 : -k / 2) : k;
    const row = slot % rows;
    const top = r.y + (r.h - (rows * H * fit + (rows - 1) * gy * fit)) / 2;
    return { cx: r.x + (r.w - total) / 2 + w / 2 + col * (w + gap), cy: top + (H * fit) / 2 + row * (H * fit + gy * fit), s: fit };
  }

  render(opts = {}) {
    const m = this.model;
    if (!m) return;
    const { W, H } = this.size();
    const targets = [];
    const add = (key, face, pos, extra = {}) => targets.push({ key, face, ...pos, ...extra });

    // 山札
    const dr = this.rect(this.zones.deck);
    for (let i = 0; i < Math.min(m.deck, 5); i++) {
      add(`dk${i}`, null, { cx: dr.x + W / 2 - i, cy: dr.y + H / 2 - i, s: 1 }, { down: true, z: 10 + i });
    }
    this.zones.deckCount.textContent = m.deck;

    // 場（位置番号を固定して、札が抜けても隣が詰まらないようにする）
    const present = [...m.field, ...m.stacks.map((s) => s.base)];
    for (const id of [...this.slots.keys()]) if (!present.includes(id)) this.slots.delete(id);
    for (const id of present) {
      if (this.slots.has(id)) continue;
      const used = new Set(this.slots.values());
      let i = 0;
      while (used.has(i)) i++;
      this.slots.set(id, i);
    }
    const maxSlot = Math.max(0, ...this.slots.values());
    for (const id of present) add(id, id, this.fieldCenter(this.slots.get(id), maxSlot), { z: 20 });
    for (const st of m.stacks) {
      const base = this.fieldCenter(this.slots.get(st.base), maxSlot);
      st.tops.forEach((id, k) => {
        add(id, id, { cx: base.cx + W * 0.2 * (k + 1), cy: base.cy + H * 0.12 * (k + 1), s: base.s, rot: 4 }, { z: 30 + k });
      });
    }

    // めくった札
    if (m.reveal != null) {
      const rr = this.rect(this.zones.reveal);
      add(m.reveal, m.reveal, { cx: rr.x + rr.w / 2, cy: rr.y + rr.h / 2, s: 1.08 }, { z: 400 });
    }

    // 自分の手札
    const hr = this.rect(this.zones.myHand);
    const narrow = window.innerWidth <= 820;
    const hs = Math.min(narrow ? 1.45 : 1.12, (hr.h - 10) / H, narrow ? (hr.w / 4.2) / W : 9); // スマホは余った高さの分だけ大きく
    const hw = W * hs;
    const handKeys = m.specMine ? Array.from({ length: m.specMine }, (_, i) => `mb${i}`) : m.hand;
    const n = handKeys.length;
    const hstep = n > 1 ? Math.min(hw + W * 0.16, (hr.w - hw) / (n - 1)) : 0;
    const htotal = hw + hstep * (n - 1);
    handKeys.forEach((id, i) => {
      // ゆるい扇形に並べる（手に持っているように）
      const d = i - (n - 1) / 2;
      const arc = narrow ? 0.35 : 0.8; // スマホは扇を浅くして画面の下にはみ出さない
      add(id, m.specMine ? null : id, { cx: hr.x + (hr.w - htotal) / 2 + hw / 2 + hstep * i, cy: hr.y + hr.h / 2 + d * d * arc - (narrow ? 3 : 0), s: hs, rot: d * (narrow ? 1.0 : 1.4) }, m.specMine ? { down: true, z: 60 + i } : { z: 60 + i });
    });

    // 相手の手札（裏向き）
    for (let i = 0; i < m.opp; i++) add(`ob${i}`, null, this.oppHandCenter(i, m.opp), { down: true, z: 60 + i });

    // 取り札（光・タネ・短冊・カスに分けて重ねる）
    const caps = [
      { p: m.me, zone: this.zones.myCap },
      { p: 1 - m.me, zone: this.zones.oppCap },
    ];
    for (const { p, zone } of caps) {
      const r = this.rect(zone);
      const cs = Math.min(0.62, (r.h - 40) / H); // 上に枚数、下に役の進み具合の文字を残す
      const cw = W * cs;
      let x0 = r.x;
      // あと少しでできる役: 山の下に灰色の文字、足りない札は山の後ろに灰色の影
      const hints = yakuHints(m.cap[p], m.cap[1 - p], this.view && this.view.rules);
      TYPES.forEach((type, gi) => {
        const ids = m.cap[p].filter((id) => CARDS[id].type === type);
        const ghosts = [...new Set(hints[type].flatMap((h) => h.missing))];
        const total = ids.length + ghosts.length;
        const gw = r.w * CAP_FRACTIONS[gi];
        const avail = gw - 10;
        const step = total > 1 ? Math.min(cw * 0.52, (avail - cw) / (total - 1)) : 0;
        const cy = r.y + 20 + (cw * CARD_RATIO) / 2;
        ids.forEach((id, k) => add(id, id, { cx: x0 + cw / 2, cy, s: cs }, { z: 40 + k, dx: step * k }));
        ghosts.forEach((id, k) => add(`g${p}-${id}`, id, { cx: x0 + cw / 2, cy, s: cs }, { z: 39, dx: step * (ids.length + k), ghost: true }));
        const label = zone.querySelector(`[data-type="${type}"] .n`);
        if (label) label.textContent = ids.length;
        const hint = zone.querySelector(`[data-hint="${type}"]`);
        if (hint) hint.textContent = hints[type].map((h) => h.text).filter(Boolean).join('　');
        x0 += gw;
      });
    }

    // 要素へ反映
    const keep = new Set();
    let spawned = 0;
    for (const t of targets) {
      const key = String(t.key);
      keep.add(key);
      let el = this.els.get(key);
      const flying = opts.flying && opts.flying.includes(t.key);
      if (!el && t.ghost) {
        // 影の札はその場にふわりと現れる（飛んでこない）
        el = this.make(key, t.face, true);
        this.apply(el, { ...t, cx: t.cx + (t.dx || 0) }, true);
      } else if (!el) {
        el = this.make(key, t.face);
        const sp = (opts.spawn && opts.spawn[t.key]) || this.deckTop();
        this.apply(el, { ...sp, down: true, z: t.z }, true);
        el.getBoundingClientRect(); // 初期位置を確定させてから動かす
        const delay = opts.stagger ? spawned++ * opts.stagger : 0;
        this.apply(el, { ...t, cx: t.cx + (t.dx || 0), z: flying ? 900 : t.z }, opts.instant, delay);
      } else {
        this.apply(el, { ...t, cx: t.cx + (t.dx || 0), z: flying ? 900 : t.z }, opts.instant, 0);
      }
      el.classList.toggle('flying', !!flying);
      el.style.width = `${W}px`;
      el.style.height = `${H}px`;
    }
    for (const [key, el] of this.els) {
      if (!keep.has(key)) {
        el.remove();
        this.els.delete(key);
      }
    }
    this.decorate(this.marks);
  }

  apply(el, t, instant, delay = 0) {
    const { W, H } = this.size();
    if (instant) el.style.transition = 'none';
    el.style.transitionDelay = `${delay}ms`;
    el.style.transform = `translate(${t.cx - W / 2}px, ${t.cy - H / 2}px) rotate(${t.rot || 0}deg) scale(${t.s ?? 1})`;
    el.style.zIndex = t.z ?? 1;
    el.classList.toggle('down', !!t.down);
    if (instant) {
      el.getBoundingClientRect();
      el.style.transition = '';
    }
  }

  make(key, face, ghost = false) {
    const el = document.createElement('div');
    el.className = ghost ? 'c ghost' : 'c';
    el.dataset.key = key;
    const front = face != null ? cardFace(face) : '';
    el.innerHTML = `<div class="lift"><div class="flip"><div class="face front">${front}</div><div class="face back"></div></div></div>`;
    if (ghost) {
      el.setAttribute('aria-hidden', 'true');
    } else if (face != null) {
      const c = CARDS[face];
      el.dataset.month = c.month;
      el.setAttribute('aria-label', `${c.month}月 ${c.name}`);
      // 指で触ったか（タッチ）を覚えておき、クリックのときに一緒に渡す
      el.addEventListener('pointerdown', (ev) => (this.lastPointer = ev.pointerType));
      el.addEventListener('click', () => {
        const kind = this.lastPointer || 'mouse';
        this.lastPointer = null;
        this.hooks.onCardClick(face, kind);
      });
      el.addEventListener('mouseenter', () => this.lastPointer !== 'touch' && this.hooks.onHover(face, true));
      el.addEventListener('mouseleave', () => this.hooks.onHover(face, false));
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          this.hooks.onCardClick(face);
        }
      });
    }
    this.layer.appendChild(el);
    this.els.set(key, el);
    return el;
  }

  // 出せる札・選べる札などの見た目
  decorate(marks) {
    this.marks = marks;
    const { playable = [], targets = [], selected = null, glow = [], armed = null } = marks;
    for (const [key, el] of this.els) {
      const id = Number(key);
      const isCard = /^\d+$/.test(key);
      const can = isCard && (playable.includes(id) || targets.includes(id));
      el.classList.toggle('playable', isCard && playable.includes(id));
      el.classList.toggle('target', isCard && targets.includes(id));
      el.classList.toggle('selected', isCard && selected === id);
      el.classList.toggle('glow', isCard && glow.includes(id));
      el.classList.toggle('armed', isCard && armed === id);
      el.tabIndex = can ? 0 : -1;
      if (can) el.setAttribute('role', 'button');
      else el.removeAttribute('role');
    }
  }
}
