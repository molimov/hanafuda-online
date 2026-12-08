# オープニング映像「畳の上の合戦」— 絵コンテ

10 秒・30fps（300 フレーム）。横 1920×1080 と縦 1080×1920 を同じ場面から描き出す。

世界観: 札の世界はミニチュアの戦場。畳の目は地平線まで続く大地、縁（へり）は戦場を走る道。
札は空から叩きつけられる兵、猪と鹿は土煙を上げて突撃する騎馬隊、蝶は空を埋める旗。
夕焼けの空には金箔の「すやり霞」がたなびき、低い太陽が土煙を逆光で金色に光らせる。

| 場面 | フレーム | 内容 |
| --- | --- | --- |
| 1 床の視点 | 1–75 | 畳すれすれのカメラが地平線を見る。遠くで猪と鹿の大群が土煙を上げて走る。空に蝶。目の前に札が 3 枚、次々と叩きつけられる（火花・金粉・揺れ）。三枚目の光札でカット。 |
| 2 混戦 | 76–165 | 低いカメラが横へ流れる。猪と鹿が土煙を上げて駆け抜け、札が雨のように降って火花を散らす。左右から飛んできた二枚の札が空中でぶつかる（ラグビーのタックル）。最後に芒に月が手前に叩きつけられる。空を雁が渡る。 |
| 3 得点 | 166–230 | カメラが持ち上がる。金の明朝の役札「猪鹿蝶 五文」「赤短 五文」「五光 十文」が上から落ちて積み上がり、役名は画面に貼る縦書きの金箔の文字で、筆で書くように現れ、光の帯が走る（点数は朱）。 |
| 4 勝ち | 231–300 | 畳に座った自分の目線。五光の五枚が一枚ずつ手前に飛んできて扇に並び、そろった瞬間に金に光る。畳に朱の「勝」の印が押され、墨の円相が一息に描かれる。火花・金粉・桜吹雪。最後の 0.7 秒にサイトがロゴを画面の上の方に重ねる。 |

素材:
- 札: サイトと同じ絵（`img/cards/*.webp`、Louie Mantia・CC BY-SA 4.0）を、`build_hanafuda_3d.py` の札の形に貼ったもの
- 猪・鹿・蝶・雁・鳳凰: 元絵から切り抜いた絵（`make_sprites.py` → `sprites/`）。土煙のかたまり `dust.png` も同じスクリプトでノイズから作る
- 空・猪・鹿・蝶: Gemini で描いた絵（`gemini/` → `cut_gemini.py` で白い背景を抜いて `sprites_override/`）。無ければ手続き的な空と元絵の切り絵に戻る
- 文字: しっぽり明朝 B1 ExtraBold（`fonts/`、SIL Open Font License）

## 作り直し方

```bash
cd hanafuda_design/opening
# フォント（初回だけ。15MB なので git には入れていない）
mkdir -p fonts && curl -L -o fonts/ShipporiMinchoB1-ExtraBold.ttf https://github.com/google/fonts/raw/main/ofl/shipporiminchob1/ShipporiMinchoB1-ExtraBold.ttf
blender -b -P make_sprites.py                                         # 切り絵（元絵が変わったときだけ）
blender -b -P build_opening.py -- --frames-out /tmp/op-land            # 横 1920×1080
blender -b -P build_opening.py -- --format portrait --frames-out /tmp/op-port   # 縦 1080×1920
sh encode.sh /tmp/op-land ../../video/opening
sh encode.sh /tmp/op-port ../../video/opening-portrait
```

確認用の静止画: `blender -b -P build_opening.py -- --stills /tmp/st --pct 33 --samples 16 --frames 30,63,128,212,275`
