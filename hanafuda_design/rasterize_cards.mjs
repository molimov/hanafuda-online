// 札の SVG（img/cards-svg/*.svg、Louie Mantia さんの伝統色・赤枠、CC BY-SA 4.0）を、
// サイトと Blender で使う画像（img/cards/*.webp、480×810）に描き出す。
//
// 使い方: node hanafuda_design/rasterize_cards.mjs   （Google Chrome が要る）
// SVG は 976:1600、札は 32:54（実物の比率）なので、縦をほんの少し（約 3%）伸ばして合わせる。
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'img/cards-svg');
const OUT = join(ROOT, 'img/cards');
const W = 480;
const H = 810;
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9351;

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, '--hide-scrollbars', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'hf-raster-'))}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let k = 0; k < 50 && !target; k++) {
  await sleep(200);
  try { target = (await (await fetch(`http://localhost:${port}/json`)).json()).find((t) => t.type === 'page'); } catch (_) { /* 起動待ち */ }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pend = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });

const only = process.argv.slice(2);
let n = 0;
for (let i = 0; i < 48; i++) {
  const key = String(i).padStart(2, '0');
  if (only.length && !only.includes(key)) continue;
  const svgPath = join(SRC, `${key}.svg`);
  if (!existsSync(svgPath)) { console.log(`skip ${key}（SVG がまだ無い）`); continue; }
  const svg = readFileSync(svgPath, 'utf8').replace('<svg ', '<svg preserveAspectRatio="none" width="100%" height="100%" ');
  const html = `<!doctype html><html><body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#992d17">${svg}</body></html>`;
  await send('Page.navigate', { url: `data:text/html;base64,${Buffer.from(html).toString('base64')}` });
  await sleep(250);
  const shot = await send('Page.captureScreenshot', { format: 'webp', quality: 90, clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
  writeFileSync(join(OUT, `${key}.webp`), Buffer.from(shot.data, 'base64'));
  n++;
}
console.log(`描き出した札: ${n} 枚 → img/cards/`);
chrome.kill();
