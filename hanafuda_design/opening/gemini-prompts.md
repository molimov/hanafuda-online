# Gemini で作ると良くなる素材（オープニング映像）

今の映像は、すべて手元の元絵と Blender の手続き的な描画で作っています。
次の素材を Gemini で描いて所定の場所に置くと、`build_opening.py` を走らせ直すだけで差し替わります。

| 素材 | 置き場所 | 今の作り方 | 差し替える効果 |
| --- | --- | --- | --- |
| 夕焼けの空 | `opening/sprites_override/sky.png` | 手続き的なグラデーション＋金箔の霞 | 雲の描き込み・金箔の質感が一気に上がる |
| 走る猪（横向き） | `opening/sprites_override/boar.png` | 萩に猪の元絵（約 300px） | 手前を走るときの解像度。走る姿勢 |
| 跳ねる鹿（横向き） | `opening/sprites_override/deer.png` | 紅葉に鹿の元絵（立ち姿） | 跳ぶ姿勢になる |
| 蝶 | `opening/sprites_override/butterfly.png` | 牡丹に蝶の元絵 | 解像度 |

動物の絵は **背景を透明にした PNG** にしてください。Gemini は透明を出せないことが多いので、
「真っ白な背景」で描かせて、届いたら私（Claude）が `make_sprites.py` と同じ方法で切り抜きます。
左向き（頭が左）で描かせてください。群れは左へ走ります。

共通の約束（どのプロンプトにも入っています）:
- 花札（江戸の木版画）の画風: 太く均一な墨の輪郭線、平らな色面、わずかな刷毛むら、和紙の質感
- 色は朱・墨・金・藍・若草・胡粉の白に限る
- 写真風・3DCG 風・アニメ風・水彩のにじみは避ける
- 既存の商品（任天堂の花札など）の絵柄を写さない。あくまで「その画風で新しく描く」

---

## 1. 空（横長 16:9 と 縦長 9:16 の 2 枚）

```
A wide panoramic sky painted in the style of an Edo-period hanafuda card and ukiyo-e woodblock print.
A dramatic sunset sky: deep vermilion red (#c8452f) near the horizon fading upward into deep indigo night (#121a2c).
A huge pale-gold setting sun sits low, slightly right of center, its lower edge just above the horizon line.
Long horizontal bands of stylized gold-leaf mist (suyari-gasumi), with soft rounded ends and thin dark outlines,
drift across the sky in three or four layers; the gold has the subtle square seams of real gold leaf.
A thin flock of geese in a V formation far away. Nothing on the ground: the bottom 12% of the image is
just the horizon glow, no land, no buildings, no people, no text.
Flat color fields, bold even ink outlines, slight washi paper texture, no photographic lighting, no 3D render look.
Aspect ratio 16:9, very high resolution.
```

縦長は最後の行を `Aspect ratio 9:16, the sun in the upper third` に変えて描かせてください。

## 2. 走る猪

```
A wild boar galloping to the left at full speed, seen exactly from the side, all four legs off the ground in mid-stride,
head low, tusks visible, bristly mane raised, a small cloud of dust kicked up behind its hind legs.
Drawn in the style of a traditional Japanese hanafuda card (the boar of the bush clover card):
bold uniform black ink outlines, flat earthy brown fills with fine hatching for fur, Edo woodblock print look.
Isolated on a pure flat white background, no ground, no plants, no shadow, no border, no text.
High resolution, the boar fills 80% of the width.
```

## 3. 跳ねる鹿

```
A sika deer stag leaping to the left, seen exactly from the side, body stretched in a full leap,
forelegs tucked forward and hind legs extended, antlers with three points, white spots on a warm tan coat.
Drawn in the style of a traditional Japanese hanafuda card (the deer of the maple card):
bold uniform black ink outlines, flat colors, Edo woodblock print look.
Isolated on a pure flat white background, no ground, no maple leaves, no shadow, no border, no text.
High resolution, the deer fills 80% of the width.
```

## 4. 蝶（羽を開いた形と、閉じかけの形の 2 枚）

```
A single butterfly seen from above with wings fully open, symmetrical,
wings in vermilion, violet and gold with concentric eye spots and bold black ink outlines,
in the style of the butterfly on a traditional Japanese hanafuda peony card, Edo woodblock print look.
Isolated on a pure flat white background, no flowers, no shadow, no text. High resolution.
```

2 枚目は `wings fully open` を `wings half closed, seen from a three-quarter angle` に変えます。
2 枚そろうと、羽ばたきを本物らしく切り替えられます。
