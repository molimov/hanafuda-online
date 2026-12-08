"""役名・掛け声の音声を VOICEVOX（青山龍星）で作り、サイト用の AAC (.m4a) に書き出す。

使い方: VOICEVOX を起動しておき（エンジンが http://localhost:50021 で動く）、
    python3 make_voices.py            # ../sounds/voice/ に書き出す
    python3 make_voices.py agari      # 名前を指定すると、その音声だけ作り直す

クレジット: 「VOICEVOX:青山龍星」（サイトと README に表記。外すことはできない）
利用規約: https://voicevox.hiroshiba.jp/term/ ・ https://www.virvoxproject.com/voicevoxの利用規約
  ※ 企業・個人事業主・企業と契約した個人が使う場合は、事前に「ななはぴ」への申請が必要。
"""
import json
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

ENGINE = 'http://localhost:50021'
SPEAKER = '青山龍星'
OUT = Path(__file__).resolve().parent.parent / 'sounds' / 'voice'

# ファイル名, 読み（かな）, スタイル, 話す速さ, 抑揚, 高さ
# 短く言い切る: 語尾は伸ばさず、少し速めに、抑揚は強すぎない程度に。
PHRASES = [
    # 掛け声
    ('koikoi', 'こいこい！', '熱血', 1.12, 1.35, 0.03),
    ('agari', 'あがり！', '熱血', 1.1, 1.3, 0.02),
    ('yo', 'よっ！', '熱血', 1.1, 1.35, 0.04),
    ('deta', 'でた！', '熱血', 1.12, 1.4, 0.04),
    ('omigoto', 'おみごと！', '熱血', 1.1, 1.35, 0.03),
    # 役名
    ('goko', 'ごこう！', '熱血', 1.08, 1.4, 0.03),
    ('shiko', 'しこう！', '熱血', 1.08, 1.4, 0.03),
    ('ameshiko', 'あめしこう！', '熱血', 1.1, 1.35, 0.03),
    ('sanko', 'さんこう！', '熱血', 1.1, 1.35, 0.03),
    ('hanami', 'はなみでいっぱい！', '熱血', 1.14, 1.3, 0.03),
    ('tsukimi', 'つきみでいっぱい！', '熱血', 1.14, 1.3, 0.03),
    ('inoshikacho', 'いのしかちょう！', '熱血', 1.12, 1.35, 0.03),
    ('akatan', 'あかたん！', '熱血', 1.1, 1.35, 0.03),
    ('aotan', 'あおたん！', '熱血', 1.1, 1.35, 0.03),
    ('akaao', 'あかたん、あおたん！', '熱血', 1.14, 1.35, 0.03),
    ('tane', 'たね！', '熱血', 1.1, 1.3, 0.02),
    ('tan', 'たん！', '熱血', 1.1, 1.3, 0.02),
    ('kasu', 'かす！', '熱血', 1.1, 1.3, 0.02),
    # 部屋のルールで使うもの
    ('teshi', 'てし！', '熱血', 1.1, 1.35, 0.03),
    ('kuttsuki', 'くっつき！', '熱血', 1.12, 1.35, 0.03),
]


def get(path):
    with urllib.request.urlopen(ENGINE + path, timeout=30) as r:
        return json.loads(r.read())


def post(path, body=None, as_json=True):
    data = json.dumps(body).encode() if body is not None else b''
    req = urllib.request.Request(ENGINE + path, data=data, method='POST', headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=120) as r:
        raw = r.read()
    return json.loads(raw) if as_json else raw


def main():
    try:
        version = get('/version')
    except Exception as e:  # noqa: BLE001
        sys.exit(f'VOICEVOX のエンジンにつながりません（{ENGINE}）。VOICEVOX を起動してください: {e}')
    speaker = next((s for s in get('/speakers') if s['name'] == SPEAKER), None)
    if not speaker:
        sys.exit(f'{SPEAKER} が見つかりません。VOICEVOX にこの声が入っているか確認してください。')
    styles = {st['name']: st['id'] for st in speaker['styles']}
    print(f'VOICEVOX {version} / {SPEAKER}: {", ".join(styles)}')
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp())
    only = set(sys.argv[1:])
    for name, kana, style, speed, intonation, pitch in PHRASES:
        if only and name not in only:
            continue
        sid = styles.get(style, styles.get('ノーマル'))
        q = post(f'/audio_query?text={urllib.parse.quote(kana)}&speaker={sid}')
        q.update(speedScale=speed, intonationScale=intonation, pitchScale=pitch, volumeScale=2.3,
                 prePhonemeLength=0.02, postPhonemeLength=0.05, outputSamplingRate=44100)
        wav = post(f'/synthesis?speaker={sid}', q, as_json=False)
        w = tmp / f'{name}.wav'
        w.write_bytes(wav)
        out = OUT / f'{name}.m4a'
        subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', '-b', '96000', str(w), str(out)], check=True)
        print(f'  {name}.m4a  {kana}（{style}）')
    shutil.rmtree(tmp)
    print(f'書き出し先: {OUT}')


if __name__ == '__main__':
    main()
