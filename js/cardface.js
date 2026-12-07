// 札の表の画像（Blender で描き出したもの: img/cards/00.webp 〜 47.webp）
// 元絵は hanafuda_design/hanafuda_sheet_*.jpg、描き出しは hanafuda_design/render_card_faces.py。

// 実物の花札と同じ縦横比（縦 54mm × 横 32mm）
export const CARD_RATIO = 54 / 32;

export const cardSrc = (id) => `img/cards/${String(id).padStart(2, '0')}.webp`;

export const cardFace = (id) => `<img src="${cardSrc(id)}" alt="" draggable="false" decoding="async">`;

// アニメーション中に画像の読み込み待ちでチラつかないよう、先に読み込んでおく
export function preloadCards() {
  for (let i = 0; i < 48; i++) {
    const img = new Image();
    img.src = cardSrc(i);
  }
}
