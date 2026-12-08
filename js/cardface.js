// 札の表の画像（img/cards/00.webp 〜 47.webp）
// 絵: Louie Mantia「Hanafuda with traditional colors (red border)」（Wikimedia Commons、CC BY-SA 4.0）
// 元の SVG は img/cards-svg/、描き出しは hanafuda_design/rasterize_cards.mjs（縦横比を実物の 32:54 に合わせている）。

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
