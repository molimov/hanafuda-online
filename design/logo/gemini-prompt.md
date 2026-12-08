# Gemini 用プロンプト（SCRUM HANAFUDA のロゴ）

画像生成は英語の方が安定します。下の英文をそのまま貼り、日本語は意図の説明です。
生成した画像は、そのままではなく「形の案」として使い、最後は SVG に描き直すのがおすすめです（小さいサイズでつぶれないように）。

## 1. マーク（アイコン）

```
Flat vector app icon for a web game called "SCRUM HANAFUDA", an online version of the Japanese flower-card game koi-koi.
A rounded square tile (corner radius about 25% of the width) in deep indigo #121a2c.
Inside it, a single minimal geometric motif built from hanafuda cards: [MOTIF].
Cards are tall rectangles with the real hanafuda proportion 32:54 and slightly rounded corners.
Palette strictly limited to: indigo #121a2c, warm off-white #f2ead8, vermilion #c8452f, muted gold #c9a45c, sumi black #1b1b1b.
Solid flat fills only: no gradients, no shadows, no outlines thicker than a hairline, no texture, no text, no letters.
Bold, simple silhouettes that stay readable at 16×16 pixels, like a favicon. Centered, generous padding, plain background.
Style reference: Swiss-modern geometric icon meets Edo-period woodblock color, calm and premium, not cute, not cartoon.
```

`[MOTIF]` を次のどれかに差し替える:

- 扇: `three cards fanned out like a hand, the front card off-white with one vermilion circle (the rising sun)`
- 十二か月: `twelve tiny cards in a 4-by-3 grid, tilted slightly; most off-white, four gold, one vermilion`
- 芒に月: `one vertical vermilion card with a large off-white full moon and low rolling black hills below it`

## 2. ロゴ（マーク＋文字）

```
Horizontal logo lockup: the icon above on the left, and to its right the wordmark "SCRUM HANAFUDA"
in a heavy, slightly wide geometric sans-serif (like Archivo ExtraBold, expanded), all caps, generous letter spacing.
"SCRUM" in off-white #f2ead8, "HANAFUDA" in muted gold #c9a45c, on a deep indigo #1c2742 background.
Flat vector, no effects, perfectly aligned baselines, the icon height equal to the cap height plus about 40%.
```

## 3. 気をつけること

- Gemini は文字をよく崩します。文字はこちら（Archivo 800）で組むので、**マークだけ**生成させるのが確実です。
- 「本物の花札の絵柄を写す」と頼むと、既存の札（任天堂などの商品）に似た絵が出ることがあります。上のように**幾何学的な形**で頼んでください。
- 何枚か出させて、形がいちばん単純なものを選ぶと、ファビコンでも読めます。
