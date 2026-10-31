/**
 * make_ach_icons.js —— 批量生成 Steam 成就图标（32 个成就 × 已解锁 / 未解锁 = 64 张 JPG）。
 *
 *   cd sneak-sudoku/tools && npm install   （首次）
 *   node make_ach_icons.js
 *
 * 产出 assets/steam/achievements/：
 *   <API名>.jpg          已解锁，64×64
 *   <API名>_locked.jpg   未解锁：同图去色压暗
 *   preview.png          全部图标一览（放大 2 倍），检查用，不上传
 *
 * 画法：32×32 像素网格，每格放大 2 倍。猫头（CAT_BASE / CAT_MOODS 四种表情）与奖杯（TROPHY）
 * 直接从 ui/parts/cat.js 读，和游戏里是同一只猫；道具、底色在下面 ICONS 表里逐个配。
 * 成就列表以 ui/parts/achievements.js 的 ACH_DEFS 为准，漏配 / 多配都会报错。
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const EXE = require('./browser_path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'steam', 'achievements');

/* ---- 从游戏源码取猫：变量都是纯字面量，直接求值 ---- */
const catSrc = fs.readFileSync(path.join(ROOT, 'ui', 'parts', 'cat.js'), 'utf8');
function grab(name) {
  const m = catSrc.match(new RegExp('var ' + name + ' = (\\[[\\s\\S]*?\\]|\\{[\\s\\S]*?\\});'));
  if (!m) throw new Error('cat.js 里找不到 ' + name);
  return Function('return ' + m[1])();
}
const CAT_BASE = grab('CAT_BASE'), CAT_MOODS = grab('CAT_MOODS'), TROPHY = grab('TROPHY');

const achSrc = fs.readFileSync(path.join(ROOT, 'ui', 'parts', 'achievements.js'), 'utf8');
const ACH_IDS = (achSrc.match(/id: '(ACH_[A-Z0-9_]+)'/g) || []).map(s => s.slice(5, -1));

/* ---- 调色板：前半与 :root 的 --cat-* 一致，后半是道具用色 ---- */
const PAL = {
  O: '#4a4038', W: '#fbf6ee', C: '#e9a13b', E: '#3a3128', I: '#c8a83e', H: '#ffffff',
  P: '#d98c80', L: '#e8a0a0', B: '#7aa2ff', Q: '#d98c80',
  G: '#f5c542', Y: '#c8a83e', K: '#2b2b2b', R: '#d9534f', r: '#f2a39f',
  N: '#8a5a3b', n: '#d9b38c', S: '#c4c8d0', s: '#7b808a', b: '#bcd3fb', u: '#4f7fe0',
  T: '#2f9e6b', t: '#bfe6cf', F: '#ff8a3d', f: '#ffd25e', V: '#8e6ad8'
};
/* 分类底色：上 / 下两色竖向渐变 + 1 格描边 */
const BG = {
  A: ['#e3edff', '#b9cffa', '#6f8fd6'],   // 职场晋升
  B: ['#e0f5e7', '#b2e2c1', '#5aa877'],   // 工作能力
  C: ['#efe6fc', '#cdb9f2', '#8e6ad8'],   // 摸鱼艺术
  D: ['#ffeedd', '#ffcc9c', '#e09050'],   // 彩蛋
  night: ['#4a4f86', '#23264a', '#15172e']
};

/* ---- 道具像素图（'.' 透明） ---- */
const SP = {
  doc: [
    'OOOOOOO..', 'OWWWWWOO.', 'OWsssWOWO', 'OWWWWWOOO', 'OWsssssWO', 'OWWWWWWWO',
    'OWsssssWO', 'OWWWWWWWO', 'OWssssWWO', 'OWWWWWWWO', 'OOOOOOOOO'],
  pencil: ['....OO', '...OrO', '..OfO.', '.OfO..', 'OnO...', 'OO....'],
  popper: [
    '.........R..', '..u....f....', '......R...u.', '....f.......', '.R......O...',
    '.......OCO..', '......OCGO.f', '.....OCGCO..', '....OCGCGO..', '...OCGCGO.R.',
    '..OCGCGO....', '.OGCGOO.....', '.OOO........'],
  folder: [
    '.OOOO.......', 'OfffffOOOOO.', 'OffWWWWWWffO', 'OOOOOOOOOOOO', 'OCCCCCCCCCCO',
    'OCCCCCCCCCCO', 'OCCCCCCCCCCO', 'OCCCCCCCCCCO', 'OCCCCCCCCCCO', 'OOOOOOOOOOOO'],
  cabinet: [
    'OOOOOOOOOO', 'OSSSSSSSSO', 'OSOOOOOOSO', 'OSOSssSOSO', 'OSOOOOOOSO', 'OSSSSSSSSO',
    'OSOOOOOOSO', 'OSOSssSOSO', 'OSOOOOOOSO', 'OSSSSSSSSO', 'OSOOOOOOSO', 'OSOSssSOSO',
    'OSOOOOOOSO', 'OSSSSSSSSO', 'OOOOOOOOOO'],
  building: [
    '....OOO....', '....OsO....', '.OOOOOOOOO.', '.OSSSSSSSO.', '.OSbSbSbSO.',
    '.OSSSSSSSO.', '.OSbSbSbSO.', '.OSSSSSSSO.', '.OSbSbSbSO.', '.OSSSSSSSO.',
    '.OSbSbSbSO.', '.OSSSSSSSO.', '.OSSONOSSO.', '.OSSONOSSO.', 'OOOOOOOOOOO'],
  chart: [
    'O.........OOO', 'O.........OuO', 'O.....OOO.OuO', 'O.....OuO.OuO', 'O.....OuO.OuO',
    'O.OOO.OuO.OuO', 'O.OuO.OuO.OuO', 'O.OuO.OuO.OuO', 'O.OuO.OuO.OuO', 'OOOOOOOOOOOOO'],
  medal: [
    'OOO...OOO', 'ORRO.OuuO', '.ORROuuO.', '..ORRuO..', '...OOO...', '..OGGGO..',
    '.OGGYGGO.', '.OGYYGGO.', '.OGGYGGO.', '.OGGYGGO.', '.OGYYYGO.', '..OGGGO..', '...OOO...'],
  bolt: [
    '....OOOO', '...OffO.', '...OfO..', '..OffO..', '..OfO...', '.OffOOO.', '.OffffO.',
    '.OOOffO.', '...OfO..', '...OfO..', '..OfO...', '..OO....', '.O......'],
  brain: [
    '..OOOOOOOO..', '.OLLPLLPLLO.', 'OLLPLLLPLLLO', 'OLPLLPLLPLLO', 'OLLLPLLLLPLO',
    'OLPLLLPLLLLO', '.OLLPLLLPLO.', '..OOOLLOOO..', '....OLLO....', '....OOOO....'],
  watch: [
    '....OOO....', '.....O.....', '..OOOOOOO..', '.OWWWWWWWO.', 'OWWWWOWWWWO',
    'OWWWWOWWWWO', 'OWWWWOWWWWO', 'OWWWWWOWWWO', 'OWWWWWWOWWO', '.OWWWWWWWO.', '..OOOOOOO..'],
  rocket: [
    '.....O.....', '....ORO....', '...ORRRO...', '...OWWWO...', '...OWbWO...',
    '...OubuO...', '...OWWWO...', '...OWWWO...', '..OROWORO..', '.ORROWORRO.',
    '.OOOOOOOOO.', '....OfO....', '....fFf....', '.....f.....'],
  fire: [
    '....O.....', '...OFO....', '...OFFO.O.', '..OFFFOOFO', '..OFFFFFFO', '.OFFfFFFFO',
    '.OFFffFFFO', 'OFFfffFFFO', 'OFffffFfFO', 'OFfffffffO', '.OFfffffO.', '..OOOOOO..'],
  sheet: [
    'OOOOOOOOOOOOOOOOOOOOOOOOOO', 'OTTTTTTTTTTTTTTTTTTTTTTTTO', 'OtttOtttttOtttttOtttttOttO',
    'OOOOOOOOOOOOOOOOOOOOOOOOOO', 'OWWWOWWWWWOWWWWWOWWWWWOWWO', 'OOOOOOOOOOOOOOOOOOOOOOOOOO',
    'OWWWOWWWWWOWWsWWOWWWWWOWWO', 'OOOOOOOOOOOOOOOOOOOOOOOOOO', 'OWWWOWWWWWOWWWWWOWsWWWOWWO',
    'OOOOOOOOOOOOOOOOOOOOOOOOOO', 'OWWWOWWWWWOWWWWWOWWWWWOWWO', 'OOOOOOOOOOOOOOOOOOOOOOOOOO'],
  bricks: [
    'OOOOOOOOOOOOOO', 'ONNNONNNNNONNO', 'ONNNONNNNNONNO', 'OOOOOOOOOOOOOO', 'ONNNNNONNNNNOO',
    'ONNNNNONNNNNOO', 'OOOOOOOOOOOOOO', 'ONNNONNNNNONNO', 'ONNNONNNNNONNO', 'OOOOOOOOOOOOOO',
    'ONNNNNONNNNNOO', 'ONNNNNONNNNNOO', 'OOOOOOOOOOOOOO', 'ONNNONNNNNONNO', 'ONNNONNNNNONNO',
    'OOOOOOOOOOOOOO', 'ONNNNNONNNNNOO', 'ONNNNNONNNNNOO', 'OOOOOOOOOOOOOO', 'ONNNONNNNNONNO',
    'ONNNONNNNNONNO', 'OOOOOOOOOOOOOO', 'ONNNNNONNNNNOO', 'ONNNNNONNNNNOO', 'OOOOOOOOOOOOOO',
    'ONNNONNNNNONNO', 'ONNNONNNNNONNO', 'OOOOOOOOOOOOOO', 'ONNNNNONNNNNOO', 'OOOOOOOOOOOOOO'],
  grid: [
    'OOOOOOOOOOOOOOOOOOOOOOOOOOOO', 'OtttOtttOtttOtttOtttOtttOttO', 'OOOOOOOOOOOOOOOOOOOOOOOOOOOO',
    'OTTTOWWWOWWWOWWWOWWWOWWWOWWO', 'OOOOOOOOOOOOOOOOOOOOOOOOOOOO', 'OTTTOWWWOWWWOWWWOWWWOWWWOWWO',
    'OOOOOOOOOOOOOOOOOOOOOOOOOOOO', 'OTTTOWWWOWWWOWWWOWWWOWWWOWWO', 'OOOOOOOOOOOOOOOOOOOOOOOOOOOO'],
  briefcase: [
    '....OOOOO....', '....O...O....', 'OOOOOOOOOOOOO', 'ONNNNNNNNNNNO', 'ONNNNNNNNNNNO',
    'OOOOOGGGOOOOO', 'ONNNNOGONNNNO', 'ONNNNNNNNNNNO', 'ONNNNNNNNNNNO', 'OOOOOOOOOOOOO'],
  crown: ['O...OO...O', 'OO.OGGO.OO', 'OGOGGGGOGO', 'OGGGRGGGGO', 'OGGGGGGGGO', 'OOOOOOOOOO'],
  fish: ['..OOOO.O', '.ObbbbOO', 'ObKbbbbO', '.ObbbbOO', '..OOOO.O'],
  badge: ['.OOOOO.', 'OuuuuuO', 'OuWWWuO', 'OuWsWuO', 'OuWWWuO', 'OuuuuuO', '.OOOOO.'],
  mug: [
    '.s.s.....', '..s.s....', 'OOOOOOO..', 'OWWWWWOOO', 'OWNNNWO.O', 'OWWWWWO.O',
    'OWWWWWOOO', 'OWWWWWO..', '.OOOOO...'],
  clock: [
    '....OOOOO....', '..OOWWWWWOO..', '.OWWWWOWWWWO.', '.OWWWWOWWWWO.', 'OWWWWWOWWWWWO',
    'OWWWWWOWWWWWO', 'OWWWWWOWWWWWO', 'OWWWWWWOWWWWO', 'OWWWWWWWOWWWO', '.OWWWWWWWOWO.',
    '.OWWWWWWWWWO.', '..OOWWWWWOO..', '....OOOOO....'],
  bento: [
    'OOOOOOOOOOOOO', 'OWWWWWOTTtTTO', 'OWWHWWOTtTTtO', 'OWWWWWOTTTtTO', 'OOOOOOOOOOOOO',
    'OFFfFFORRrRRO', 'OFfFFfORrRRrO', 'OOOOOOOOOOOOO'],
  sticks: ['O.......', '.O.O....', '..O.O...', '...O.O..', '....O.O.', '.....O.O'],
  moon: [
    '...OOO...', '..OffO...', '.OffO....', 'OffO.....', 'OffO.....', 'OffO.....',
    'OfffO....', '.OfffOOO.', '..OffffO.', '...OOOO..'],
  heart: ['.RR.RR.', 'RRRRRRR', 'RRrRRRR', '.RRRRR.', '..RRR..', '...R...'],
  heartS: ['R.R', 'RRR', '.R.'],
  calendar: [
    '.O..O..O..O..', 'OOOOOOOOOOOOO', 'ORRRRRRRRRRRO', 'ORRRRRRRRRRRO', 'OOOOOOOOOOOOO',
    'OWWWWWWWWWWWO', 'OWWWWWWWWWWWO', 'OWWWWWWWWWWWO', 'OWWWWWWWWWWWO', 'OWWWWWWWWWWWO',
    'OWWWWWWWWWWWO', 'OWWWWWWWWWWWO', 'OOOOOOOOOOOOO'],
  spark: ['.f.', 'fHf', '.f.'],
  star: ['f'],
  sweat: ['.B.', 'BBB', 'BHB', '.B.'],
  trophy: TROPHY
};

/* 3×5 数字字体（含 H = 小时） */
const DIGITS = {
  0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'],
  2: ['111', '001', '111', '100', '111'], 3: ['111', '001', '011', '001', '111'],
  4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '010', '010', '010'],
  8: ['111', '101', '111', '101', '111'], 9: ['111', '101', '111', '001', '111'],
  H: ['101', '101', '111', '101', '101']
};

/* ---- 每个成就一个场景 ----
   bg：分类底色；cat：{ x, y, mood, scale, alpha }（scale 2 = 猫头占满画布）；
   items：[道具名, x, y]，后画的盖前面；num：右下角数字牌（可给 [文字, x, y]） */
const ICONS = {
  ACH_FIRST_CLEAR: { bg: 'A', cat: { x: 1, y: 15, mood: 'happy' }, items: [['popper', 18, 3]] },
  ACH_CLEAR_10:    { bg: 'A', cat: { x: 1, y: 15 }, items: [['doc', 19, 3]], num: '10' },
  ACH_CLEAR_50:    { bg: 'A', cat: { x: 1, y: 15 }, items: [['folder', 18, 4]], num: '50' },
  ACH_CLEAR_200:   { bg: 'A', cat: { x: 1, y: 15 }, items: [['cabinet', 19, 2]], num: '200' },
  ACH_ALL_PUZZLES: { bg: 'A', cat: { x: 1, y: 15, mood: 'happy' }, items: [['building', 19, 3]] },
  ACH_UNLOCK_D2:   { bg: 'A', cat: { x: 1, y: 15 }, items: [['chart', 17, 4]], num: '2' },
  ACH_UNLOCK_D3:   { bg: 'A', cat: { x: 1, y: 15 }, items: [['chart', 17, 4]], num: '3' },
  ACH_UNLOCK_D4:   { bg: 'A', cat: { x: 1, y: 15 }, items: [['chart', 17, 4]], num: '4' },
  ACH_UNLOCK_D5:   { bg: 'A', cat: { x: 1, y: 15, mood: 'happy' }, items: [['chart', 17, 4]], num: '5' },
  ACH_ALL_D5:      { bg: 'A', cat: { x: 8, y: 2, mood: 'happy' }, items: [['crown', 11, 0], ['trophy', 11, 19], ['spark', 4, 20], ['spark', 25, 22]] },

  ACH_CLEAN_1:     { bg: 'B', cat: { x: 1, y: 15 }, items: [['doc', 18, 3], ['pencil', 24, 10]] },
  ACH_CLEAN_20:    { bg: 'B', cat: { x: 1, y: 15, mood: 'happy' }, items: [['medal', 20, 2]], num: '20' },
  ACH_COMBO_20:    { bg: 'B', cat: { x: 1, y: 15, mood: 'alarm' }, items: [['bolt', 21, 2]], num: '20' },
  ACH_PERFECT_RUN: { bg: 'B', cat: { x: 1, y: 15, mood: 'happy' }, text: ['100', 'R', 7, 3, 2] },
  ACH_NO_NOTES:    { bg: 'B', cat: { x: 1, y: 15 }, items: [['brain', 18, 4]] },
  ACH_SPEED_D1:    { bg: 'B', cat: { x: 1, y: 15 }, items: [['watch', 19, 3]], num: '3' },
  ACH_SPEED_D3:    { bg: 'B', cat: { x: 1, y: 15, mood: 'happy' }, items: [['rocket', 19, 1]], num: '10' },
  ACH_SPEED_D5:    { bg: 'B', cat: { x: 1, y: 15, mood: 'alarm' }, items: [['fire', 20, 3]], num: '25' },

  ACH_BOSS_FIRST:  { bg: 'C', cat: { x: 0, y: 0, mood: 'alarm', scale: 2 }, items: [['sweat', 25, 9], ['spark', 26, 3]] },
  ACH_BOSS_100:    { bg: 'C', cat: { x: 8, y: 5, mood: 'idle' }, items: [['sheet', 3, 15]], num: '100' },
  ACH_EDGE_50:     { bg: 'C', cat: { x: 6, y: 9 }, items: [['bricks', 17, 1]], num: '50' },
  ACH_OFFICE_10:   { bg: 'C', cat: { x: 8, y: 7, mood: 'happy' }, items: [['grid', 2, 21]], num: ['10', 2, 2] },
  ACH_STEALTH_CLEAR: { bg: 'C', cat: { x: 0, y: 0, scale: 2, alpha: 0.35 }, num: ['20', 2, 2] },
  ACH_PAID_1H:     { bg: 'C', cat: { x: 1, y: 15, mood: 'happy' }, items: [['briefcase', 17, 5]], num: '1H' },
  ACH_PAID_10H:    { bg: 'C', cat: { x: 5, y: 9, mood: 'happy' }, items: [['crown', 8, 4], ['badge', 3, 21], ['fish', 19, 17]], num: ['10H', 17, 2] },
  ACH_MONDAY:      { bg: 'C', cat: { x: 1, y: 15, mood: 'drowsy' }, items: [['mug', 20, 6], ['sweat', 14, 15]] },
  ACH_FRIDAY:      { bg: 'C', cat: { x: 1, y: 15, mood: 'happy' }, items: [['clock', 17, 3]] },
  ACH_LUNCH:       { bg: 'C', cat: { x: 1, y: 15, mood: 'happy' }, items: [['bento', 17, 7], ['sticks', 20, 1]] },
  ACH_OVERTIME:    { bg: 'night', cat: { x: 1, y: 15, mood: 'drowsy' }, items: [['moon', 20, 3], ['star', 15, 4], ['star', 28, 14], ['star', 18, 13], ['star', 6, 6], ['spark', 9, 2]] },

  ACH_PET_CAT:     { bg: 'D', cat: { x: 0, y: 2, mood: 'happy', scale: 2 }, items: [['heart', 22, 1], ['heartS', 18, 6], ['heartS', 3, 2]] },
  ACH_STREAK_7:    { bg: 'D', cat: { x: 1, y: 15, mood: 'happy' }, items: [['calendar', 17, 4]], text: ['7', 'E', 21, 11, 1] },
  ACH_TROPHY_CAT:  { bg: 'D', cat: { x: 8, y: 2, mood: 'happy' }, items: [['trophy', 11, 19], ['spark', 4, 18], ['spark', 25, 18], ['star', 6, 4], ['star', 26, 6]] }
};

const missing = ACH_IDS.filter(id => !ICONS[id]);
const extra = Object.keys(ICONS).filter(id => ACH_IDS.indexOf(id) < 0);
if (missing.length || extra.length || ACH_IDS.length !== 32) {
  console.error('成就表与图标表对不上：缺 ' + missing.join(',') + '；多 ' + extra.join(','));
  process.exit(1);
}

/* ---- 在 32×32 网格上合成一个场景，返回 [y][x] = 颜色或 null（alpha 另存） ---- */
function compose(def) {
  const W = 32, px = [], al = [];
  for (let y = 0; y < W; y++) { px.push(new Array(W).fill(null)); al.push(new Array(W).fill(1)); }
  const bg = BG[def.bg];
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const edge = x === 0 || y === 0 || x === W - 1 || y === W - 1;
    px[y][x] = edge ? bg[2] : mix(bg[0], bg[1], y / (W - 1));
  }
  function put(x, y, c, a) {
    if (x < 1 || y < 1 || x > W - 2 || y > W - 2 || !c) return;   // 描边留给底框
    if (a == null || a >= 1) { px[y][x] = c; return; }
    px[y][x] = mix(px[y][x], c, a);
  }
  function sprite(rows, ox, oy, scale, alpha) {
    scale = scale || 1;
    rows.forEach((r, y) => r.split('').forEach((ch, x) => {
      if (ch === '.' || ch === ' ') return;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++)
        put(ox + x * scale + dx, oy + y * scale + dy, PAL[ch], alpha);
    }));
  }
  if (def.cat) {
    const rows = CAT_BASE.slice();
    (CAT_MOODS[def.cat.mood || 'idle'] || []).forEach(o => { rows[o[0]] = o[1]; });
    sprite(rows, def.cat.x, def.cat.y, def.cat.scale, def.cat.alpha);
  }
  (def.items || []).forEach(it => sprite(SP[it[0]], it[1], it[2]));
  if (def.text) {                     // [文字, 色, x, y, 放大]
    const [s, col, x0, y0, sc] = def.text;
    s.split('').forEach((ch, i) => DIGITS[ch].forEach((r, y) => r.split('').forEach((b, x) => {
      if (b !== '1') return;
      for (let dy = 0; dy < sc; dy++) for (let dx = 0; dx < sc; dx++)
        put(x0 + (i * 4 + x) * sc + dx, y0 + y * sc + dy, PAL[col]);
    })));
  }
  if (def.num) {                      // 数字牌：白底描边圆角小牌，默认贴右下角
    const [s, bx, by] = Array.isArray(def.num) ? def.num : [def.num];
    const w = s.length * 4 + 3, h = 9;
    const x0 = bx != null ? bx : W - 2 - w, y0 = by != null ? by : W - 2 - h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const corner = (x === 0 || x === w - 1) && (y === 0 || y === h - 1);
      if (corner) continue;
      const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      put(x0 + x, y0 + y, border ? PAL.O : PAL.W);
    }
    s.split('').forEach((ch, i) => DIGITS[ch].forEach((r, y) => r.split('').forEach((b, x) => {
      if (b === '1') put(x0 + 2 + i * 4 + x, y0 + 2 + y, PAL.E);
    })));
  }
  return px;
}

function hex(c) { return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)); }
function mix(a, b, t) {
  const A = hex(a), B = hex(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
/* 未解锁：去色后压暗、略提底，保持轮廓能认出来 */
function locked(c) {
  const [r, g, b] = hex(c);
  const l = Math.round((0.299 * r + 0.587 * g + 0.114 * b) * 0.55 + 28);
  const h = Math.min(255, l).toString(16).padStart(2, '0');
  return '#' + h + h + h;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const scenes = ACH_IDS.map(id => ({ id, px: compose(ICONS[id]) }));
  scenes.forEach(s => { s.gray = s.px.map(r => r.map(locked)); });

  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const page = await browser.newPage();
  const files = await page.evaluate(scenes => {
    function draw(px, cell) {
      const c = document.createElement('canvas');
      c.width = c.height = 32 * cell;
      const g = c.getContext('2d');
      px.forEach((r, y) => r.forEach((col, x) => { g.fillStyle = col; g.fillRect(x * cell, y * cell, cell, cell); }));
      return c;
    }
    const out = {};
    scenes.forEach(s => {
      out[s.id + '.jpg'] = draw(s.px, 2).toDataURL('image/jpeg', 1);
      out[s.id + '_locked.jpg'] = draw(s.gray, 2).toDataURL('image/jpeg', 1);
    });
    /* 一览图：每行 8 个，每个下面并排放未解锁版，放大 2 倍 */
    const cell = 4, tile = 32 * cell, gap = 12, cols = 8;
    const sheet = document.createElement('canvas');
    sheet.width = cols * (tile + gap) + gap;
    sheet.height = Math.ceil(scenes.length / cols) * (tile * 2 + gap * 2 + 14) + gap;
    const g = sheet.getContext('2d');
    g.fillStyle = '#f3f1ec'; g.fillRect(0, 0, sheet.width, sheet.height);
    g.font = '11px monospace'; g.fillStyle = '#333';
    scenes.forEach((s, i) => {
      const x = gap + (i % cols) * (tile + gap), y = gap + Math.floor(i / cols) * (tile * 2 + gap * 2 + 14);
      g.drawImage(draw(s.px, cell), x, y);
      g.drawImage(draw(s.gray, cell), x, y + tile + 4);
      g.fillText(s.id.replace('ACH_', ''), x, y + tile * 2 + 16);
    });
    out['preview.png'] = sheet.toDataURL('image/png');
    return out;
  }, scenes);
  await browser.close();

  Object.keys(files).forEach(name => {
    fs.writeFileSync(path.join(OUT, name), Buffer.from(files[name].split(',')[1], 'base64'));
  });
  console.log('写出 ' + Object.keys(files).length + ' 个文件 → ' + OUT);
})().catch(e => { console.error(e); process.exit(1); });
