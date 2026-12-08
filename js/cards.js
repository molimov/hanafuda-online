// 花札48枚の定義
// type: 'hikari'(光) | 'tane'(タネ) | 'tan'(短冊) | 'kasu'(カス)
// tag: 役判定用の特別な札の識別子

export const MONTHS = [
  null,
  { name: '松', color: '#2f6b3a' },
  { name: '梅', color: '#b8325a' },
  { name: '桜', color: '#e58fae' },
  { name: '藤', color: '#7a5ca8' },
  { name: '菖蒲', color: '#4a5fb0' },
  { name: '牡丹', color: '#c9384a' },
  { name: '萩', color: '#a0476b' },
  { name: '芒', color: '#b9963c' },
  { name: '菊', color: '#d9a520' },
  { name: '紅葉', color: '#c4501f' },
  { name: '柳', color: '#4f8a4a' },
  { name: '桐', color: '#6b4f8a' },
];

const DEFS = [
  // [月, 種類, 名前, タグ]
  [1, 'hikari', '松に鶴', 'tsuru'], [1, 'tan', '赤短', 'akatan'], [1, 'kasu', 'カス'], [1, 'kasu', 'カス'],
  [2, 'tane', '梅に鶯', 'uguisu'], [2, 'tan', '赤短', 'akatan'], [2, 'kasu', 'カス'], [2, 'kasu', 'カス'],
  [3, 'hikari', '桜に幕', 'sakura'], [3, 'tan', '赤短', 'akatan'], [3, 'kasu', 'カス'], [3, 'kasu', 'カス'],
  [4, 'tane', '藤に杜鵑', 'hototogisu'], [4, 'tan', '短冊'], [4, 'kasu', 'カス'], [4, 'kasu', 'カス'],
  [5, 'tane', '菖蒲に八橋', 'yatsuhashi'], [5, 'tan', '短冊'], [5, 'kasu', 'カス'], [5, 'kasu', 'カス'],
  [6, 'tane', '牡丹に蝶', 'cho'], [6, 'tan', '青短', 'aotan'], [6, 'kasu', 'カス'], [6, 'kasu', 'カス'],
  [7, 'tane', '萩に猪', 'inoshishi'], [7, 'tan', '短冊'], [7, 'kasu', 'カス'], [7, 'kasu', 'カス'],
  [8, 'hikari', '芒に月', 'tsuki'], [8, 'tane', '芒に雁', 'kari'], [8, 'kasu', 'カス'], [8, 'kasu', 'カス'],
  [9, 'tane', '菊に盃', 'sakazuki'], [9, 'tan', '青短', 'aotan'], [9, 'kasu', 'カス'], [9, 'kasu', 'カス'],
  [10, 'tane', '紅葉に鹿', 'shika'], [10, 'tan', '青短', 'aotan'], [10, 'kasu', 'カス'], [10, 'kasu', 'カス'],
  [11, 'hikari', '柳に小野道風', 'ame'], [11, 'tane', '柳に燕', 'tsubame'], [11, 'tan', '短冊'], [11, 'kasu', 'カス'],
  [12, 'hikari', '桐に鳳凰', 'houou'], [12, 'kasu', 'カス'], [12, 'kasu', 'カス'], [12, 'kasu', 'カス'],
];

export const CARDS = DEFS.map(([month, type, name, tag], id) => ({ id, month, type, name, tag: tag || null }));

export const TYPE_LABEL = { hikari: '光', tane: 'タネ', tan: '短冊', kasu: 'カス' };
