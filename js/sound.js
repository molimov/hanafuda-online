// 効果音（すべて Web Audio で合成。音声ファイルは使わない）
//
//   パチン（札を打つ）・めくり・取り札へ滑る音・配る音
//   光札の着地のきらめき・タネの鈴・短冊のはためき
//   役の音: 拍子木・琴・風鈴と盃・寺の鐘・太鼓（役の格に合わせて重ねる）
//   読み上げ: 役名・「こいこい」「勝負」と掛け声「よっ」「でた」「お見事」（VOICEVOX:青山龍星）
//   盛り上げ: 声に会場の残響、5文からシンバル、7文から観客のどよめき
//
// ブラウザは最初の操作（クリックなど）まで音を出せないので、操作のたびに unlock() する。

let ctx = null;
let master = null;
let noiseBuf = null;
let voiceBus = null; // 読み上げ専用: 少し大きく、会場のような残響をかける
let enabled = localStorage.getItem('hf-sound') !== 'off';

export const isEnabled = () => enabled;
export function setEnabled(on) {
  enabled = on;
  localStorage.setItem('hf-sound', on ? 'on' : 'off');
  if (on) unlock();
}

export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.8;
    // 強い音が重なっても割れないように
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    voiceBus = makeVoiceBus();
  }
  if (ctx.state === 'suspended') ctx.resume();
  preloadVoices();
}
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, unlock, { passive: true }));

// 声 → そのまま（大きめ）＋ 会場の残響（左右に広がる長めの響き）
function makeVoiceBus() {
  const input = ctx.createGain();
  input.gain.value = 1.35;
  const dry = ctx.createGain();
  dry.gain.value = 1.0;
  const len = Math.floor(ctx.sampleRate * 1.8);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    const pre = Math.floor(ctx.sampleRate * 0.02);
    for (let i = pre; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  const verb = ctx.createConvolver();
  verb.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = 0.32;
  input.connect(dry).connect(master);
  input.connect(verb).connect(wet).connect(master);
  return input;
}

const ready = () => enabled && ctx && ctx.state === 'running';
const rand = (a, b) => a + Math.random() * (b - a);

// ---- 部品 ----
function env(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function noise(t, dur, { type = 'bandpass', freq = 2000, q = 1, peak = 0.5, attack = 0.002, decay = 0.08, sweepTo = null, out = master } = {}) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = rand(0.9, 1.1);
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  f.Q.value = q;
  const g = ctx.createGain();
  env(g, t, peak, attack, decay);
  src.connect(f).connect(g).connect(out);
  src.start(t, rand(0, 0.5), dur + 0.1);
}

function tone(t, freq, { type = 'sine', peak = 0.3, attack = 0.004, decay = 0.4, glideTo = null, out = master } = {}) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + attack + decay);
  const g = ctx.createGain();
  env(g, t, peak, attack, decay);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + attack + decay + 0.05);
}

// 琴（弦をはじく）: 倍音を重ねて作る。上の倍音ほど早く消え、はじいた瞬間だけ音程がわずかに高い。
// （遅延線のループで作る方式は、ブラウザでは約3ms より短くできず高い音が狂うので使わない）
function koto(t, freq, { peak = 0.45, decay = 1.8, bright = 1 } = {}) {
  noise(t, 0.03, { freq: Math.min(6000, freq * 6), q: 2.5, peak: peak * 0.22, attack: 0.001, decay: 0.022 }); // 爪の当たる音
  const partials = [[1, 1, 1], [2, 0.5, 0.62], [3, 0.3 * bright, 0.42], [4, 0.16 * bright, 0.3], [5, 0.09 * bright, 0.22], [6, 0.05 * bright, 0.16]];
  for (const [n, amp, life] of partials) {
    const f = freq * n * (1 + 0.0007 * n * n); // 弦のわずかな非調和
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f * 1.012, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.06);
    const g = ctx.createGain();
    env(g, t, peak * amp * 0.5, 0.003, decay * life);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + decay * life + 0.1);
  }
}

// 寺の鐘（倍音がずれた長い余韻）
function bell(t, base, { peak = 0.35, decay = 2.8 } = {}) {
  [[0.5, 1.0], [1, 0.8], [1.19, 0.5], [1.56, 0.45], [2.0, 0.35], [2.51, 0.25], [3.01, 0.18]].forEach(([r, a], i) => {
    tone(t, base * r, { peak: peak * a, attack: 0.004, decay: decay * (1 - i * 0.09) });
    tone(t, base * r * 1.003, { peak: peak * a * 0.4, attack: 0.004, decay: decay * (1 - i * 0.09) });
  });
}

// 風鈴・鈴（高いガラスの音）
function chime(t, freqs, { peak = 0.12, decay = 1.2, spread = 0.06 } = {}) {
  freqs.forEach((f, i) => {
    tone(t + i * spread, f, { peak, decay });
    tone(t + i * spread, f * 2.76, { peak: peak * 0.3, decay: decay * 0.6 });
  });
}

// 拍子木（乾いた木を打つ「チョン」）
function hyoshigi(t, { peak = 0.6 } = {}) {
  noise(t, 0.06, { freq: 1900, q: 9, peak, decay: 0.06 });
  tone(t, 1150, { type: 'triangle', peak: peak * 0.5, decay: 0.07 });
  tone(t, 2280, { peak: peak * 0.15, decay: 0.05 });
}

// 太鼓（低い膜の「ドン」）
function taiko(t, { peak = 0.9, low = 68 } = {}) {
  tone(t, low * 1.6, { peak, attack: 0.002, decay: 0.42, glideTo: low });
  noise(t, 0.12, { type: 'lowpass', freq: 420, q: 0.7, peak: peak * 0.5, decay: 0.12 });
  noise(t, 0.02, { freq: 3000, q: 1, peak: peak * 0.12, decay: 0.02 });
}

// シンバル（明るく長く伸びる「シャーン」）
function crash(t, { peak = 0.25, decay = 1.6 } = {}) {
  noise(t, decay, { type: 'highpass', freq: 5200, q: 0.4, peak, attack: 0.002, decay });
  noise(t, decay * 0.6, { freq: 8500, q: 1.2, peak: peak * 0.6, attack: 0.002, decay: decay * 0.6 });
  noise(t, 0.08, { freq: 2200, q: 0.8, peak: peak * 0.8, attack: 0.001, decay: 0.08 });
}

// 観客のどよめき（いくつもの帯域の雑音を、ゆらぎを付けて重ねる）
function crowd(t, { peak = 0.12, dur = 1.8 } = {}) {
  for (let i = 0; i < 7; i++) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = rand(350, 1900);
    f.Q.value = rand(2, 5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak / 2.5, t + 0.25);
    g.gain.setValueAtTime(peak / 2.5, t + dur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = rand(3, 9);
    const depth = ctx.createGain();
    depth.gain.value = peak / 4;
    lfo.connect(depth).connect(g.gain);
    src.connect(f).connect(g).connect(master);
    src.start(t, rand(0, 0.5));
    src.stop(t + dur + 0.1);
    lfo.start(t);
    lfo.stop(t + dur + 0.1);
  }
}

// 都節の音階（D E♭ G A B♭）
const MIYAKO = [293.66, 311.13, 392.0, 440.0, 466.16, 587.33, 622.25, 783.99, 880.0, 932.33];


// ---- 読み上げ（VOICEVOX:青山龍星 で作った音声。hanafuda_design/make_voices.py） ----
const VOICE = {
  五光: 'goko', 四光: 'shiko', 雨四光: 'ameshiko', 三光: 'sanko', 花見で一杯: 'hanami', 月見で一杯: 'tsukimi',
  猪鹿蝶: 'inoshikacho', 赤短: 'akatan', 青短: 'aotan', '赤短・青短の重複': 'akaao', タネ: 'tane', タン: 'tan', カス: 'kasu',
  手四: 'teshi', くっつき: 'kuttsuki',
  こいこい: 'koikoi', 勝負: 'shoubu', よっ: 'yo', でた: 'deta', お見事: 'omigoto',
};
const voiceBufs = new Map();
// 音声ファイル（sounds/voice/*.m4a）。作り直すときは hanafuda_design/make_voices.py
const VOICE_READY = true;

function loadVoice(key) {
  if (!voiceBufs.has(key)) {
    voiceBufs.set(key, fetch(`sounds/voice/${key}.m4a`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((b) => ctx.decodeAudioData(b))
      .catch(() => null)); // 音声がまだ無いときは黙って効果音だけにする
  }
  return voiceBufs.get(key);
}

function preloadVoices() {
  if (ctx && VOICE_READY) Object.values(VOICE).forEach(loadVoice);
}

// 言葉を順に読み上げる（最大4つ）。delay 秒後から。
export async function say(words, { delay = 0, gap = 0.1 } = {}) {
  if (!ready() || !VOICE_READY) return;
  const bufs = await Promise.all(words.slice(0, 4).map((w) => (VOICE[w] ? loadVoice(VOICE[w]) : null)));
  let t = ctx.currentTime + delay;
  for (const buf of bufs) {
    if (!buf) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = 1.0;
    src.connect(g).connect(voiceBus || master);
    src.start(Math.max(t, ctx.currentTime));
    t = Math.max(t, ctx.currentTime) + buf.duration + gap;
  }
}

// ---- 公開する音 ----

// 札を場に打つ「パチン」。power は 0.6〜1.4（光札は強く）
export function pachin(power = 1) {
  if (!ready()) return;
  const t = ctx.currentTime + 0.005;
  noise(t, 0.04, { freq: rand(2200, 3000), q: 1.4, peak: 0.55 * power, attack: 0.001, decay: 0.035 });
  noise(t, 0.1, { type: 'lowpass', freq: 1100, q: 0.5, peak: 0.25 * power, attack: 0.001, decay: 0.08 });
  tone(t, rand(150, 175), { peak: 0.45 * power, attack: 0.001, decay: 0.085, glideTo: 58 });
}

export function flip() {
  if (!ready()) return;
  noise(ctx.currentTime, 0.14, { type: 'highpass', freq: 1400, q: 0.6, peak: 0.12, attack: 0.03, decay: 0.1 });
}

export function swish() {
  if (!ready()) return;
  noise(ctx.currentTime, 0.2, { freq: 700, sweepTo: 2600, q: 1.2, peak: 0.12, attack: 0.04, decay: 0.16 });
}

export function deal() {
  if (!ready()) return;
  const t = ctx.currentTime;
  for (let i = 0; i < 12; i++) noise(t + i * 0.07 + rand(0, 0.02), 0.03, { freq: rand(2400, 3400), q: 1.5, peak: 0.12, decay: 0.025 });
}

// 着地の付け足し（ランク別）
export function landExtra(type) {
  if (!ready()) return;
  const t = ctx.currentTime + 0.02;
  if (type === 'hikari') {
    chime(t, [1568, 2093, 2637, 3136], { peak: 0.09, decay: 1.6, spread: 0.05 });
    tone(t, 523.25, { peak: 0.12, decay: 1.2 });
  } else if (type === 'tane') {
    chime(t, [2349, 3136], { peak: 0.06, decay: 0.8, spread: 0.08 });
  } else if (type === 'tan') {
    // 短冊がはためく音
    for (let i = 0; i < 4; i++) noise(t + i * 0.09, 0.06, { freq: 1200 + i * 150, q: 2, peak: 0.07 - i * 0.012, decay: 0.05 });
  }
}

export function koikoi() {
  if (!ready()) return;
  const t = ctx.currentTime;
  hyoshigi(t);
  hyoshigi(t + 0.14, { peak: 0.75 });
  taiko(t + 0.3, { peak: 0.9 });
  crash(t + 0.3, { peak: 0.16, decay: 1.2 });
  say(['こいこい'], { delay: 0.28 });
}

// 勝負（上がり）を選んだとき
export function shoubu() {
  if (!ready()) return;
  const t = ctx.currentTime;
  taiko(t, { peak: 1.0, low: 60 });
  hyoshigi(t + 0.02, { peak: 0.8 });
  crash(t + 0.05, { peak: 0.2, decay: 1.4 });
  say(['勝負'], { delay: 0.12 });
}

// 役の音（名前と点数で選ぶ。いくつか同時にできたら一番格の高いものを鳴らす）
export function yaku(names, points) {
  if (!ready()) return;
  const t = ctx.currentTime + 0.03;
  // 掛け声（短く言い切る）: 5文「よっ！」、7文から「でた！」、10文はさらに「おみごと！」
  const top = names.slice(0, 2);
  const words = points >= 10 ? ['でた', ...top, 'お見事'] : points >= 7 ? ['でた', ...top] : points >= 5 ? ['よっ', ...top] : top;
  say(words, { delay: points >= 7 ? 0.3 : 0.16, gap: 0.07 });
  // 盛り上げ: シンバルとどよめき
  if (points >= 5) crash(t + 0.18, { peak: points >= 7 ? 0.28 : 0.18, decay: points >= 7 ? 2.0 : 1.4 });
  if (points >= 7) crowd(t + 0.3, { peak: points >= 10 ? 0.22 : 0.15, dur: points >= 10 ? 3.2 : 2.4 });
  if (points >= 10) crash(t + 1.4, { peak: 0.3, decay: 2.2 });
  const has = (n) => names.includes(n);
  if (has('五光')) {
    [0, 0.11, 0.22, 0.33].forEach((d, i) => taiko(t + d, { peak: 0.6 + i * 0.1 }));
    taiko(t + 0.52, { peak: 1.1, low: 58 });
    bell(t + 0.52, 196, { peak: 0.32, decay: 3.4 });
    chime(t + 0.6, [1568, 2093, 2349, 2637, 3136, 3520], { peak: 0.07, decay: 2.2, spread: 0.07 });
    return;
  }
  if (has('四光') || has('雨四光')) {
    taiko(t, { peak: 0.85 });
    taiko(t + 0.24, { peak: 1.0 });
    bell(t + 0.24, 220, { peak: 0.3, decay: 3.0 });
    if (has('雨四光')) noise(t, 1.4, { type: 'highpass', freq: 3000, q: 0.3, peak: 0.08, attack: 0.3, decay: 1.0 });
    return;
  }
  if (has('赤短・青短の重複')) {
    [0, 2, 3, 5, 7].forEach((k, i) => koto(t + i * 0.09, MIYAKO[k], { peak: 0.5 }));
    [9, 7, 5, 3].forEach((k, i) => koto(t + 0.55 + i * 0.09, MIYAKO[k], { peak: 0.42, bright: 0.6 }));
    bell(t + 0.5, 246.94, { peak: 0.22, decay: 2.6 });
    return;
  }
  if (has('三光')) {
    bell(t, 246.94, { peak: 0.34, decay: 3.0 });
    return;
  }
  if (has('猪鹿蝶')) {
    // 拍子木の「チョン、チョン、チョーン」
    hyoshigi(t, { peak: 0.55 });
    hyoshigi(t + 0.2, { peak: 0.6 });
    hyoshigi(t + 0.48, { peak: 0.8 });
    return;
  }
  if (has('花見で一杯') || has('月見で一杯')) {
    const high = has('花見で一杯');
    chime(t, high ? [2637, 3136, 3520, 4186] : [1760, 2093, 2349, 2637], { peak: 0.09, decay: 1.8, spread: 0.09 });
    tone(t + 0.42, high ? 2349 : 1760, { peak: 0.18, decay: 1.4 }); // 盃の「カン」
    if (!high) bell(t, 329.63, { peak: 0.16, decay: 2.4 });
    return;
  }
  if (has('赤短')) {
    [0, 2, 3, 5].forEach((k, i) => koto(t + i * 0.11, MIYAKO[k + 2], { peak: 0.5 }));
    return;
  }
  if (has('青短')) {
    [7, 5, 3, 2].forEach((k, i) => koto(t + i * 0.13, MIYAKO[k] / 2, { peak: 0.55, bright: 0.55, decay: 2.2 }));
    return;
  }
  // タネ・タン・カス（1文の役）: 拍子木一打と小さな鈴
  hyoshigi(t, { peak: 0.5 });
  chime(t + 0.12, [2093, 2637], { peak: 0.05, decay: 0.7, spread: 0.06 });
}
