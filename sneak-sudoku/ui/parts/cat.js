/* ===== 像素猫（起司猫吉祥物）=====
   16x16 字符网格 → 运行时生成内联 SVG，一个 rect 一个像素。
   颜色全走 --cat-* CSS 变量（fill 引用变量），换主题零重绘；
   办公伪装皮肤（sheet/office2/office3）的灰化由 CSS filter 负责。
   网格字符：.=透明  O=轮廓  W=白毛  C=起司黄褐斑  E=黑瞳  I=黄虹膜
             H=眼高光  P=粉鼻  L=腮红  B=汗滴
   形象：标准起司猫（チー）—— 大头 + 小圆耳 + 头顶那块起司黄褐斑（名字由来）
   + 大而圆的眼睛（上缘黄虹膜带高光、下缘黑瞳）。左右不对称：左耳/左颊黄褐，
   右耳右脸近全白（用户参考照的招牌特征）。
   心情：idle 待机 / drowsy 眯眼摸鱼 / alarm 警觉(老板来了) / happy 通关偷笑。
   （伪装态不占心情：伪装皮肤一律灰化，猫不存在"表情"，只存在"低调"。） */
var CAT_BASE = [
  '................',
  '..O..........O..',
  '..OCO......OWO..',
  '..OCCO....OWWO..',
  '.OCCCCWWWWWWWWO.',
  '.OWCCCCWWWWWWWO.',
  '.OWWCCWWWWWWWWO.',
  '.OCCHIWWWWHIWWO.',
  '.OCCEEWWWWEEWWO.',
  '.OCCEEWWWWEEWWO.',
  '.OCCWWWPPWWWWWO.',
  '.OWWWWWOOWWWWWO.',
  '.OWWWWWWWWWWWWO.',
  '..OWWWWWWWWWWO..',
  '...OOOOOOOOOO...',
  '................'
];
/* 心情 = 行覆盖表（[行号, 整行]），只动眼睛/嘴/腮红/汗滴，其余继承 BASE。
   drowsy：眼睛收成两条横线（-- --），上缘虹膜消失；
   alarm：  左额角挂一滴汗（眼睛保持睁大，瞪视就够了，不必再放大）；
   happy：  眯眼笑 + 腮红 + 嘴张开露粉。 */
var CAT_MOODS = {
  idle:   [],
  drowsy: [[7, '.OCCWWWWWWWWWWO.'], [8, '.OCCOOWWWWOOWWO.'], [9, '.OCCWWWWWWWWWWO.']],
  alarm:  [[6, 'BOWWCCWWWWWWWWO.']],
  happy:  [[7, '.OCCWWWWWWWWWWO.'], [8, '.OCCOOWWWWOOWWO.'], [9, '.OCCWWWWWWWWWWO.'],
           [10, '.OCLWWWPPWWWLWO.'], [11, '.OWWWWWPPWWWWWO.']]
};
var CAT_PAL = { O: '--cat-o', W: '--cat-w', C: '--cat-c', E: '--cat-e',
                I: '--cat-i', H: '--cat-h', P: '--cat-p', L: '--cat-l', B: '--cat-b',
                Q: '--cat-p' };
var catMood = 'idle';

/* ---- 猫爪拍灯（.hintbtn .lamp）：8×8 猫爪印，三枚 = 每局三次提示 ----
   用掉一枚 → paintHint() 摘掉 .on → CSS 灰化降透明。
   网格：C=起司爪毛（三趾）  P=粉肉垫（大掌垫）  .=透明 */
var PAW_BASE = [
  'CC.CC.CC',
  'CC.CC.CC',
  'CC.CC.CC',
  '........',
  '..PPPP..',
  '.PPPPPP.',
  '.PPPPPP.',
  '..PPPP..'
];
var PAW_PAL = { C: '--cat-c', P: '--cat-p' };
function pawSvg() {
  var o = '';
  for (var y = 0; y < 8; y++) for (var x = 0; x < 8; x++) {
    var v = PAW_PAL[PAW_BASE[y].charAt(x)];
    if (v) o += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="var(' + v + ')"/>';
  }
  return '<svg viewBox="0 0 8 8" aria-hidden="true">' + o + '</svg>';
}
function paintPaws() {
  if (!el.btnHint) return;
  var lamps = el.btnHint.querySelectorAll('.lamp'), s = pawSvg();
  for (var i = 0; i < lamps.length; i++) {
    if (!lamps[i].firstChild) lamps[i].innerHTML = s;   // 只画一次；paintHint 只动 className
  }
}

function catSvg(mood) {
  var rows = CAT_BASE.slice();
  (CAT_MOODS[mood] || []).forEach(function (r) { rows[r[0]] = r[1]; });
  var o = '';
  for (var y = 0; y < 16; y++) for (var x = 0; x < 16; x++) {
    var v = CAT_PAL[rows[y].charAt(x)];
    if (v) o += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="var(' + v + ')"/>';
  }
  return '<svg viewBox="0 0 16 16" aria-hidden="true">' + o + '</svg>';
}
function setCatMood(m) {
  if (!CAT_MOODS[m]) m = 'idle';
  if (m === catMood) return;
  catMood = m;
  paintCats();
}
function paintCats() {
  var s = catSvg(catMood);
  if (el.brandCat)  el.brandCat.innerHTML  = s;
  if (el.statusCat) el.statusCat.innerHTML = s;
  if (el.edgeCatA)  el.edgeCatA.innerHTML  = edgeCatSvg(null);        // 趴边猫 A 帧
  if (el.edgeCatB)  el.edgeCatB.innerHTML  = edgeCatSvg(EDGE_CAT_B);  // 趴边猫 B 帧（尾巴抬起）
}

/* ---- 趴边小猫（EDGE_CAT）：26×12，侧身趴着睡，头朝右、尾巴在左 ----
   躲边时趴在露出的那条边栏上（布局/旋转/动画见 .edgecat CSS）。
   与主猫同一套配色与字母；左耳/左脸起司黄褐斑，闭眼（EE 两条横线）+ 腮红 L + 小嘴。
   B 帧只改尾巴那几行，A/B 交替 = 摆尾。每行必须恰好 26 字符。 */
var EDGE_CAT = [
  '...............O......O...',
  '..............OCO....OWO..',
  '.............OCCCO..OWWWO.',
  '.............OCCCCOOWWWWWO',
  '.............OCCCCCCWWWWWO',
  '......OOOOOOOOCCCWWWWWWWWO',
  '....OCCCCWWWWOCCEEWWWEEWWO',
  '...OWWWWWWWWWOCCLWWPWWLWWO',
  '..OWWWWWWWWWWOWWWWWOWWWWWO',
  'OCOWWWWWWWWWWOWWWWWWWWWWWO',
  'OCCOWWWWWWWWWOOWWWWWWWWWO.',
  '.OOOOOOOOOOOOOOOOOOOOOOOO.'
];
var EDGE_CAT_B = [
  [7,  'OC.OWWWWWWWWWOCCLWWPWWLWWO'],
  [8,  'OCOWWWWWWWWWWOWWWWWOWWWWWO'],
  [9,  '..OWWWWWWWWWWOWWWWWWWWWWWO'],
  [10, '...OWWWWWWWWWOOWWWWWWWWWO.'],
  [11, '....OOOOOOOOOOOOOOOOOOOOO.']
];
function edgeCatSvg(over) {
  var rows = EDGE_CAT.slice(), o = '', x, y, v;
  if (over) over.forEach(function (r) { rows[r[0]] = r[1]; });
  for (y = 0; y < rows.length; y++) for (x = 0; x < 26; x++) {
    v = CAT_PAL[rows[y].charAt(x)];
    if (v) o += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="var(' + v + ')"/>';
  }
  return '<svg viewBox="0 0 26 12" aria-hidden="true">' + o + '</svg>';
}

/* ---- 通关庆祝猫：同一只起司猫的全身正面像 20×20 ----
   WINCAT_BASE = 身体（手臂另行覆盖）；ARMS_DOWN = 双手叉在身侧。
   左边喇叭猫：叉腰身体右侧补 4 列，嘴边伸出一支金色喇叭（Y = --cat-i 金黄）；
     B 帧闭眼 + 腮红加宽 = 鼓腮用力吹。
   右边奖杯猫：20×20，双手把金奖杯（TROPHY）捧在胸前，爪子扣住两侧把手；
     B 帧把奖杯举到下巴、眼睛眯成笑、两侧闪光（配合 CSS wc-hop 跳起）。
   每行字符数必须固定（20，喇叭猫 24）。 */
var WINCAT_BASE = [
  '....O..........O....',
  '...OCO........OWO...',
  '...OCCOOOOOOOOWWO...',
  '..OCCCCWWWWWWWWWWO..',
  '..OCCCWWWWWWWWWWWO..',
  '..OCCHEWWWWWWHEWWO..',
  '..OCCEEWWWWWWEEWWO..',
  '..OCLWWWWPPWWWWLWO..',
  '..OWWWWWOPPOWWWWWO..',
  '..OWWWWWWOOWWWWWWO..',
  '...OWWWWWWWWWWWWO...',
  '....OOWWWWWWWWOO....',
  '.....OWWWWWWWWO.....',
  '....OWWCCWWWWWWO....',
  '....OWCCCWWWWWWO....',
  '....OWWCWWWWWWWO....',
  '....OWWWWWWWWWWO....',
  '.....OWWWOOWWWO.....',
  '.....OWWO..OWWO.....',
  '.....OOOO..OOOO.....'
];
var WINCAT_ARMS_DOWN = [
  [12, '...OOOWWWWWWWWOOO...'],
  [13, '..OWOWWCCWWWWWWOWO..'],
  [14, '..OWOWCCCWWWWWWOWO..'],
  [15, '..OPOWWCWWWWWWWOPO..'],
  [16, '..OOOWWWWWWWWWWOOO..']
];
/* 金奖杯 10×9：杯口 + 两侧细把手 + 加高的杯身（G 亮金 / Y 暗金做右侧阴影 / H 高光）+ 杯脚 + 底座；
   '.' = 透明（不覆盖底下的像素） */
var TROPHY = [
  '.OOOOOOOO.',
  'OOGGGHGYOO',
  'O.OGGHGO.O',
  'O.OGGGYO.O',
  '.OOGGGYOO.',
  '..OGGGYO..',
  '...OGYO...',
  '...OGYO...',
  '..OOOOOO..'
];
/* G 用固定色值（各主题都没有「亮金」变量）；pixelSvg 遇到 # 开头的值直接当颜色用 */
var WIN_PAL = { Y: '--cat-i', G: '#f5c542' };
for (var _k in CAT_PAL) WIN_PAL[_k] = CAT_PAL[_k];

function spriteRows(base, over, pad) {
  pad = pad || '';
  var rows = base.map(function (r) { return r + pad; });
  (over || []).forEach(function (o) { rows[o[0]] = o[1] + pad; });
  return rows;
}
function trumpetRows(blowing) {
  var rows = spriteRows(WINCAT_BASE, WINCAT_ARMS_DOWN, '....');
  function put(y, x0, x1, ch) {
    rows[y] = rows[y].slice(0, x0) + new Array(x1 - x0 + 2).join(ch) + rows[y].slice(x1 + 1);
  }
  /* 喇叭：嘴边吹口 → 管身横穿脸颊 → 右端喇叭口外扩 */
  put(5, 22, 23, 'O');
  put(6, 20, 21, 'O'); put(6, 22, 22, 'Y'); put(6, 23, 23, 'O');
  put(7, 11, 19, 'O'); put(7, 20, 22, 'Y'); put(7, 23, 23, 'O');
  put(8, 10, 10, 'O'); put(8, 11, 22, 'Y'); put(8, 23, 23, 'O');
  put(9, 11, 19, 'O'); put(9, 20, 22, 'Y'); put(9, 23, 23, 'O');
  put(10, 20, 21, 'O'); put(10, 22, 22, 'Y'); put(10, 23, 23, 'O');
  put(11, 22, 23, 'O');
  if (blowing) {                     // 闭眼（只留下眼线）+ 腮红外扩 = 鼓腮
    put(5, 5, 6, 'W'); put(5, 13, 14, 'W');
    put(6, 3, 3, 'L'); put(7, 3, 3, 'L');
  }
  return rows;
}
/* 把 s 盖到第 y 行第 x 列起；s 里的 '.' 不覆盖（保留底下的像素） */
function overlay(rows, y, x, s) {
  if (y < 0 || y >= rows.length) return;
  var r = rows[y].split('');
  for (var i = 0; i < s.length; i++) if (s.charAt(i) !== '.' && x + i >= 0 && x + i < r.length) r[x + i] = s.charAt(i);
  rows[y] = r.join('');
}
function trophyRows(raised) {
  /* 短手臂最自然的姿势 = 双手把奖杯捧在胸前：杯子从下巴下方一直挡到脚边，
     两只爪子从身体两侧伸出来扣住两边的把手（爪子画在奖杯之后 = 在杯子前面）。
     A 帧杯口在第 11 行（下巴下面），B 帧往上举 1 行到下巴 */
  var rows = spriteRows(WINCAT_BASE), top = raised ? 10 : 11, j;
  for (j = 0; j < TROPHY.length; j++) overlay(rows, top + j, 5, TROPHY[j]);
  var py = top + 2;                                       // 把手所在的两行
  overlay(rows, py,     2, 'OWW'); overlay(rows, py,     15, 'WWO');
  overlay(rows, py + 1, 2, 'OWP'); overlay(rows, py + 1, 15, 'PWO');   // P = 粉色肉垫露一点
  overlay(rows, py + 2, 2, '.OO'); overlay(rows, py + 2, 15, 'OO.');
  if (raised) {
    overlay(rows, 5, 5, 'WW'); overlay(rows, 5, 13, 'WW');   // 眼睛眯成笑（只剩下眼线）
    overlay(rows, 0, 0, '.Y.'); overlay(rows, 1, 0, 'YHY'); overlay(rows, 2, 0, '.Y.');      // 左上闪光
    overlay(rows, 0, 17, '.Y.'); overlay(rows, 1, 17, 'YHY'); overlay(rows, 2, 17, '.Y.');   // 右上闪光
  }
  return rows;
}
function pixelSvg(rows) {
  var w = rows[0].length, h = rows.length, o = '', x, y, v;
  for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
    v = WIN_PAL[rows[y].charAt(x)];
    if (v) o += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="' +
      (v.charAt(0) === '#' ? v : 'var(' + v + ')') + '"/>';
  }
  return '<svg viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true">' + o + '</svg>';
}
/* 只画一次（不跟 setCatMood 走）：造型固定，没必要每次换心情都重建 ~1500 个 rect */
function paintWinCats() {
  if (el.winCatL) {
    el.winCatL.children[0].innerHTML = pixelSvg(trumpetRows(false));
    el.winCatL.children[1].innerHTML = pixelSvg(trumpetRows(true));
  }
  if (el.winCatR) {
    el.winCatR.children[0].innerHTML = pixelSvg(trophyRows(false));
    el.winCatR.children[1].innerHTML = pixelSvg(trophyRows(true));
  }
}
/* 两只猫脚踩结算卡片的上沿，分站左右两端；卡片太靠上放不下时贴着浮层顶边。
   窗口尺寸变了重摆一次（卡片是居中的，位置会跟着变）。 */
function placeWinCats() {
  var ov = el.winOverlay, card = ov && ov.querySelector('.card');
  if (!card || ov.hidden || !ov.classList.contains('celebrate')) return;
  var o = ov.getBoundingClientRect(), r = card.getBoundingClientRect();
  /* 两只猫高度不同（奖杯猫头顶多出奖杯），按各自高度对齐脚底：脚踩卡片上沿往下 4px。
     卡片太靠上时整体往下挪，两只猫的脚仍在同一条线上。 */
  var hl = el.winCatL.offsetHeight || 60, hr = el.winCatR.offsetHeight || 60;
  var foot = Math.max(Math.max(hl, hr) + 2, r.top - o.top + 4);
  el.winCatL.style.left = Math.max(2, r.left - o.left - 10) + 'px';
  el.winCatL.style.top = (foot - hl) + 'px';
  el.winCatR.style.left = Math.min(o.width - 62, r.right - o.left - 50) + 'px';
  el.winCatR.style.top = (foot - hr) + 'px';
}
window.addEventListener('resize', placeWinCats);

function initCats() { paintCats(); paintPaws(); paintWinCats(); }   // bootInner() 里 el 注册完调用一次
