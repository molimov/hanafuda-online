// 演出（見た目だけ。音は sound.js）
//
// 札の着地（ランク別）
//   カス   : 札の形の波紋がふわっと広がる
//   短冊   : 吊るした短冊のように札が揺れ、短冊の色の波紋
//   タネ   : 輪郭が淡く光り、光の粒が立ちのぼる
//   光札   : 金色に光り、光の筋が回り、金粉と花びらが舞い、卓が少し揺れる
//
// 役ができたとき（全画面・約1秒）: 点数で 4 段階に派手さを上げ、役ごとに舞うものを変える
//   1文  : 薄く暗くなり、金の明朝で役名と筆の一筋
//   5文  : 上下から帯が走り、役にちなんだもの（桜・月・紅葉・短冊）が舞う
//   7〜8文: さらに光の筋が回り、卓が揺れる
//   10文 : 白く閃いて、二重の光の筋と金の雨

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

let root = null;
let canvas = null;
let c2d = null;
let parts = [];
let running = false;
let lastT = 0;

export function initFx() {
  root = document.createElement('div');
  root.id = 'fx-root';
  document.body.appendChild(root);
  canvas = document.createElement('canvas');
  canvas.id = 'fx-canvas';
  document.body.appendChild(canvas);
  c2d = canvas.getContext('2d');
  resize();
  window.addEventListener('resize', resize);
}

function resize() {
  const d = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(window.innerWidth * d);
  canvas.height = Math.round(window.innerHeight * d);
  c2d.setTransform(d, 0, 0, d, 0, 0);
}

// ---- 小さな道具 ----
function rectOf(el) {
  const face = el.querySelector('.face') || el;
  const r = face.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
}

function oneShot(cls, style, ms) {
  const d = document.createElement('div');
  d.className = cls;
  for (const [k, v] of Object.entries(style)) d.style.setProperty(k, v);
  root.appendChild(d);
  setTimeout(() => d.remove(), ms);
  return d;
}

function flash(el, cls, ms) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}

function ripple(p, color, rings = 2, grow = 1.9) {
  for (let i = 0; i < rings; i++) {
    oneShot('fx-ripple', {
      left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px`,
      '--c': color, '--grow': grow + i * 0.25, 'animation-delay': `${i * 130}ms`,
    }, 950 + i * 130);
  }
}

export function shake(level = 1) {
  if (reduceMotion) return;
  const t = document.getElementById('table');
  if (t) flash(t, `fx-shake-${level}`, 520);
}

// ---- 粒子（キャンバス） ----
const GOLDS = ['#f6d77a', '#e8c25a', '#c9a45c', '#fff1b8', '#d9a53a'];
const PINKS = ['#f7b8c6', '#f4a3b6', '#ffd5de', '#ee8ea6'];
const LEAVES = ['#d9452b', '#e8692c', '#c22f22', '#f08a2a'];

function emit(n, make) {
  const count = reduceMotion ? Math.ceil(n * 0.3) : n;
  for (let i = 0; i < count; i++) parts.push(make(i));
  if (!running) {
    running = true;
    lastT = performance.now();
    requestAnimationFrame(loop);
  }
}

function particle(o) {
  return {
    x: 0, y: 0, vx: 0, vy: 0, g: 0, drag: 0, rot: rand(0, 6.28), spin: rand(-6, 6), flip: rand(0, 6.28), flipSpeed: rand(4, 9),
    wave: 0, waveF: rand(2, 4), t: 0, life: 1, fade: 0.4, size: 4, color: '#fff', kind: 'dust', ...o,
  };
}

function burst(p, kind, n, { speed = [120, 380], g = 380, drag = 2.2, life = [0.7, 1.3], size = [2, 4], colors = GOLDS, up = 0.4 } = {}) {
  emit(n, () => {
    const a = rand(0, Math.PI * 2);
    const s = rand(...speed);
    return particle({
      kind, x: p.x + rand(-p.w * 0.3, p.w * 0.3), y: p.y + rand(-p.h * 0.3, p.h * 0.3),
      vx: Math.cos(a) * s, vy: Math.sin(a) * s - s * up, g, drag, life: rand(...life), size: rand(...size), color: pick(colors),
      wave: kind === 'petal' ? rand(20, 60) : 0,
    });
  });
}

function rainDown(kind, n, { colors, size = [6, 10], speed = [120, 260], life = [1.2, 2.0], spread = 1 } = {}) {
  const W = window.innerWidth;
  emit(n, () => particle({
    kind, x: rand(-0.1, 1.1) * W, y: rand(-60, -10) - rand(0, 200) * spread, vx: rand(-30, 30), vy: rand(...speed), g: 40, drag: 0.3,
    life: rand(...life), size: rand(...size), color: pick(colors), wave: rand(20, 70), fade: 0.5,
  }));
}

function loop(now) {
  const dt = Math.min(0.033, (now - lastT) / 1000);
  lastT = now;
  const W = window.innerWidth;
  const H = window.innerHeight;
  c2d.clearRect(0, 0, W, H);
  parts = parts.filter((p) => p.life > 0);
  for (const p of parts) {
    p.t += dt;
    p.life -= dt;
    p.vx -= p.vx * p.drag * dt;
    p.vy -= p.vy * p.drag * dt;
    p.vy += p.g * dt;
    p.x += (p.vx + Math.sin(p.t * p.waveF) * p.wave) * dt;
    p.y += p.vy * dt;
    p.rot += p.spin * dt;
    p.flip += p.flipSpeed * dt;
    draw(p);
  }
  if (parts.length) requestAnimationFrame(loop);
  else {
    running = false;
    c2d.clearRect(0, 0, W, H);
  }
}

function draw(p) {
  const c = c2d;
  const a = Math.max(0, Math.min(1, p.life / p.fade));
  c.save();
  c.globalAlpha = a;
  c.translate(p.x, p.y);
  c.rotate(p.rot);
  const s = p.size;
  switch (p.kind) {
    case 'dust':
      c.globalCompositeOperation = 'lighter';
      c.scale(1, Math.cos(p.flip));
      c.fillStyle = p.color;
      c.fillRect(-s / 2, -s / 2, s, s * 0.75);
      break;
    case 'mote': {
      c.globalCompositeOperation = 'lighter';
      const gr = c.createRadialGradient(0, 0, 0, 0, 0, s);
      gr.addColorStop(0, 'rgba(255,248,220,0.95)');
      gr.addColorStop(0.4, 'rgba(255,224,150,0.5)');
      gr.addColorStop(1, 'rgba(255,210,120,0)');
      c.fillStyle = gr;
      c.beginPath();
      c.arc(0, 0, s, 0, Math.PI * 2);
      c.fill();
      break;
    }
    case 'petal':
      c.scale(1, 0.5 + 0.5 * Math.cos(p.flip));
      c.fillStyle = p.color;
      c.beginPath();
      c.moveTo(0, -s);
      c.bezierCurveTo(s * 0.9, -s * 0.6, s * 0.7, s * 0.8, 0, s);
      c.bezierCurveTo(-s * 0.7, s * 0.8, -s * 0.9, -s * 0.6, 0, -s);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.35)';
      c.fillRect(-s * 0.08, -s * 0.6, s * 0.16, s * 0.9);
      break;
    case 'ribbon':
      c.scale(Math.cos(p.flip), 1);
      c.fillStyle = p.color;
      c.fillRect(-s * 0.28, -s, s * 0.56, s * 2);
      c.strokeStyle = 'rgba(0,0,0,0.35)';
      c.lineWidth = 1;
      c.strokeRect(-s * 0.28, -s, s * 0.56, s * 2);
      break;
    case 'leaf':
      c.scale(Math.cos(p.flip * 0.7), 1);
      c.fillStyle = p.color;
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? s * 0.42 : s;
        const ang = (i / 10) * Math.PI * 2 - Math.PI / 2;
        c.lineTo(Math.cos(ang) * r, Math.sin(ang) * r);
      }
      c.closePath();
      c.fill();
      break;
    case 'rain':
      c.rotate(-p.rot);
      c.strokeStyle = 'rgba(200,220,255,0.55)';
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(p.vx * 0.04, p.vy * 0.04);
      c.stroke();
      break;
  }
  c.restore();
}

// ---- 札の着地 ----
export function land(el, card) {
  if (!el || !root) return;
  const p = rectOf(el);
  flash(el, 'fx-slap', 280);
  switch (card.type) {
    case 'kasu':
      ripple(p, 'rgba(242, 234, 216, 0.6)', 2);
      break;
    case 'tan': {
      const blue = card.name.includes('青短');
      flash(el, 'fx-sway', 1150);
      ripple(p, blue ? 'rgba(110, 150, 255, 0.75)' : 'rgba(235, 80, 60, 0.75)', 2, 1.7);
      break;
    }
    case 'tane':
      flash(el, 'fx-aura', 1300);
      ripple(p, 'rgba(255, 236, 190, 0.6)', 1, 1.8);
      emit(16, () => particle({
        kind: 'mote', x: p.x + rand(-p.w * 0.6, p.w * 0.6), y: p.y + rand(-p.h * 0.3, p.h * 0.5),
        vx: rand(-15, 15), vy: rand(-70, -30), g: -10, drag: 0.6, life: rand(0.9, 1.6), size: rand(3, 6), wave: rand(8, 20), fade: 0.6,
      }));
      break;
    case 'hikari':
      flash(el, 'fx-radiant', 1600);
      oneShot('fx-rays', { left: `${p.x}px`, top: `${p.y}px`, '--s': `${p.h * 3.2}px` }, 1500);
      ripple(p, 'rgba(240, 200, 100, 0.9)', 3, 2.4);
      burst(p, 'dust', 80, { speed: [160, 460], g: 320, life: [0.8, 1.5], size: [2, 4.5] });
      burst(p, 'petal', 16, { speed: [80, 220], g: 60, drag: 1.4, life: [1.4, 2.2], size: [4, 7], colors: PINKS, up: 0.6 });
      shake(1);
      break;
  }
}

// ---- 役（全画面） ----
export function yakuTier(points) {
  if (points >= 10) return 4;
  if (points >= 7) return 3;
  if (points >= 5) return 2;
  return 1;
}

function themeOf(names) {
  const has = (n) => names.includes(n);
  if (has('五光') || has('四光') || has('三光')) return 'light';
  if (has('雨四光')) return 'rain';
  if (has('赤短・青短の重複')) return 'ribbons';
  if (has('花見で一杯')) return 'sakura';
  if (has('月見で一杯')) return 'moon';
  if (has('猪鹿蝶')) return 'momiji';
  if (has('赤短')) return 'akatan';
  if (has('青短')) return 'aotan';
  if (has('タネ')) return 'motes';
  if (has('タン')) return 'tan';
  return 'dust';
}

const DURATION = [0, 1000, 1500, 1900, 2400]; // 掛け声と役名を言い切るまで

export function yaku({ names, points, who }) {
  if (!root) return Promise.resolve();
  const tier = yakuTier(points);
  const theme = themeOf(names);
  const el = document.createElement('div');
  el.className = `yaku-show t${tier} th-${theme}`;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `
    <div class="ys-back"></div>
    ${tier >= 4 ? '<div class="ys-flash"></div>' : ''}
    ${tier >= 3 ? '<div class="ys-rays"></div>' : ''}
    ${tier >= 4 ? '<div class="ys-rays ys-rays-2"></div>' : ''}
    ${theme === 'moon' ? '<div class="ys-moon"></div>' : ''}
    ${tier >= 2 ? '<div class="ys-band ys-band-top"></div><div class="ys-band ys-band-bottom"></div>' : ''}
    <div class="ys-text">
      <span class="ys-who">${who}</span>
      <span class="ys-name">${names.join('・')}</span>
      <span class="ys-pts">${points}<small>文</small></span>
    </div>`;
  document.body.appendChild(el);

  const W = window.innerWidth;
  const H = window.innerHeight;
  const mid = { x: W / 2, y: H / 2, w: W * 0.3, h: H * 0.08 };
  const n = [0, 24, 60, 110, 180][tier];
  setTimeout(() => {
    switch (theme) {
      case 'sakura': rainDown('petal', n, { colors: PINKS, size: [5, 9] }); break;
      case 'momiji': rainDown('leaf', n * 0.8, { colors: LEAVES, size: [6, 10] }); break;
      case 'akatan': rainDown('ribbon', n * 0.6, { colors: ['#d8322a', '#c22a22', '#e6493a'], size: [7, 11] }); break;
      case 'aotan': rainDown('ribbon', n * 0.6, { colors: ['#2f57c8', '#3b6ae0', '#2442a8'], size: [7, 11] }); break;
      case 'ribbons': rainDown('ribbon', n * 0.8, { colors: ['#d8322a', '#2f57c8', '#e6493a', '#3b6ae0'], size: [7, 11] }); break;
      case 'moon': burst(mid, 'dust', n, { speed: [60, 260], g: 90, life: [1, 1.6], colors: ['#fff3c4', '#f6d77a', '#ffffff'] }); break;
      case 'rain':
        emit(140, () => particle({ kind: 'rain', x: rand(-0.1, 1.1) * W, y: rand(-H, 0), vx: -80, vy: rand(900, 1300), life: rand(0.8, 1.3), fade: 0.3 }));
        burst(mid, 'dust', n, { speed: [120, 420], g: 200 });
        break;
      case 'motes':
        emit(n, () => particle({ kind: 'mote', x: rand(0.2, 0.8) * W, y: rand(0.45, 0.75) * H, vx: rand(-20, 20), vy: rand(-90, -40), g: -10, drag: 0.4, life: rand(1, 1.6), size: rand(4, 8), wave: 15, fade: 0.6 }));
        break;
      case 'tan': rainDown('ribbon', n * 0.5, { colors: ['#d8322a', '#c22a22'], size: [6, 9] }); break;
      case 'light':
      case 'dust':
      default:
        burst(mid, 'dust', n, { speed: [160, 600], g: 260, life: [0.9, 1.6], size: [2, 5] });
        if (tier >= 3) burst(mid, 'petal', n * 0.25, { speed: [100, 360], g: 60, drag: 1.2, life: [1.4, 2.2], size: [5, 8], colors: PINKS, up: 0.5 });
    }
    if (tier >= 4) rainDown('dust', 160, { colors: GOLDS, size: [2, 4], speed: [200, 420], life: [1, 1.6] });
    if (tier >= 3) shake(tier >= 4 ? 2 : 1);
  }, tier >= 2 ? 120 : 60);

  const slow = window.__fxSlow || 1; // 確認用: 表示時間を引き延ばす（試験台から設定）
  return new Promise((resolve) => {
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => {
        el.remove();
        resolve();
      }, 220);
    }, DURATION[tier] * slow - 220);
  });
}
