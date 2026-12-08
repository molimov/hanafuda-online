// オープニング映像（Blender で描いた 10 秒）
//
// 初めて開いたときだけ自動で流す（音なし。ブラウザの決まりで、自動再生は無音のときだけ許される）。
// 2 回目からはロビーの「オープニングを見る」から。招待リンクで来た人・動きを減らす設定の人には流さない。
// 画面が縦長なら縦の映像、横長なら横の映像を選ぶ。最後の 0.6 秒にロゴを重ね、フェードして消える。
const SEEN_KEY = 'hf_intro_seen';
const LOGO_AT = 9.3; // 秒

function sources() {
  const portrait = innerHeight > innerWidth * 1.1;
  const base = portrait ? 'video/opening-portrait' : 'video/opening';
  return [
    { src: `${base}.webm`, type: 'video/webm; codecs=vp9' },
    { src: `${base}.mp4`, type: 'video/mp4' },
  ];
}

export function playIntro() {
  if (document.getElementById('intro')) return;
  const root = document.createElement('div');
  root.id = 'intro';
  root.className = 'intro';
  root.innerHTML = `
    <video muted playsinline preload="auto" aria-label="オープニング映像"></video>
    <div class="intro-logo" aria-hidden="true">
      <img src="img/logo.svg" alt="" />
      <span class="brand-word">SCRUM<span>HANAFUDA</span></span>
    </div>
    <button class="intro-skip" type="button">スキップ</button>`;
  document.body.appendChild(root);
  const video = root.querySelector('video');
  for (const s of sources()) {
    const el = document.createElement('source');
    el.src = s.src;
    el.type = s.type;
    video.appendChild(el);
  }

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (_) { /* 保存できなくても流すだけ */ }
    root.classList.add('out');
    setTimeout(() => root.remove(), 700);
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') close(); };
  document.addEventListener('keydown', onKey);
  root.querySelector('.intro-skip').addEventListener('click', close);

  video.addEventListener('timeupdate', () => {
    if (video.currentTime >= LOGO_AT) root.classList.add('logo');
  });
  video.addEventListener('ended', () => setTimeout(close, 900));
  video.addEventListener('error', close, true);
  // 読み込みに時間がかかりすぎる・再生できない（省電力モードなど）ときは、待たせずに閉じる
  const stall = setTimeout(() => { if (video.currentTime === 0) close(); }, 4000);
  video.addEventListener('playing', () => { clearTimeout(stall); root.classList.add('on'); }, { once: true });
  const p = video.play();
  if (p && p.catch) p.catch(close);
}

export function maybePlayIntro() {
  let seen = false;
  try { seen = localStorage.getItem(SEEN_KEY) === '1'; } catch (_) { seen = true; }
  if (seen) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  playIntro();
}
