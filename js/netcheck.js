// 回線チェック（ロビーの「つながらないときは: 回線をチェック」）
// 1. 通信の仲介サーバー（PeerJS）につながるか
// 2. このブラウザで、端末どうしの通信（WebRTC）が動くか（自分の中で 2 つつないで、言葉を往復させる）
// 3. 直接つながりやすい回線か（STUN サーバー 2 か所に外から見た住所を聞き、ポートが毎回変わるなら「直接つながりにくい」）
const STUN = ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'];
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

function server() {
  const t0 = performance.now();
  return withTimeout(new Promise((ok, no) => {
    const p = new Peer();
    p.on('open', () => { ok({ ms: Math.round(performance.now() - t0), peer: p }); });
    p.on('error', (e) => { p.destroy(); no(e); });
  }), 10000);
}

function loopback(a) {
  return withTimeout(new Promise((ok, no) => {
    const b = new Peer();
    b.on('error', no);
    a.on('connection', (c) => c.on('data', (d) => c.send(d)));
    b.on('open', () => {
      const c = b.connect(a.id, { reliable: true });
      const t0 = performance.now();
      c.on('open', () => c.send({ t: 1 }));
      c.on('data', () => { ok(Math.round(performance.now() - t0)); setTimeout(() => b.destroy(), 200); });
      c.on('error', no);
    });
  }), 12000);
}

// 外から見た住所（ポート）を STUN サーバーごとに集める
async function mappedPorts() {
  const ports = {};
  await Promise.all(STUN.map((url) => withTimeout(new Promise((ok) => {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: url }] });
    pc.createDataChannel('x');
    pc.onicecandidate = (e) => {
      if (!e.candidate) { pc.close(); ok(); return; }
      const m = / (\d+\.\d+\.\d+\.\d+|[0-9a-f:]+) (\d+) typ srflx/.exec(e.candidate.candidate);
      if (m) ports[url] = (ports[url] || []).concat(`${m[1]}:${m[2]}`);
    };
    pc.createOffer().then((o) => pc.setLocalDescription(o));
  }), 5000).catch(() => {})));
  return ports;
}

export async function runNetCheck(row) {
  let ok = 0;
  let natOk = false;
  row('server', 'run', '通信の仲介サーバー', '確かめています…');
  let a = null;
  try {
    const r = await server();
    a = r.peer;
    row('server', 'ok', '通信の仲介サーバー', `つながります（${r.ms}ms）`);
    ok++;
  } catch (e) {
    row('server', 'ng', '通信の仲介サーバー', 'つながりません。インターネットの接続を確かめるか、少し時間をおいて試してください。');
  }

  row('webrtc', 'run', 'このブラウザでの対戦の通信', '確かめています…');
  if (a) {
    try {
      const ms = await loopback(a);
      row('webrtc', 'ok', 'このブラウザでの対戦の通信', `使えます（往復 ${ms}ms）`);
      ok++;
    } catch (_) {
      row('webrtc', 'ng', 'このブラウザでの対戦の通信', '使えません。別のブラウザ（Chrome・Safari の最新版）でお試しください。');
    }
    a.destroy();
  } else row('webrtc', 'ng', 'このブラウザでの対戦の通信', '仲介サーバーにつながらないため、確かめられません。');

  row('nat', 'run', '相手と直接つながれる回線か', '確かめています…');
  const ports = await mappedPorts();
  const seen = Object.values(ports).map((l) => l[0]);
  let verdict;
  if (seen.length < 2) verdict = ['warn', '確かめられませんでした（会社や学校の回線では、外との通信が制限されていることがあります）。'];
  else if (seen[0] === seen[1]) { verdict = ['ok', 'つながりやすい回線です。']; natOk = true; }
  else verdict = ['warn', '直接つながりにくい回線です（スマホの回線や一部のルーター）。相手がつながりやすい回線なら遊べます。だめなら Wi-Fi に切り替えてお試しください。'];
  row('nat', verdict[0], '相手と直接つながれる回線か', verdict[1]);
  return { basic: ok === 2, natOk };
}
