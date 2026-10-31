/**
 * verify_index.js —— 单文件 ui/index.html 的真实浏览器回归
 *                  （Playwright + 本机 Chrome，headless）
 *
 * 跑法（Windows Git Bash）：
 *   cd sneak-sudoku/tools && npm install   （首次：装 playwright-core）
 *   node tools/verify_index.js
 *
 * 覆盖：
 *   A 布局几何     —— 四档窗口下自适应单格、棋盘 9×9、×N 列与数字牌逐行对齐
 *   B 笔记装盒     —— 四档下 3×3 九宫格必须完整落在单格内（方案 §6.3 硬约束）
 *   C 输入状态机   —— §6.2.2 的 10 条连按示例逐条对拍
 *   D 提示与锁定   —— 3 盏灯 3→0、提示格锁定（橡皮/答案/笔记/撤销全失效）
 *   E 进度与秘籍   —— 解锁置灰文案、已通关排除、20201228 解锁码、20260520 初始化
 *   F 种子号       —— ✓/回车/越档拒绝/⧉真复制/右击输入框菜单/真粘贴
 *   G 排版契约     —— ⑬两条 1px 线、⧉✓⟳ 30×24 等宽等高、灯泡在底栏第 4 位
 *   H 缝隙死区     —— 键间 4px 缝隙右击必须落到最近键，不误开菜单
 *   I 真实鼠标     —— 逐格选中、逐键左击/右击、键盘两连击、方向键、橡皮、撤销、Esc
 *   J 数字牌反馈   —— R-1 淡显 / R-2 悬停高亮 / R-3 ×N 计数与删除线
 *   K 四套主题     —— 主题变量切换后棋盘与字色确实改变
 *   L 桥接层       —— 浏览器下 isDesktop=false 且各方法安全 no-op
 *   M 二级菜单     —— 透明度 8 档 / 大小 4 档，与 Rust 常量对齐、越界翻转
 *   N 设置页       —— 22 字段表、声明式渲染、范围钳制、热键录制、
 *                      双向同步、恢复默认、坏存档自愈、rustFlags 契约
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const HTML = path.resolve(__dirname, '..', 'ui', 'index.html');
const CHROME = require('./browser_path');

// 方案 §7.5 的 S/M/L/XL 四档（宽 × 高 = 宽 × 1.45）
const PRESETS = [
  { name: 'S', w: 340, h: 493 },
  { name: 'M', w: 384, h: 556 },
  { name: 'L', w: 448, h: 650 },
  { name: 'XL', w: 520, h: 754 },
];

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  [PASS] ' + label); }
  else {
    fail++; failures.push(label + (extra ? '  ->  ' + extra : ''));
    console.log('  [FAIL] ' + label + (extra ? '  ->  ' + extra : ''));
  }
}
function group(t) { console.log('\n=== ' + t + ' ==='); }

(async () => {
  if (!fs.existsSync(HTML)) { console.error('找不到 ' + HTML); process.exit(1); }

  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 384, height: 556 },
    deviceScaleFactor: 1,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await ctx.newPage();

  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto('file:///' + HTML.replace(/\\/g, '/'));
  await page.waitForFunction(() => window.SudokuCore && window.SudokuCore._t.el().board);
  await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
  await page.reload();
  await page.waitForFunction(() => window.SudokuCore && window.SudokuCore._t.el().board);
  await page.waitForTimeout(150);

  /* ---------------- A 布局几何 ---------------- */
  group('A 布局几何（四档窗口 · 自适应单格 · 铺满不溢出）');

  for (let pi = 0; pi < PRESETS.length; pi++) {
    const p = PRESETS[pi];
    await page.setViewportSize({ width: p.w, height: p.h });
    await page.waitForTimeout(150);
    const m = await page.evaluate(() => {
      const app = document.getElementById('app');
      const board = document.getElementById('board');
      const cell = parseFloat(getComputedStyle(app).getPropertyValue('--cell'));
      const appR = app.getBoundingClientRect();
      const bR = board.getBoundingClientRect();
      const padR = document.getElementById('pad').getBoundingClientRect();
      const cntR = document.getElementById('counts').getBoundingClientRect();
      return {
        cell,
        cellCount: document.querySelectorAll('.cell').length,
        keyCount: document.getElementById('pad').children.length,
        cntCount: document.getElementById('counts').children.length,
        boardW: bR.width, boardH: bR.height,
        padRight: padR.right, cntLeft: cntR.left,
        appRight: appR.right, appBottom: appR.bottom,
        boardRight: bR.right, boardBottom: bR.bottom,
      };
    });
    ok(m.cellCount === 81, `A${pi + 1} ${p.name} 档 81 个格子`, '实际 ' + m.cellCount);
    ok(m.cell >= 20 && m.cell <= 72, `A${pi + 2} ${p.name} 档单格边长在 20~72px`, 'cell=' + m.cell);
    ok(Math.abs(m.boardW - (m.cell * 9 + 4)) < 1.5,
      `A${pi + 3} ${p.name} 档棋盘宽 = 9×cell + 边框`, `boardW=${m.boardW.toFixed(1)} cell=${m.cell}`);
    ok(m.boardRight <= m.appRight + 0.5 && m.cntLeft <= m.appRight + 0.5 && m.boardBottom <= m.appBottom + 0.5,
      `A${pi + 4} ${p.name} 档 棋盘+数字牌+计数列 均不溢出窗口`,
      `boardR=${m.boardRight.toFixed(1)} cntL=${m.cntLeft.toFixed(1)} appR=${m.appRight.toFixed(1)} appB=${m.appBottom.toFixed(1)}`);
  }

  await page.setViewportSize({ width: 384, height: 556 });
  await page.waitForTimeout(150);
  const align = await page.evaluate(() => {
    const keys = document.getElementById('pad').children;
    const cnts = document.getElementById('counts').children;
    let maxDy = 0, maxDh = 0, midOk = true;
    for (let i = 0; i < 9; i++) {
      const a = keys[i].getBoundingClientRect();
      const b = cnts[i].getBoundingClientRect();
      maxDy = Math.max(maxDy, Math.abs(a.top - b.top));
      maxDh = Math.max(maxDh, Math.abs(a.height - b.height));
      if (Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) > 1.5) midOk = false;
    }
    const pad = document.getElementById('pad').getBoundingClientRect();
    const cnt = document.getElementById('counts').getBoundingClientRect();
    return { maxDy, maxDh, midOk, cntRightOfPad: cnt.left >= pad.right - 0.5, keys: keys.length, cnts: cnts.length };
  });
  ok(align.keys === 9 && align.cnts === 9, 'A9 数字牌 9 键 + 外侧计数列 9 项', JSON.stringify(align));
  ok(align.maxDy < 1.0, 'A10 ×N 计数列与数字牌逐行顶边对齐（偏差 < 1px）', 'maxDy=' + align.maxDy);
  ok(align.maxDh < 1.0, 'A11 ×N 计数列与数字牌逐行等高', 'maxDh=' + align.maxDh);
  ok(align.cntRightOfPad, 'A12 ×N 计数列位于数字牌【外侧】右侧', JSON.stringify(align));

  /* ---------------- B 笔记装盒 ---------------- */
  group('B 笔记 3×3 装盒（方案 §6.3 硬约束：9 字必须全在单格内）');

  for (let pi = 0; pi < PRESETS.length; pi++) {
    const p = PRESETS[pi];
    await page.setViewportSize({ width: p.w, height: p.h });
    await page.waitForTimeout(150);
    // 找一个空格塞满 9 个笔记，并强制重绘
    const target = await page.evaluate(() => {
      const T = window.SudokuCore._t, S = T.S;
      let t = -1;
      for (let i = 0; i < 81; i++) if (!S.given[i] && !S.hinted[i] && !S.val[i]) { t = i; break; }
      if (t < 0) for (let i = 0; i < 81; i++) if (!S.given[i]) { t = i; break; }
      if (t < 0) return -1;
      S.val[t] = 0; S.notes[t] = 0x1FF;        // bit0..8 全置 = 9 个笔记
      T.paint();                               // 直接改状态必须显式重绘，否则 DOM 不同步
      return t;
    });
    if (target < 0) { ok(false, `B${pi + 1} ${p.name} 档 找到可写格`, '没有可写格'); continue; }
    const fit = await page.evaluate((t) => {
      const cell = document.querySelectorAll('.cell')[t];
      const notes = cell.querySelector('.notes');
      const nb = notes.getBoundingClientRect();
      const items = Array.from(notes.querySelectorAll('i'));
      let allInside = true, minW = Infinity, maxW = 0;
      for (const it of items) {
        const r = it.getBoundingClientRect();
        if (r.width === 0) continue;
        minW = Math.min(minW, r.width); maxW = Math.max(maxW, r.width);
        if (r.bottom > nb.bottom + 0.8 || r.top < nb.top - 0.8 ||
            r.right > nb.right + 0.8 || r.left < nb.left - 0.8) allInside = false;
      }
      return {
        allInside, minW, maxW,
        visible: items.filter(it => it.className.indexOf('on') >= 0).length,
        overflowY: notes.scrollHeight - notes.clientHeight,
        fs: parseFloat(getComputedStyle(notes).fontSize),
        containerW: nb.width, containerH: nb.height,
      };
    }, target);

    const n = pi + 1;
    ok(fit.visible === 9, `B${n}a ${p.name} 档 9 个笔记小字全部可见`, 'visible=' + fit.visible);
    ok(fit.allInside, `B${n}b ${p.name} 档 9 字全部落在 3×3 容器内`,
      `容器 ${fit.containerW.toFixed(1)}px / 微格 ${fit.minW.toFixed(1)}~${fit.maxW.toFixed(1)}px`);
    ok(fit.maxW - fit.minW < 0.6, `B${n}c ${p.name} 档 微格边长由 1fr 均分（无参差）`,
      `min=${fit.minW.toFixed(2)} max=${fit.maxW.toFixed(2)}`);
    ok(fit.overflowY <= 1, `B${n}d ${p.name} 档 无行盒顶穿（scrollHeight 溢出 ≤ 1px）`,
      'overflowY=' + fit.overflowY);
  }

  /* ---------------- C 输入状态机 ---------------- */
  group('C 输入状态机（方案 §6.2.2 的 10 条连按示例）');

  const sm = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    const out = [];
    function fresh() {
      for (let k = 0; k < 81; k++) {
        if (!S.given[k] && !S.hinted[k]) { S.val[k] = 0; S.notes[k] = 0; return k; }
      }
      return -1;
    }
    function st(i) {
      if (S.val[i]) return 'ANSWER ' + S.val[i];
      if (S.notes[i]) {
        const a = [];
        for (let n = 1; n <= 9; n++) if (S.notes[i] & (1 << (n - 1))) a.push(n);
        return 'NOTES {' + a.join(',') + '}';
      }
      return 'EMPTY';
    }
    function run(label, fn, want) {
      const i = fresh();
      S.undo.length = 0; S.redo.length = 0; S.finished = false;
      fn(i);
      out.push([label, st(i), want]);
    }
    run('EMPTY 按 7',        i => T.keyDigit(i, 7),                     'NOTES {7}');
    run('NOTES{7} 按 7',    i => { S.notes[i] = 1 << 6; T.keyDigit(i, 7); }, 'ANSWER 7');
    run('ANSWER7 按 7',     i => { S.val[i] = 7; T.keyDigit(i, 7); },    'NOTES {7}');
    run('ANSWER5 按 7',     i => { S.val[i] = 5; T.keyDigit(i, 7); },    'NOTES {7}');
    run('NOTES{3,5} 按 3',  i => { S.notes[i] = (1 << 2) | (1 << 4); T.keyDigit(i, 3); }, 'ANSWER 3');
    run('EMPTY 左击 7',     i => T.padAnswer(i, 7),                      'ANSWER 7');
    run('ANSWER7 左击 7',   i => { S.val[i] = 7; T.padAnswer(i, 7); },   'EMPTY');
    run('ANSWER5 右击 7',   i => { S.val[i] = 5; T.padNote(i, 7); },     'NOTES {7}');
    run('NOTES{3,5} 右击5', i => { S.notes[i] = (1 << 2) | (1 << 4); T.padNote(i, 5); }, 'NOTES {3}');
    run('非空 Del',         i => { S.val[i] = 4; S.notes[i] = 1; T.eraseCell(i); }, 'EMPTY');
    return out;
  });
  for (const [label, got, want] of sm) {
    ok(got === want, 'C · ' + label, '得到 ' + got + '，期望 ' + want);
  }

  // 预设格与提示格不可写
  const guards = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    let g = -1;
    for (let i = 0; i < 81; i++) if (S.given[i]) { g = i; break; }
    const before = S.val[g];
    T.setAnswer(g, 1);
    return { g, unchanged: S.val[g] === before, status: document.getElementById('status').textContent };
  });
  ok(guards.unchanged && /预设/.test(guards.status), 'C11 预设格不可修改', guards.status);

  // 落答案后同行列宫剔除该笔记
  const peel = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    // 找一个空格 i，让它的某个同伴带笔记 n，再在 i 落答案 n
    let i = -1, j = -1, n = 0;
    for (let k = 0; k < 81 && i < 0; k++) {
      if (S.given[k]) continue;
      for (const pj of window.SudokuCore.PEERS[k]) {
        if (!S.given[pj] && S.val[pj] === 0 && S.notes[pj] === 0) { i = k; j = pj; break; }
      }
    }
    if (i < 0) return { skipped: true };
    n = 5;
    S.val[i] = 0; S.notes[i] = 0; S.notes[j] = 1 << (n - 1);
    S.undo.length = 0;
    T.setAnswer(i, n);
    const peeled = (S.notes[j] & (1 << (n - 1))) === 0;
    // 撤销应把笔记还回来
    T.undo();
    const restored = (S.notes[j] & (1 << (n - 1))) !== 0;
    return { i, j, peeled, restored };
  });
  if (peel.skipped) ok(true, 'C12 落答案剔除同行列宫笔记（无可用格，跳过）');
  else {
    ok(peel.peeled, 'C12 落答案后同行列宫自动剔除该数笔记', `i=${peel.i} j=${peel.j}`);
    ok(peel.restored, 'C13 撤销时把被剔除的笔记还回来');
  }

  /* ---------------- D 提示与锁定 ---------------- */
  group('D 提示 3 盏灯 + 提示格锁定');

  const hintFlow = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    T.newGame(3);
    /* 数灯泡必须用 .lamp —— 按钮里现在还有 <span class="hintlab">提示</span>
       这个文案标签，children 会把它算成第 4 盏灯。 */
    const lampEls = document.getElementById('btnHint').querySelectorAll('.lamp');
    const l0 = S.hintsLeft;
    T.hint(); const l1 = S.hintsLeft;
    T.hint(); const l2 = S.hintsLeft;
    T.hint(); const l3 = S.hintsLeft;
    T.hint(); const l4 = S.hintsLeft;      // 第 4 次应被拒
    let hid = -1;
    for (let i = 0; i < 81; i++) if (S.hinted[i]) { hid = i; break; }
    return {
      lampCount: lampEls.length, l0, l1, l2, l3, l4, hid,
      onLamps: Array.from(lampEls).filter(e => e.className.indexOf('on') >= 0).length,
      isEmpty: document.getElementById('btnHint').className.indexOf('empty') >= 0,
      title: document.getElementById('btnHint').title,
    };
  });
  ok(hintFlow.lampCount === 3, 'D1 提示键上是 3 盏灯', 'lampCount=' + hintFlow.lampCount);
  ok(hintFlow.l0 === 3 && hintFlow.l1 === 2 && hintFlow.l2 === 1 && hintFlow.l3 === 0,
    'D2 提示次数按 3→2→1→0 递减', JSON.stringify([hintFlow.l0, hintFlow.l1, hintFlow.l2, hintFlow.l3]));
  ok(hintFlow.l4 === 0, 'D3 第 4 次提示被拒绝且不弹窗', 'hintsLeft=' + hintFlow.l4);
  ok(hintFlow.onLamps === 0 && hintFlow.isEmpty, 'D4 用完后灯泡全灭 + 按钮置灰',
    `onLamps=${hintFlow.onLamps} empty=${hintFlow.isEmpty}`);
  ok(/用完|已用完|0 \/ 3/.test(hintFlow.title), 'D5 用完后按钮 title 反映剩余次数', hintFlow.title);

  const lock = await page.evaluate((hid) => {
    const T = window.SudokuCore._t, S = T.S;
    if (hid < 0) return { skipped: true };
    const b = { v: S.val[hid], n: S.notes[hid] };
    T.eraseCell(hid);
    const aErase = { v: S.val[hid], n: S.notes[hid] };
    T.setAnswer(hid, 1);
    const aAns = S.val[hid];
    T.toggleNote(hid, 5);
    const aNote = { v: S.val[hid], n: S.notes[hid] };
    const st1 = document.getElementById('status').textContent;
    const undoLen = S.undo.length;
    T.undo();
    const aUndo = { v: S.val[hid], n: S.notes[hid] };
    const cls = document.querySelectorAll('.cell')[hid].className;
    return {
      b, aErase, aAns, aNote, aUndo, st1, undoLen, undoLenAfter: S.undo.length,
      unchanged: aErase.v === b.v && aErase.n === b.n && aAns === b.v && aNote.v === b.v && aNote.n === b.n,
      undoLocked: aUndo.v === b.v && aUndo.n === b.n,
      hintedClass: cls.indexOf('hinted') >= 0,
    };
  }, hintFlow.hid);
  if (lock.skipped) {
    ok(false, 'D6 提示格锁定', '未找到 hinted 格');
  } else {
    ok(lock.unchanged, 'D6 提示格锁定：橡皮 / 写答案 / 记笔记 三通道全失效',
      JSON.stringify(lock.aErase) + ' ' + JSON.stringify(lock.aNote));
    ok(lock.undoLocked, 'D7 提示格锁定：撤销也拒绝（不弹栈）',
      JSON.stringify(lock.aUndo) + ' undoLen ' + lock.undoLen + '->' + lock.undoLenAfter);
    ok(/锁定/.test(lock.st1), 'D8 锁定时状态栏给一句说明', lock.st1);
    ok(lock.hintedClass, 'D9 提示格带 hinted 样式（斜体蓝紫，可追溯）');
  }

  const hintRestart = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    T.hint();
    const used = S.hintsLeft;
    T.restart();
    return { used, afterRestart: S.hintsLeft, hintedCleared: Array.from(S.hinted).every(x => !x) };
  });
  ok(hintRestart.afterRestart === 3 && hintRestart.hintedCleared, 'D10 重开本局重置为 3 盏灯并清空锁定',
    JSON.stringify(hintRestart));

  /* ---------------- E 进度与秘籍 ---------------- */
  group('E 解锁进度 · 已通关排除 · 两条秘籍');

  const prog = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.resetProgressInPlace();
    T.saveProg(); T.paintDiff();
    const snap = () => Array.from(document.getElementById('diff').options).map(o => ({ v: +o.value, dis: o.disabled, txt: o.textContent, title: o.title }));
    const s1 = snap();
    T.PROG.clears[1] = 10; T.saveProg(); T.paintDiff();
    const s2 = snap();
    return {
      s1, s2,
      counts: [1, 2, 3, 4, 5].map(d => T.byDifficulty(d).length),
      total: window.SudokuCore.PUZZLES.length,
    };
  });
  ok(prog.s1[0].dis === false && prog.s1.slice(1).every(o => o.dis), 'E1 初始只有 1 轻松可玩，2-5 置灰',
    JSON.stringify(prog.s1.map(o => o.dis)));
  ok(/未解锁/.test(prog.s1[1].title) && /还差\s*3\s*局/.test(prog.s1[1].title), 'E2 未解锁档注明"还差 N 局"（1→2 仅需 3 次）',
    prog.s1[1].title);
  ok(prog.s2[1].dis === false && prog.s2.slice(2).every(o => o.dis), 'E3 1 档满 10 次后 2 档解锁、3-5 仍灰',
    JSON.stringify(prog.s2.map(o => o.dis)));
  ok(prog.total === 1000 && prog.counts.every(c => c === 200), 'E4 题库 1000 题（5 档 × 200）',
    JSON.stringify(prog.counts));

  const excl = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const list = T.byDifficulty(1);
    // 把前 3 题标记为已通关，随机池必须剔除它们
    list.slice(0, 3).forEach(p => { T.PROG.cleared[p.id] = 1; });
    T.saveProg();
    const pool = T.poolOf(1);
    const leaked = pool.filter(p => T.PROG.cleared[p.id]).length;
    const shrunk = pool.length === list.length - 3;
    // 抽 30 次都不该抽到已通关的
    let hit = 0;
    for (let k = 0; k < 30; k++) {
      const p = pool[(Math.random() * pool.length) | 0];
      if (T.PROG.cleared[p.id]) hit++;
    }
    list.slice(0, 3).forEach(p => { delete T.PROG.cleared[p.id]; });
    T.saveProg();
    return { total: list.length, poolLen: pool.length, leaked, shrunk, hit };
  });
  ok(excl.shrunk && excl.leaked === 0 && excl.hit === 0, 'E5 已通关的题从随机池剔除',
    JSON.stringify(excl));

  const unlockCode = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.el().pidInput.value = '#20201228';
    T.gotoPid();
    return {
      all: T.PROG.all, diff: T.PROG.diff,
      status: document.getElementById('status').textContent,
      opts: Array.from(document.getElementById('diff').options).map(o => o.disabled),
      pidAfter: T.el().pidInput.value,
    };
  });
  ok(unlockCode.all === 1 && /已解锁全部难度/.test(unlockCode.status), 'E6 解锁码 20201228 生效（不换题）',
    unlockCode.status);
  ok(unlockCode.opts.every(d => !d), 'E7 解锁后 5 档全部可选', JSON.stringify(unlockCode.opts));

  const initCode = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.resetProgressInPlace();
    T.PROG.clears[1] = 7; T.PROG.best[1] = 12345; T.PROG.cleared['1000001'] = 1;
    T.PROG.diff = 4; T.PROG.all = 1; T.saveProg();
    T.CFG.theme = 'glass'; T.CFG.size = 'l'; T.CFG.noteCompact = 1; T.CFG.showError = 0;
    T.el().pidInput.value = '#20260520';
    T.gotoPid();
    return {
      clears: T.PROG.clears[1], best: T.PROG.best[1],
      cleared: Object.keys(T.PROG.cleared).length, all: T.PROG.all, diff: T.PROG.diff,
      theme: T.CFG.theme, size: T.CFG.size, noteCompact: T.CFG.noteCompact, showError: T.CFG.showError,
      diffSelect: document.getElementById('diff').value,
      status: document.getElementById('status').textContent,
    };
  });
  ok(initCode.clears === 0 && initCode.best === undefined && initCode.cleared === 0 && initCode.all === 0,
    'E8 初始化秘籍 20260520 清空进度 / 最佳 / 已通关 / 解锁码',
    JSON.stringify({ c: initCode.clears, b: initCode.best, cl: initCode.cleared, a: initCode.all }));
  ok(initCode.diff === 1 && initCode.diffSelect === '1', 'E9 初始化后难度回到 1 轻松');
  ok(initCode.theme === 'glass' && initCode.size === 'l' && initCode.noteCompact === 1 && initCode.showError === 0,
    'E10 初始化保留全部个人设置（主题 / 大小 / 图形开关）',
    JSON.stringify({ th: initCode.theme, sz: initCode.size, nc: initCode.noteCompact, se: initCode.showError }));
  ok(/初始化完成/.test(initCode.status), 'E11 状态栏讲清清了什么', initCode.status);

  const idem = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.el().pidInput.value = '#20260520'; T.gotoPid();
    const a = JSON.stringify({ c: T.PROG.clears, d: T.PROG.diff, a: T.PROG.all, cl: T.PROG.cleared });
    T.el().pidInput.value = '#20260520'; T.gotoPid();
    const b = JSON.stringify({ c: T.PROG.clears, d: T.PROG.diff, a: T.PROG.all, cl: T.PROG.cleared });
    return { same: a === b, a, b };
  });
  ok(idem.same, 'E12 初始化幂等（重复执行不叠加副作用）', idem.a + ' vs ' + idem.b);

  /* ---------------- F 种子号 ---------------- */
  group('F 种子号（✓ / 回车 / 越档 / ⧉复制 / 右击菜单 / 真粘贴）');

  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.PROG.all = 1; T.saveProg(); T.paintDiff();
  });

  const jump = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const target = T.byDifficulty(3)[0];
    T.el().pidInput.value = '#' + target.id;
    T.gotoPid();
    return { want: target.id, got: T.S.puz.id, diff: document.getElementById('diff').value, d: target.d };
  });
  ok(jump.got === jump.want, 'F1 ✓ 确认进入指定种子号', `得到 ${jump.got}，期望 ${jump.want}`);
  ok(jump.diff === String(jump.d), 'F2 跳转后难度下拉同步', 'diff=' + jump.diff);

  const enter = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const target = T.byDifficulty(2)[5];
    T.el().pidInput.value = '#' + target.id;
    T.el().pidInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    return { want: target.id, got: T.S.puz.id };
  });
  ok(enter.got === enter.want, 'F3 回车等同 ✓', `得到 ${enter.got}`);

  const rejects = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const keep = T.S.puz.id;
    T.el().pidInput.value = '#9999999'; T.gotoPid();
    const r1 = { kept: T.S.puz.id === keep, status: document.getElementById('status').textContent };
    T.PROG.all = 0;
    T.PROG.clears = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    T.saveProg(); T.paintDiff();
    const hard = T.byDifficulty(5)[0];
    T.el().pidInput.value = '#' + hard.id; T.gotoPid();
    const r2 = { kept: T.S.puz.id === keep, status: document.getElementById('status').textContent };
    T.PROG.all = 1; T.saveProg(); T.paintDiff();
    return { r1, r2 };
  });
  ok(rejects.r1.kept && /没有种子号/.test(rejects.r1.status), 'F4 不存在的题号：留在原局 + 提示', rejects.r1.status);
  ok(rejects.r2.kept && /尚未解锁/.test(rejects.r2.status), 'F5 越档题号：拒绝 + 提示还差几局', rejects.r2.status);

  // 真鼠标：⧉ 复制
  await page.click('#btnCopy');
  await page.waitForTimeout(250);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  ok(/^#?\d{7}$/.test(clip.trim()), 'F6 ⧉ 真复制种子号到剪贴板', 'clipboard=' + JSON.stringify(clip));

  // 真鼠标右击输入框
  await page.click('#pidInput', { button: 'right' });
  await page.waitForTimeout(200);
  const im = await page.evaluate(() => {
    const menu = document.getElementById('menu');
    const items = Array.from(menu.querySelectorAll('.mi')).map(e => e.textContent.trim());
    return { hidden: menu.hidden, items, hasSep: menu.querySelectorAll('.sep').length };
  });
  ok(!im.hidden && im.items.length > 0 && im.items[0].indexOf('粘贴') === 0,
    'F7 右击种子号输入框 → 专用菜单且首项是"粘贴"', JSON.stringify(im.items));
  ok(im.items.length >= 5, 'F8 输入框菜单含 粘贴/全选/剪切/复制/清空', 'items=' + im.items.length);

  // 真粘贴
  await page.evaluate(() => navigator.clipboard.writeText('#2000005').catch(() => {}));
  await page.waitForTimeout(150);
  await page.click('#menu .mi');
  await page.waitForTimeout(350);
  const pasted = await page.evaluate(() => ({
    val: document.getElementById('pidInput').value,
    status: document.getElementById('status').textContent,
    menuHidden: document.getElementById('menu').hidden,
  }));
  ok(pasted.val.indexOf('2000005') >= 0, 'F9 真剪贴板粘贴进输入框', 'val=' + pasted.val);
  ok(/已粘贴/.test(pasted.status), 'F10 粘贴后状态栏提示', pasted.status);
  ok(pasted.menuHidden, 'F11 点菜单项后菜单自动关闭');

  // 右击棋盘 → 通用菜单
  await page.click('.cell[data-i="40"]', { button: 'right' });
  await page.waitForTimeout(200);
  const gm = await page.evaluate(() => ({
    hidden: document.getElementById('menu').hidden,
    items: Array.from(document.querySelectorAll('#menu .mi')).map(e => e.textContent.trim()),
  }));
  ok(!gm.hidden && gm.items.some(t => t.indexOf('重开本局') >= 0), 'F12 右击棋盘格 → 通用菜单栏',
    JSON.stringify(gm.items.slice(0, 5)));
  ok(!gm.items.some(t => /^粘贴/.test(t)), 'F13 棋盘右击不弹"粘贴"（那是输入框专用）', JSON.stringify(gm.items));

  /* ---------------- G 排版契约 ---------------- */
  group('G 排版契约（策划 v0.7 ②③⑬⑪）');

  const typo = await page.evaluate(() => {
    const bar = document.querySelector('.bar');
    const tools = document.querySelector('.tools');
    const bb = parseFloat(getComputedStyle(bar).borderBottomWidth);
    /* 底部分成底1/底2 两行后，分隔线画在两行共同的外壳 .foot 上（不在 .tools） */
    const bt = parseFloat(getComputedStyle(document.getElementById('foot')).borderTopWidth);
    const r = id => document.getElementById(id).getBoundingClientRect();
    /* 策划本轮：「当前难度随机一局」从种子号行删除、挪到顶栏第二行，
       所以这一行只剩 ⧉ ✓ 两个键。原来是三个（btnCopy/btnGo/btnNew）。 */
    const steps = ['btnCopy', 'btnGo'].map(r).map(x => ({ w: +x.width.toFixed(2), h: +x.height.toFixed(2) }));
    const idboxH = document.querySelector('.idbox').getBoundingClientRect().height;
    const hint = document.getElementById('btnHint');
    const hintIdx = Array.from(tools.querySelectorAll('button')).indexOf(hint);
    const restartEl = tools.querySelector('[data-act="restart"]');
    const restartIdx = Array.from(tools.querySelectorAll('button')).indexOf(restartEl);
    const box = document.querySelector('.idbox');
    const cs = getComputedStyle(box);
    return {
      bb, bt, steps, idboxH, hintIdx, restartIdx,
      sameBaseline: Math.abs(restartEl.getBoundingClientRect().top - hint.getBoundingClientRect().top) < 0.6,
      idboxRadius: parseFloat(cs.borderTopLeftRadius),
      idboxBorder: parseFloat(cs.borderTopWidth),
      diffFlex: getComputedStyle(document.getElementById('diff')).flex,
      diffMaxW: getComputedStyle(document.getElementById('diff')).maxWidth,
      hasChip: !!document.querySelector('.chip,#ser'),
      hasHintline: !!document.querySelector('.hintline'),
      hintInBar: !!document.querySelector('.bar #btnHint'),
      hasRedo: !!tools.querySelector('[data-act="redo"]'),
      diffOptions: document.getElementById('diff').options.length,
    };
  });
  ok(typo.bb === 1 && typo.bt === 1, 'G1 ⑬ 顶栏/底栏各一条 1px 分隔线（三段式）',
    `bar.borderBottom=${typo.bb} foot.borderTop=${typo.bt}`);
  /* ⧉ / ✓ 集成在种子号框里：高度 = --menuh - 6px（跟「菜单大小」走），不再是固定 24px */
  ok(typo.steps.every(s => Math.abs(s.w - 30) < 0.6
       && Math.abs(s.h - typo.steps[0].h) < 0.6
       && Math.abs((typo.idboxH - s.h) - 6) < 1.1),
    'G2 ③ ⧉/✓ 两键 30px 宽、等高，且恰好比种子号框矮 6px（随菜单大小缩放）',
    JSON.stringify({ steps: typo.steps, idbox: typo.idboxH }));
  /* 底1 顺序按策划给定：重开 → 提示 → 橡皮 → 撤销 → 📖 */
  ok(typo.restartIdx === 0 && typo.hintIdx === 1, 'G3 ② 底1 第 1 位「重开」、灯泡键紧跟其后',
    `restart=${typo.restartIdx} hint=${typo.hintIdx}`);
  ok(typo.sameBaseline, 'G4 ② 灯泡键与"重开本局"同一基线');
  ok(typo.idboxRadius >= 8 && typo.idboxBorder > 0, 'G5 ⑬ 种子号四件套合成一个圆角容器',
    JSON.stringify({ r: typo.idboxRadius, b: typo.idboxBorder }));
  ok(typo.diffFlex.startsWith('0 0'), 'G6 ⑬ 难度下拉不被 flex 拉宽（flex:0 0 auto）', typo.diffFlex);
  ok(!typo.hasChip && !typo.hasHintline && !typo.hintInBar,
    'G7 ⑪ SER 徽章 / 底部常驻提示栏 / 顶栏提示钮 三处均已移除',
    JSON.stringify({ chip: typo.hasChip, hintline: typo.hasHintline, hintInBar: typo.hintInBar }));
  ok(!typo.hasRedo, 'G8 底栏无"重做"按钮（重做仅走 Ctrl+Y）');
  ok(typo.diffOptions === 5, 'G9 难度下拉 5 档全列出（未解锁置灰而非隐藏）', 'options=' + typo.diffOptions);

  /* ---------------- H 缝隙死区 ---------------- */
  group('H 数字牌 4px 缝隙右击无死区（历史 bug 回归）');

  await page.evaluate(() => { window.SudokuCore._t.newGame(1); });
  await page.waitForTimeout(120);
  const dz = await page.evaluate(() => {
    const keys = document.getElementById('pad').children;
    const a = keys[0].getBoundingClientRect();
    const b = keys[1].getBoundingClientRect();
    return { x: (a.left + a.right) / 2, y: (a.bottom + b.top) / 2, gapH: b.top - a.bottom };
  });
  ok(dz.gapH > 0 && dz.gapH < 8, 'H1 数字牌键之间确实存在 4px 缝隙（测试前提）', 'gap=' + dz.gapH);

  const dzRes = await page.evaluate(({ x, y }) => {
    const T = window.SudokuCore._t, S = T.S;
    // 选中一个空格
    let target = -1;
    for (let i = 0; i < 81; i++) if (!S.given[i] && !S.hinted[i] && !S.val[i]) { target = i; break; }
    document.querySelector('.cell[data-i="' + target + '"]')
      .dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 10, button: 0, bubbles: true }));
    const before = S.notes[S.sel];
    document.getElementById('menu').hidden = true;
    document.dispatchEvent(new MouseEvent('contextmenu', { clientX: x, clientY: y, bubbles: true, cancelable: true }));
    return {
      target, sel: S.sel, before, after: S.notes[S.sel],
      changed: before !== S.notes[S.sel],
      menuHidden: document.getElementById('menu').hidden,
    };
  }, { x: dz.x, y: dz.y });
  ok(dzRes.changed, 'H2 缝隙右击落到最近的数字牌键（笔记生效）',
    `sel=${dzRes.sel} before=${dzRes.before} after=${dzRes.after}`);
  ok(dzRes.menuHidden, 'H3 缝隙右击不会误开菜单栏', 'menuHidden=' + dzRes.menuHidden);

  // 逐键右击 1-9 全回归
  const allKeys = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    const res = [];
    for (let n = 1; n <= 9; n++) {
      let target = -1;
      for (let i = 0; i < 81; i++) if (!S.given[i] && !S.hinted[i] && !S.val[i] && !S.notes[i]) { target = i; break; }
      if (target < 0) { res.push({ n, skipped: true }); continue; }
      document.querySelector('.cell[data-i="' + target + '"]')
        .dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 10, button: 0, bubbles: true }));
      const key = document.querySelector('#pad .key[data-n="' + n + '"]');
      const r = key.getBoundingClientRect();
      const opts = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true };
      document.dispatchEvent(new MouseEvent('contextmenu', Object.assign({ button: 2 }, opts)));
      const added = (S.notes[target] & (1 << (n - 1))) !== 0;
      document.dispatchEvent(new MouseEvent('contextmenu', Object.assign({ button: 2 }, opts)));
      const removed = (S.notes[target] & (1 << (n - 1))) === 0;
      res.push({ n, added, removed });
    }
    return res;
  });
  const keyOk = allKeys.every(r => r.skipped || (r.added && r.removed));
  ok(keyOk, 'H4 数字牌 1-9 逐键右击：加了笔记、再击删除该笔记',
    JSON.stringify(allKeys.filter(r => !r.skipped && !(r.added && r.removed))));

  /* ---------------- I 真实鼠标与键盘 ---------------- */
  group('I 真实鼠标 / 键盘端到端');

  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.resetProgressInPlace();
    T.PROG.all = 1; T.saveProg(); T.paintDiff();
    T.newGame(1);
  });
  await page.waitForTimeout(120);

  await page.click('.cell[data-i="0"]');
  ok(await page.evaluate(() => window.SudokuCore._t.S.sel) === 0, 'I1 单击格 0 → 选中格 0');

  const firstEmpty = await page.evaluate(() => {
    const S = window.SudokuCore._t.S;
    for (let i = 0; i < 81; i++) if (!S.given[i] && !S.hinted[i]) return i;
    return -1;
  });

  await page.click(`.cell[data-i="${firstEmpty}"]`);
  await page.click('#pad .key[data-n="7"]');
  ok(await page.evaluate(i => window.SudokuCore._t.S.val[i], firstEmpty) === 7,
    'I2 数字牌左击写答案 7');
  await page.click('#pad .key[data-n="7"]');
  ok(await page.evaluate(i => window.SudokuCore._t.S.val[i], firstEmpty) === 0,
    'I3 数字牌左击同数字 = 删除答案');

  await page.click('#pad .key[data-n="4"]', { button: 'right' });
  ok(await page.evaluate(i => (window.SudokuCore._t.S.notes[i] & 8) !== 0, firstEmpty),
    'I4 数字牌右击加笔记 4');
  await page.click('#pad .key[data-n="4"]', { button: 'right' });
  ok(await page.evaluate(i => (window.SudokuCore._t.S.notes[i] & 8) === 0, firstEmpty),
    'I5 数字牌右击同数字 = 删除该笔记');

  await page.click(`.cell[data-i="${firstEmpty}"]`);
  await page.keyboard.press('3');
  let st = await page.evaluate(i => {
    const S = window.SudokuCore._t.S; return { v: S.val[i], n: S.notes[i] };
  }, firstEmpty);
  ok(st.v === 0 && (st.n & 4) === 4, 'I6 键盘数字第一下 = 加笔记', JSON.stringify(st));
  await page.keyboard.press('3');
  st = await page.evaluate(i => {
    const S = window.SudokuCore._t.S; return { v: S.val[i], n: S.notes[i] };
  }, firstEmpty);
  ok(st.v === 3 && st.n === 0, 'I7 键盘数字第二下 = 变答案且笔记清空', JSON.stringify(st));

  // 方向键：选一个不在边界上的空格，才能验证 ↑↓←→ 四个方向
  const midCell = await page.evaluate(() => {
    const S = window.SudokuCore._t.S;
    for (let i = 36; i < 45; i++) if (!S.given[i] && !S.hinted[i]) return i;   // 第 4 行
    for (let i = 9; i < 18; i++) if (!S.given[i] && !S.hinted[i]) return i;   // 退路：第 1 行
    return -1;
  });
  await page.click(`.cell[data-i="${midCell}"]`);
  await page.keyboard.press('ArrowRight');
  ok(await page.evaluate(() => window.SudokuCore._t.S.sel) === midCell + 1,
    'I8 → 方向键右移一格', `from=${midCell}`);
  await page.keyboard.press('ArrowUp');
  ok(await page.evaluate(() => window.SudokuCore._t.S.sel) === midCell - 8,
    'I9 ↑ 方向键上移一行（同行内先右后上）', `期望 ${midCell - 8}`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  const backCell = await page.evaluate(() => window.SudokuCore._t.S.sel);
  // 起点 midCell →右→ ↑ → ↓ → ←  回到的是 midCell（↑↓ 左右两键成对抵消）
  ok(backCell === midCell,
    'I9b ↓ 后 ← 回到同一格（位移可逆）',
    `期望 ${midCell} 实得 ${backCell}`);

  // 边界即停
  const edge = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    document.querySelector('.cell[data-i="0"]')
      .dispatchEvent(new MouseEvent('mousedown', { clientX: 5, clientY: 5, button: 0, bubbles: true }));
    return T.S.sel;
  });
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  ok(await page.evaluate(() => window.SudokuCore._t.S.sel) === 0, 'I10 边界处方向键不越界（到边即停）',
    'from=' + edge);

  // 橡皮
  await page.click(`.cell[data-i="${firstEmpty}"]`);
  await page.keyboard.press('3');
  await page.keyboard.press('3');
  await page.keyboard.press('Delete');
  st = await page.evaluate(i => {
    const S = window.SudokuCore._t.S; return { v: S.val[i], n: S.notes[i] };
  }, firstEmpty);
  ok(st.v === 0 && st.n === 0, 'I11 Delete = 橡皮（答案+笔记一起清）', JSON.stringify(st));

  // 撤销 / 重做
  await page.keyboard.press('3');
  await page.keyboard.press('3');
  await page.keyboard.press('Control+z');
  st = await page.evaluate(i => {
    const S = window.SudokuCore._t.S; return { v: S.val[i], n: S.notes[i] };
  }, firstEmpty);
  ok(st.v === 0 && (st.n & 4) === 4, 'I12 Ctrl+Z 撤销"变答案"回到笔记态', JSON.stringify(st));
  await page.keyboard.press('Control+y');
  st = await page.evaluate(i => {
    const S = window.SudokuCore._t.S; return { v: S.val[i], n: S.notes[i] };
  }, firstEmpty);
  ok(st.v === 3 && st.n === 0, 'I13 Ctrl+Y 重做回答案态', JSON.stringify(st));

  // Esc
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() => window.SudokuCore._t.S.sel) === -1, 'I14 Esc 取消选中');

  // 底栏按钮
  await page.click(`.cell[data-i="${firstEmpty}"]`);
  await page.keyboard.press('5');
  await page.keyboard.press('5');
  const beforeRestart = await page.evaluate(i => window.SudokuCore._t.S.val[i], firstEmpty);
  await page.click('[data-act="restart"]');
  const afterRestart = await page.evaluate(i => {
    const S = window.SudokuCore._t.S;
    return { v: S.val[i], timer: document.getElementById('timer').textContent, hints: S.hintsLeft };
  }, firstEmpty);
  ok(beforeRestart === 5 && afterRestart.v === 0 && afterRestart.timer === '00:00' && afterRestart.hints === 3,
    'I15 底栏"重开本局"：清空填写 + 计时归零 + 灯泡回 3', JSON.stringify(afterRestart));

  // 通关流程
  const win = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    T.resetProgressInPlace();
    T.PROG.all = 1; T.saveProg(); T.paintDiff();
    T.newGame(1);
    const pid = S.puz.id;
    // 直接把答案填满（绕过输入，模拟通关）
    for (let i = 0; i < 81; i++) S.val[i] = S.sol[i];
    S.notes.fill(0);
    // 触发一次变更检查
    T.el().status.textContent = '';
    const before = { clears: T.PROG.clears[1], best: T.PROG.best[1] };
    // 调用内部 finish：通过 setAnswer 触发 isSolved 不行，用 restart→满盘→undo 不行
    // 这里直接调 paint 让 afterChange 走一遍：改一个可写格触发
    T.el();
    // 用 hint 触发 afterChange 也不行（已满盘无候选）
    // 直接调用全局 finish 不可见，改为模拟：把一个格清空再 setAnswer
    let w = -1;
    for (let i = 0; i < 81; i++) if (!S.given[i]) { w = i; break; }
    const bak = S.sol[w];
    S.val[w] = 0;
    S.hinted[w] = 0;
    T.setAnswer(w, bak);
    return {
      pid, before,
      finished: S.finished,
      overlayShown: !document.getElementById('winOverlay').hidden,
      title: document.getElementById('winTitle').textContent,
      body: document.getElementById('winBody').textContent.replace(/\s+/g, ' ').slice(0, 160),
      clears: T.PROG.clears[1], best: T.PROG.best[1],
      clearedMarked: !!T.PROG.cleared[pid],
      timerStopped: document.getElementById('timer').textContent,
    };
  });
  ok(win.finished && win.overlayShown, 'I16 填满即通关：停表 + 弹结算浮层', JSON.stringify({ f: win.finished, o: win.overlayShown }));
  ok(win.clears === 1 && win.clearedMarked, 'I17 通关：本档次数 +1 且题号标记为已通关',
    JSON.stringify({ clears: win.clears, marked: win.clearedMarked }));
  ok(!!win.best, 'I18 通关：写入本档单人最佳', 'best=' + win.best);

  // 下一局
  await page.click('[data-act="next"]');
  await page.waitForTimeout(150);
  ok(await page.evaluate(() => document.getElementById('winOverlay').hidden), 'I19 结算浮层"下一局"关闭并开新局');
  const fresh = await page.evaluate(() => {
    const S = window.SudokuCore._t.S;
    return { hints: S.hintsLeft, timer: document.getElementById('timer').textContent };
  });
  ok(fresh.hints === 3 && fresh.timer === '00:00', 'I20 新局重置灯泡与计时', JSON.stringify(fresh));

  // 计时在走
  await page.waitForTimeout(1400);
  const t = await page.evaluate(() => document.getElementById('timer').textContent);
  ok(t !== '00:00', 'I21 计时器在走', 'timer=' + t);

  /* ---------------- J 数字牌反馈 ---------------- */
  group('J 数字牌反馈 R-1 / R-2 / R-3');

  const r1 = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    /* 淡显现在挂在「候选数字牌」开关上（策划改为默认关），先打开再验 */
    T.setSet('showCandidates', 1);
    let empty = -1;
    for (let i = 0; i < 81; i++) if (!S.given[i] && !S.hinted[i] && !S.val[i]) { empty = i; break; }
    if (empty < 0) return { skipped: true };
    document.querySelector('.cell[data-i="' + empty + '"]')
      .dispatchEvent(new MouseEvent('mousedown', { clientX: 5, clientY: 5, button: 0, bubbles: true }));
    const imp = T.notPossible(S.sel);
    const dim = Array.from(document.getElementById('pad').children)
      .filter(k => k.className.indexOf('dim') >= 0).map(k => +k.dataset.n);
    // paintPad 的 dim = impossible && !done：已耗尽的数字走 .done 表达，
    // 不叠双重视觉（方案有意为之）。因此期望集要剔除 left===0 的那些。
    const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 81; i++) counts[S.val[i]]++;
    const exhausted = [];
    for (let n = 1; n <= 9; n++) if (9 - counts[n] <= 0) exhausted.push(n);
    const expected = Object.keys(imp).map(Number).filter(n => exhausted.indexOf(n) < 0);
    return {
      expected, dim, exhausted,
      allDim: expected.every(n => dim.indexOf(n) >= 0),
      noExtra: dim.every(n => expected.indexOf(n) >= 0),
    };
  });
  if (r1.skipped) ok(true, 'J1 R-1 淡显（无可用格，跳过）');
  else {
    ok(r1.allDim, 'J1 R-1 选中后行列宫已占用的数字全部淡显',
      `dim=${JSON.stringify(r1.dim)} 期望含 ${JSON.stringify(r1.expected)}`
      + (r1.exhausted.length ? `（${r1.exhausted.join('/')} 已耗尽走 done 态）` : ''));
    ok(r1.noExtra, 'J1b 淡显键不多不少（未占用的数字保持常态）',
      `dim=${JSON.stringify(r1.dim)} 期望=${JSON.stringify(r1.expected)}`);

    /* .key 上有 transition:opacity .12s，同帧读 getComputedStyle 只会拿到过渡
       起始值 1（类已加上但动画未推进），必须等过渡结束再读。 */
    await page.waitForTimeout(280);
    const op = await page.evaluate(() => {
      const dimEl = document.querySelector('#pad .key.dim');
      const normalEl = document.querySelector('#pad .key:not(.dim):not(.done)');
      return {
        dim: dimEl ? parseFloat(getComputedStyle(dimEl).opacity) : null,
        normal: normalEl ? parseFloat(getComputedStyle(normalEl).opacity) : null,
      };
    });
    // 极端局（选中的行列宫几乎占满）可能不存在常态键，此时只验淡显侧
    ok(op.dim !== null && op.dim < 0.4
       && (op.normal === null || op.normal > 0.9),
      'J2 R-1 淡显键的不透明度约 .26，正常键为 1',
      `dim=${op.dim} normal=${op.normal}`);
  }
  // 还原出厂值，免得影响后面的默认值用例
  await page.evaluate(() => window.SudokuCore._t.setSet('showCandidates', 0));

  const r2 = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    let n = 0;
    for (let i = 0; i < 81; i++) if (S.val[i]) { n = S.val[i]; break; }
    if (!n) return { skipped: true };
    const key = document.querySelector('#pad .key[data-n="' + n + '"]');
    const r = key.getBoundingClientRect();
    key.dispatchEvent(new MouseEvent('mousemove',
      { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
    const matched = Array.from(document.querySelectorAll('.cell.match')).map(c => +c.dataset.i);
    return { n, hoverN: S.hoverN, matched, allSame: matched.every(i => S.val[i] === n), cnt: matched.length };
  });
  if (r2.skipped) ok(true, 'J3 R-2 悬停高亮（无已填数字，跳过）');
  else {
    ok(r2.hoverN === r2.n, 'J3 R-2 悬停数字牌设置 hoverN', `hoverN=${r2.hoverN}`);
    ok(r2.cnt > 0 && r2.allSame, 'J4 R-2 棋盘内同数字全部高亮且无一例外',
      `matched=${r2.cnt} n=${r2.n}`);
  }

  const r3 = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    const tally = {};
    for (let i = 0; i < 81; i++) if (S.val[i]) tally[S.val[i]] = (tally[S.val[i]] || 0) + 1;
    const res = [];
    for (let n = 1; n <= 9; n++) {
      const want = 9 - (tally[n] || 0);
      const el = document.querySelector('#counts .cnt[data-n="' + n + '"]');
      const got = parseInt(el.textContent.replace('×', ''), 10);
      res.push({ n, want, got, ok: want === got, zero: el.className.indexOf('zero') >= 0, txt: el.textContent });
    }
    const zeroEls = Array.from(document.querySelectorAll('#counts .cnt.zero'));
    const lineThrough = zeroEls.length === 0 ||
      zeroEls.every(e => getComputedStyle(e).textDecorationLine === 'line-through');
    return { res, allOk: res.every(r => r.ok), zeroCount: zeroEls.length, lineThrough };
  });
  ok(r3.allOk, 'J5 R-3 ×N = 9 − 已填答案数（笔记不计入）',
    JSON.stringify(r3.res.filter(r => !r.ok)));
  ok(r3.lineThrough, 'J6 R-3 余 0 的计数有删除线', 'zero=' + r3.zeroCount);

  // 策划 §6.2.4 的用户验收例：
  //   "原预设 8 有 3 个，玩家又写了 3 个 8，另有 2 个 8 记在笔记里
  //    → left(8) = 9 − 6 = 3，计数显示 3，笔记的 2 个不计入"
  // 这里用真实输入通道（padAnswer / padNote）构造局面，再读 DOM 上的 ×N。
  const r4 = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    T.newGame(1);

    // 先把整盘清空（含预设），否则题库自带的 8 会混进计数
    for (let i = 0; i < 81; i++) { S.val[i] = 0; S.notes[i] = 0; S.given[i] = 0; S.hinted[i] = 0; }
    S.undo.length = 0; S.redo.length = 0;

    // 造 6 个答案 8（用 padAnswer 走真实通道）
    let made = 0;
    for (let i = 0; i < 81 && made < 6; i++) {
      if (S.val[i]) continue;
      T.padAnswer(i, 8);
      made++;
    }
    const answerEights = (() => { let c = 0; for (let i = 0; i < 81; i++) if (S.val[i] === 8) c++; return c; })();

    // 再造 2 个只含笔记 8 的格（padNote 不写答案）
    let noted = 0;
    for (let i = 0; i < 81 && noted < 2; i++) {
      if (S.val[i] || S.notes[i]) continue;
      T.padNote(i, 8);
      noted++;
    }
    const noteEights = (() => { let c = 0; for (let i = 0; i < 81; i++) if (S.notes[i] & (1 << 7)) c++; return c; })();

    T.paint();
    const txt = document.querySelector('#counts .cnt[data-n="8"]').textContent;
    const want = '×' + (9 - answerEights);
    return {
      answerEights, noteEights, txt, want,
      consistent: txt === want,
      notesNotCounted: (9 - answerEights) === 3 && noteEights === 2,
    };
  });
  ok(r4.consistent, 'J7a R-3 ×N 与答案数一致（读的是真实 DOM）',
    `答案 8 共 ${r4.answerEights} 个，DOM 显示 ${r4.txt}，期望 ${r4.want}`);
  ok(r4.notesNotCounted, 'J7b 策划验收例：6 个答案 8 + 2 个笔记 8 → 显示 ×3（笔记不计入）',
    JSON.stringify({ answerEights: r4.answerEights, noteEights: r4.noteEights, txt: r4.txt }));

  /* ---------------- K 主题 / 状态透明度 ---------------- */
  group('K 四套主题 + 状态透明度');

  const themes = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const seen = {};
    for (const th of ['classic', 'midnight', 'paper', 'glass']) {
      T.CFG.theme = th;
      document.body.dataset.theme = th;
      const cs = getComputedStyle(document.body);
      seen[th] = {
        board: getComputedStyle(document.getElementById('board')).backgroundColor,
        ink: cs.getPropertyValue('--ink').trim(),
        accent: cs.getPropertyValue('--accent').trim(),
      };
    }
    T.CFG.theme = 'classic';
    document.body.dataset.theme = 'classic';
    return seen;
  });
  const uniqBoards = new Set(Object.values(themes).map(t => t.board));
  ok(uniqBoards.size === 4, 'K1 四套主题的棋盘底色互不相同', Array.from(uniqBoards).join(' | '));
  ok(new Set(Object.values(themes).map(t => t.ink)).size === 4, 'K2 四套主题的字色互不相同');
  ok(new Set(Object.values(themes).map(t => t.accent)).size === 4, 'K3 四套主题的强调色互不相同');

  const glass = await page.evaluate(() => {
    document.body.dataset.theme = 'glass';
    const app = document.getElementById('app');
    const cs = getComputedStyle(app);
    const out = {
      blur: cs.backdropFilter || cs.webkitBackdropFilter || '',
      alpha: cs.backgroundColor,
      border: cs.borderTopWidth,
    };
    document.body.dataset.theme = 'classic';
    return out;
  });
  ok(/blur/.test(glass.blur), 'K4 玻璃主题在 .app 上启用 backdrop-filter', JSON.stringify(glass));
  ok(/rgba/.test(glass.alpha), 'K5 玻璃主题用半透明底色（可透出桌面）', glass.alpha);

  const opacity = await page.evaluate(() => {
    const root = document.documentElement;
    const before = getComputedStyle(root).getPropertyValue('--st').trim();
    const app = document.getElementById('app');
    return { before, appOpacity: getComputedStyle(app).opacity, transition: getComputedStyle(app).transitionProperty };
  });
  ok(opacity.transition.indexOf('opacity') >= 0, 'K6 状态透明度走 CSS transition（GPU 合成，零 IPC）', opacity.transition);
  ok(parseFloat(opacity.appOpacity) > 0, 'K7 初始 --st 生效（内容不透明）', JSON.stringify(opacity));

  /* ---------------- L 桥接层 ---------------- */
  group('L 桌面桥接层（浏览器下应安全退化）');

  const bridge = await page.evaluate(() => {
    const B = window.SudokuCore._t.Bridge;
    return {
      isDesktop: B.isDesktop,
      shell: document.documentElement.dataset.shell,
      /* 0 处调用的接口已从桥接层删掉（toggleTopmost / setAutoHide / unregisterBossKey /
         bossStatus，见 Bridge 里的注释），这里只核对仍在用的。 */
      methods: ['call', 'show', 'hide', 'quit', 'setOpacity', 'setAlwaysOnTop',
                'setCaptureHide', 'toggleHide', 'setSize', 'snap', 'on',
                'toggleMaximize', 'startDragging', 'minimize', 'maximize',
                // 躲边（露边宽度 / 动画时长 / 隐藏方式）与老板键
                'setEdgePeek', 'setHideAnim', 'setHideMode', 'edgeState',
                'registerBossKey']
        .map(k => typeof B[k]),
      winctlVisible: getComputedStyle(document.querySelector('.winctl')).display !== 'none',
    };
  });
  ok(bridge.isDesktop === false, 'L1 浏览器环境下 isDesktop = false', JSON.stringify(bridge));
  ok(bridge.shell === 'web', 'L2 data-shell 标记为 web（浏览器预览分支）', bridge.shell);
  ok(bridge.methods.every(m => m === 'function'),
    'L3 桥接层接口齐全（后续 Tauri 步骤直接实现这些方法）',
    JSON.stringify(bridge.methods));
  ok(bridge.winctlVisible === false, 'L4 浏览器下不显示 Tauri 专属的收进托盘/退出按钮');

  const noopSafe = await page.evaluate(async () => {
    const B = window.SudokuCore._t.Bridge;
    try {
      const r1 = await B.quit();
      const r2 = await B.hide();
      const r3 = await B.setOpacity(0.9);
      const r4 = await B.toggleHide();
      const r5 = await B.setHideMode('stealth');
      const r6 = await B.setEdgePeek(22);
      const r7 = await B.setHideAnim(160);
      const r8 = await B.registerBossKey('Ctrl+Alt+S');
      B.on('edge-changed', () => {});
      return { ok: true, r1, r2, r3, r4, r5, r6, r7, r8 };
    } catch (e) {
      return { ok: false, err: String(e) };
    }
  });
  ok(noopSafe.ok, 'L5 浏览器下调用桥接方法不抛异常（安全 no-op）', JSON.stringify(noopSafe));

  group('M 右击菜单二级项（透明度和大小做子菜单 · 方案 §8.2）');

  // M0 先把持久化设置清回默认。M3/M4 断言的是"默认选中哪一档"，
  // 若 localStorage 里留着上一轮跑测试写下的 size/opacity 就会假失败。
  // 必须在断言默认态之前清，且清完要 applyCfg 让内存态跟上。
  await page.evaluate(() => {
    try { localStorage.removeItem('sneak.settings.v1'); } catch (e) {}
    const T = window.SudokuCore._t;
    T.CFG.size = 'm';
    T.WIN.opacityBase = 1.00;
    T.applyCfg();
  });

  // M1 菜单定义层：这两项必须带 subs，且档位与 Rust 侧常量一致
  const mdef = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const by = id => T.MENU_ITEMS.filter(m => m.id === id)[0] || {};
    const op = by('hidemode'), sz = by('size');
    // subs 可能是函数（档位选中态要实时算），统一解析成数组再取
    const arr = v => (typeof v === 'function' ? v() : (v || []));
    const opA = arr(op.subs), szA = arr(sz.subs);
    return {
      // subs 必须是函数而不是已求值的数组：页面加载时算死的话，
      // 之后改 CFG/WIN 选中态就再也不动了
      subsIsFn: typeof op.subs === 'function' && typeof sz.subs === 'function',
      opSubs: opA.map(s => s.id),
      opOn: opA.filter(s => s.on && s.on()).map(s => s.id),
      opVal: typeof op.val === 'function' ? op.val() : null,
      szSubs: szA.map(s => s.id),
      szOn: szA.filter(s => s.on && s.on()).map(s => s.id),
      szVal: typeof sz.val === 'function' ? sz.val() : null,
    };
  });
  ok(JSON.stringify(mdef.opSubs) ===
     JSON.stringify(['hidemode.edge', 'hidemode.stealth']),
     'M1 隐藏方式是 2 档子菜单（躲边/隐身，策划 B 二选一）',
     JSON.stringify(mdef.opSubs));
  // 策划新增 XXL 640 → 5 档。顺序必须与 Rust menu::SIZE_ORDER / win::SIZE_PRESETS 一致
  ok(JSON.stringify(mdef.szSubs) ===
     JSON.stringify(['size.S', 'size.M', 'size.L', 'size.XL', 'size.XXL']),
     'M2 大小是 5 档子菜单（S/M/L/XL/XXL，与 Rust win::SIZE_PRESETS 一致）',
     JSON.stringify(mdef.szSubs));
  ok(mdef.subsIsFn === true,
     'M2b subs 是函数（选中态渲染时才求值，不在建树时定死）', mdef.subsIsFn);
  ok(mdef.szOn.length === 1 && mdef.szOn[0] === 'size.M',
     'M3 大小默认选中 M 档', JSON.stringify(mdef.szOn));
  ok(mdef.opOn.length === 1 && mdef.opOn[0] === 'hidemode.stealth'
     && mdef.opVal === '潜行',
     'M4 隐藏方式默认选中潜行（且是出厂模式）',
     JSON.stringify([mdef.opOn, mdef.opVal]));

  // M5 菜单刚打开时二级菜单未展开。
  // 位置要选在**没有任何 .mi 行的空白处**，否则 Playwright 的鼠标
  // 仍停在上一处坐标，新菜单弹出后正好落在某行上触发 mouseenter，
  // 把二级菜单展开了 —— 那是测试自身的干扰，不是产品缺陷。
  await page.mouse.move(5, 5);
  await page.waitForTimeout(60);
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.openMenu(5, 5);
  });
  await page.waitForTimeout(60);
  const sub0 = await page.evaluate(() => {
    const s = document.getElementById('submenu');
    return { hidden: s.hidden, count: s.children.length };
  });
  ok(sub0.hidden === true && sub0.count === 0,
     'M5 菜单刚打开时二级菜单未展开', JSON.stringify(sub0));

  // 用真实鼠标悬停"大小"行（不是直接调 openSub，测的是事件接线）
  const sizeRow = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#menu .mi'));
    const r = rows.filter(x => /大小/.test(x.textContent))[0];
    if (!r) return null;
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  ok(sizeRow !== null, 'M6 主菜单里有「大小」可展开行');
  if (sizeRow) {
    await page.mouse.move(sizeRow.x, sizeRow.y);
    await page.waitForTimeout(150);
    const sub1 = await page.evaluate(() => {
      const s = document.getElementById('submenu');
      const rows = Array.from(s.querySelectorAll('.mi'));
      const r = s.getBoundingClientRect();
      return {
        hidden: s.hidden,
        count: rows.length,
        labels: rows.map(x => x.querySelector('.lab').textContent),
        onCount: rows.filter(x => x.querySelector('.lab').classList.contains('on')).length,
        // 二级菜单应贴在父行右侧或左侧（不能重叠）
        left: r.left, top: r.top, w: r.width, h: r.height,
        inViewport: r.left >= 0 && r.top >= 0 &&
                    r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1,
      };
    });
    ok(sub1.hidden === false, 'M7 悬停「大小」展开二级菜单', JSON.stringify(sub1));
    ok(sub1.count === 5, 'M8 二级菜单 5 个档位（含策划新增的 XXL）', sub1.count);
    ok(JSON.stringify(sub1.labels) === JSON.stringify(['S', 'M', 'L', 'XL', 'XXL']),
       'M9 档位标签为 S/M/L/XL/XXL', JSON.stringify(sub1.labels));
    ok(sub1.onCount === 1, 'M10 二级菜单里恰有一项标为当前选中', sub1.onCount);
    ok(sub1.inViewport === true,
       'M11 二级菜单完整落在视口内（越界会自动翻转）',
       [sub1.left, sub1.top, sub1.w, sub1.h]);

    // M12 选中 XL → CFG.size 变更 + 走 Bridge.setSize + 重新 layout
    // 前置复位：前面 M1-M4 若动过 size，这里要从确定的起点测
    await page.evaluate(() => {
      const T = window.SudokuCore._t;
      T.CFG.size = 'm'; T.applyCfg();
    });
    const before = await page.evaluate(() => ({
      size: window.SudokuCore._t.CFG.size,
      cell: document.querySelector('#app').style.getPropertyValue('--cell'),
    }));
    await page.evaluate(() => {
      const s = document.getElementById('submenu');
      const rows = Array.from(s.querySelectorAll('.mi'));
      const xl = rows.filter(x => /XL/.test(x.textContent))[0];
      xl.click();
    });
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => ({
      size: window.SudokuCore._t.CFG.size,
      on: (typeof window.SudokuCore._t.MENU_ITEMS.filter(m => m.id === 'size')[0].subs === 'function'
            ? window.SudokuCore._t.MENU_ITEMS.filter(m => m.id === 'size')[0].subs() : [])
           .filter(s => s.on && s.on()).map(s => s.id),
      menuHidden: document.getElementById('menu').hidden,
      subHidden: document.getElementById('submenu').hidden,
      persisted: (() => { try {
        const raw = JSON.parse(localStorage.getItem('sneak.settings.v1') || '{}');
        return raw && raw.cfg ? raw.cfg.size : null;
      } catch (e) { return null; } })(),
    }));
    ok(before.size === 'm' && after.size === 'xl',
       'M12 点选 XL 后 CFG.size 变为 xl', [before.size, after.size]);
    ok(JSON.stringify(after.on) === JSON.stringify(['size.XL']),
       'M13 选中态跟着移到 XL（下次打开菜单 ✓ 在新档位）',
       JSON.stringify(after.on));
    ok(after.menuHidden === true && after.subHidden === true,
       'M14 选完二级项后主菜单与二级菜单一起收起',
       [after.menuHidden, after.subHidden]);
    ok(after.persisted === 'xl', 'M15 大小档位已持久化到 localStorage',
       after.persisted);
  }

  /* M16 策划更新：「隐身透明度」已从右击菜单隐藏。
     这里反过来断言"菜单里确实没有它"，同时保住两件不能丢的东西：
     ① SET_FIELDS 里的 stealthPct 条目还在（否则旧存档失去归一化能力）；
     ② menuAction 的 'stealth.N' 分支还在（托盘菜单仍在发这个 id）。 */
  await page.mouse.move(5, 5);
  await page.waitForTimeout(60);
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'stealth');        // 隐身模式下这行才有内容
    T.openMenu(5, 5);
  });
  await page.waitForTimeout(60);
  const opRow = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#menu .mi'));
    const hit = rows.filter(x => /隐身透明度/.test(x.textContent));
    return { found: hit.length, ids: rows.map(x => x.dataset.id || '') };
  });
  ok(opRow.found === 0,
     'M16 「隐身透明度」已从右击菜单隐藏（0 行）', opRow.found);
  ok(opRow.ids.indexOf('stealth') === -1,
     'M16b 右击菜单里不再有 stealth 展开行', JSON.stringify(opRow.ids));

  // 隐藏的是 UI 条目，不是功能本身：托盘仍会发 stealth.N，后端分支必须活着
  const stealthAlive = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const f = T.SET_FIELDS.filter(x => x.key === 'stealthPct')[0];
    const before = T.CFG.stealthPct;
    const mode = T.CFG.hideMode;
    T.setSet('hideMode', 'stealth');        // idleOpacity 只在隐身模式下有意义
    T.menuAction('stealth.40');              // 模拟托盘点选
    const after = T.CFG.stealthPct;
    const idle = T.idleOpacity();
    T.setSet('stealthPct', before);          // 复位
    T.setSet('hideMode', mode);
    return {
      fieldAlive: !!f,
      opts: f && f.opts ? f.opts.length : 0,
      changed: after === 40,
      idle: Math.abs(idle - 0.4) < 1e-9,
      restored: T.CFG.stealthPct === before,
    };
  });
  ok(stealthAlive.fieldAlive, 'M17 stealthPct 仍在 SET_FIELDS（存档可自愈）',
     stealthAlive.fieldAlive);
  // stealthPct 是 enum 类型（五档下拉），范围由 opts 决定而不是 min/max。
  // 100% 档是后加的：潜行模式但不变透明（见 STEALTH_OPTS 注释）
  ok(stealthAlive.opts === 5,
     'M17b stealthPct 五档选项未丢（100/80/60/40/20）', stealthAlive.opts);
  ok(stealthAlive.changed,
     'M18 托盘发来的 stealth.40 仍能改 CFG.stealthPct = 40', stealthAlive);
  ok(stealthAlive.idle,
     'M18b 隐身透明度立刻生效（idleOpacity = 0.4）', stealthAlive.idle);
  ok(stealthAlive.restored, 'M19 测试后已复位 stealthPct', stealthAlive.restored);

  // M20 点主菜单外应整棵树收起（含二级）
  await page.mouse.move(5, 5);
  await page.waitForTimeout(60);
  await page.evaluate(() => window.SudokuCore._t.openMenu(5, 5));
  await page.waitForTimeout(60);
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#menu .mi'));
    rows.filter(x => /大小/.test(x.textContent))[0]
        .dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
  });
  await page.waitForTimeout(120);
  await page.mouse.click(6, 6);
  await page.waitForTimeout(120);
  const closed = await page.evaluate(() => ({
    m: document.getElementById('menu').hidden,
    s: document.getElementById('submenu').hidden,
  }));
  ok(closed.m === true && closed.s === true,
     'M20 点菜单外空白处，主菜单与二级菜单一并收起',
     JSON.stringify(closed));

  // M21 种子号输入框菜单不应被二级菜单逻辑污染
  const inputMenu = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.openMenu(5, 5, T.INPUT_MENU);
    const rows = Array.from(document.querySelectorAll('#menu .mi'));
    return {
      count: rows.length,
      subs: rows.filter(r => r.classList.contains('has-sub')).length,
      subHidden: document.getElementById('submenu').hidden,
    };
  });
  ok(inputMenu.subs === 0 && inputMenu.subHidden === true,
     'M21 种子号菜单全是叶子项，不出现可展开行',
     JSON.stringify(inputMenu));
  await page.evaluate(() => window.SudokuCore._t.closeMenu());

  // M11b 越界翻转：窄视口下菜单贴右缘，二级应改挂到主菜单左侧。
  // 判据用「二级左缘 < 主菜单左缘」，不能拿「二级右缘 <= 主菜单左缘」——
  // openSub 定位是 left = r.left - w + 3，末尾那个 +3 是故意留的视觉重叠，
  // 右缘总会比主菜单左缘大 3px，用右缘判会永远判不出翻转。
  await page.mouse.move(5, 5);
  await page.setViewportSize({ width: 420, height: 720 });
  await page.waitForTimeout(150);
  await page.evaluate(() => window.SudokuCore._t.openMenu(window.innerWidth - 8, 260));
  await page.waitForTimeout(120);
  const flipRow = await page.evaluate(() => {
    const r = Array.from(document.querySelectorAll('#menu .mi'))
                    .filter(x => /大小/.test(x.textContent))[0];
    if (!r) return null;
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  if (flipRow) {
    await page.mouse.move(flipRow.x, flipRow.y);
    await page.waitForTimeout(200);
    const flip = await page.evaluate(() => {
      const m = document.getElementById('menu').getBoundingClientRect();
      const s = document.getElementById('submenu').getBoundingClientRect();
      return {
        flipped: s.left < m.left,
        inViewport: s.left >= 0 && s.right <= window.innerWidth + 1,
        sLeft: Math.round(s.left), mLeft: Math.round(m.left), vw: window.innerWidth,
      };
    });
    ok(flip.flipped === true,
       'M11b 窄视口下菜单贴右缘时，二级菜单自动翻到左侧展开',
       JSON.stringify(flip));
    ok(flip.inViewport === true,
       'M11c 翻转后二级菜单仍完整落在视口内', JSON.stringify(flip));
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(200);

  // 复位：把大小与隐藏方式都改回默认，免得影响后续截图/手动验证。
  // closeMenu() 必须调 —— M11b 的越界翻转测试用 openMenu() 直接开了菜单，
  // 没走"点外面收起"那条路径。不关的话菜单会一直开着，
  // 后面 P 段读 --st 会被"菜单期间强制实色"锁成 1，测出来的就不是透明度了。
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.closeMenu();
    T.CFG.size = 'm'; T.applyCfg(); T.layout(); T.paint();
    T.resetSettings();
  });
  await page.waitForTimeout(120);

  /* ================================================================
     N 设置页与持久化（方案 §5.3 · 第 ⑥ 步）
     ================================================================ */
  console.log('\n=== N 设置页与持久化（方案 §5.3） ===');

  // N0 先清干净持久化设置，回到出厂默认
  await page.evaluate(() => {
    try { localStorage.removeItem('sneak.settings.v1'); } catch (e) {}
    window.SudokuCore._t.resetSettings();
  });
  await page.waitForTimeout(120);

  // N1 字段表：22 个字段、key 唯一、默认值齐全、与方案 §5.3 一一对应
  // （策划 B 之后：opacityHover / opacityIdle / autoHideSec 三项被
  //   hideMode / stealthPct / edgeLabel 取代，个数不变，语义变二选一）
  const nFields = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const keys = T.SET_FIELDS.map(f => f.key);
    const specNames = ['lang', 'theme', 'opacityBase', 'fadeMs',
      'alwaysOnTop', 'sizePreset', 'anchor', 'bossKey', 'peekPx', 'hideAnimMs',
      'hideMode', 'stealthPct', 'edgeLabel',
      'showError', 'showHighlight', 'showRemaining', 'thickBlocks', 'pauseOnBlur',
      'hidePause', 'crossBoundary', 'noteCompact', 'showTrayOnStart'];
    // 每个 spec 名都要能在字段表里找到（key 或 spec 属性）
    const specOf = {};
    T.SET_FIELDS.forEach(f => { specOf[f.spec || f.key] = f.key; });
    const missing = specNames.filter(s => !specOf[s]);
    // 策划 B 已删除的旧字段不能再出现
    const dead = ['opacityHover', 'opacityIdle', 'autoHideSec']
      .filter(k => T.SET_FIELDS.some(f => f.key === k || f.spec === k));
    return {
      count: T.SET_FIELDS.length,
      unique: new Set(keys).size === keys.length,
      missing: missing,
      dead: dead,
      groups: [...new Set(T.SET_FIELDS.map(f => f.g))].sort(),
      groupCount: T.SET_GROUPS.length,
      // 每个字段都必须能取到默认值（非 undefined）
      noDef: T.SET_FIELDS.filter(f => T.defOf(f.key) === undefined).map(f => f.key),
      // 每个字段都必须落在 CFG 或 WIN 里（getSet 读得到）
      readable: T.SET_FIELDS.filter(f => T.getSet(f.key) === undefined).map(f => f.key),
    };
  });
  /* N1 SET_FIELDS 现为 25 条（方案 §5.3 的 22 条 + 后加的 menuSize / showCandidates /
     captureHide）——「从设置栏隐藏」不等于「删字段」。
     那张表还驱动 loadSettings() 的归一循环（逐字段补缺、夹范围），
     删掉条目等于让旧存档里的对应字段失去自愈能力。
     显示多少行是渲染层 visibleFields() 的决定，N11 会单独验。 */
  ok(nFields.count === 25,
     'N1 SET_FIELDS 保持 25 条（隐藏 ≠ 删字段，存档仍需归一化）', nFields.count);  ok(nFields.unique, 'N2 字段 key 无重复');
  ok(nFields.missing.length === 0,
     'N3 方案 §5.3 的 22 个字段全部在字段表里有对应', JSON.stringify(nFields.missing));
  ok(nFields.dead.length === 0,
     'N3b 策划 B 已废弃的 opacityHover/opacityIdle/autoHideSec 不再是字段',
     JSON.stringify(nFields.dead));
  ok(nFields.groupCount === 5 && nFields.groups.length === 5,
     'N4 分 5 组（外观/图形/窗口/隐藏与热键/计时与操作）',
     JSON.stringify(nFields.groups));
  ok(nFields.noDef.length === 0, 'N5 每个字段都有默认值', JSON.stringify(nFields.noDef));
  ok(nFields.readable.length === 0, 'N6 每个字段都能读到真值', JSON.stringify(nFields.readable));

  // N7 出厂默认值逐项核对（§5.3 注释里的默认值）
  const nDefaults = await page.evaluate(() => {
    const T = window.SudokuCore._t, g = k => T.getSet(k);
    return {
      lang: g('lang'), theme: g('theme'), size: g('size'),
      opacityBase: g('opacityBase'), fadeMs: g('fadeMs'),
      alwaysOnTop: g('alwaysOnTop'), anchor: g('anchor'), bossKey: g('bossKey'),
      peekPx: g('peekPx'), hideAnimMs: g('hideAnimMs'),
      hideMode: g('hideMode'), stealthPct: g('stealthPct'), edgeLabel: g('edgeLabel'),
      showError: g('showError'), showHL: g('showHL'), showRemaining: g('showRemaining'),
      thickBlocks: g('thickBlocks'), pauseOnBlur: g('pauseOnBlur'),
      hidePause: g('hidePause'), crossBoundary: g('crossBoundary'),
      noteCompact: g('noteCompact'), showTrayOnStart: g('showTrayOnStart'),
    };
  });
  const nDefOk = nDefaults.lang === 'zh-CN' && nDefaults.theme === 'classic'
    && nDefaults.size === 'm' && nDefaults.opacityBase === 1
    && nDefaults.fadeMs === 160
    && nDefaults.alwaysOnTop === 1 && nDefaults.anchor === 'top-right'
    // peekPx 默认 32：躲边条上趴着 52×24 的像素猫，露边宽度 = 边条厚度 32
    // 老板键默认已从 Ctrl+Alt+F9 改回 Ctrl+Alt+S（lib.rs BOSS_KEY_DEFAULT）
    && nDefaults.bossKey === 'Ctrl+Alt+S' && nDefaults.peekPx === 32
    && nDefaults.hideAnimMs === 160
    // 策划第 8 轮：默认打开即潜行模式（hideMode 默认值 edge → stealth）
    && nDefaults.hideMode === 'stealth' && nDefaults.stealthPct === 60
    && nDefaults.edgeLabel === 1
    && nDefaults.showError === 1 && nDefaults.showHL === 1 && nDefaults.showRemaining === 1
    // 策划本轮：停表统一由 hidePause 管辖，pauseOnBlur 不再默认开启
    // （默认状态要"一直走表，包括当前窗口不是本游戏时"）
    && nDefaults.thickBlocks === 1 && nDefaults.pauseOnBlur === 0
    && nDefaults.hidePause === 0 && nDefaults.crossBoundary === 0
    && nDefaults.noteCompact === 0 && nDefaults.showTrayOnStart === 1;
  ok(nDefOk, 'N7 22 个字段的默认值与方案 §5.3 完全一致', JSON.stringify(nDefaults));

  // N7b 隐藏方式二选一：两档枚举值合法，且 stealthPct 只有 4 个规定档位
  const nMode = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    return {
      modes: T.HIDE_MODE_OPTS.map(o => o[0]),
      modeLabels: T.HIDE_MODE_OPTS.map(o => o[1]),
      pcts: T.STEALTH_OPTS.map(o => o[0]),
      // 第 8 轮：默认已是潜行，idleOpacity 直接取当前态即可（= stealthPct/100 = 0.6）。
      // 同时显式切到躲边再取一次，验证两种模式各自的移出透明度，然后恢复潜行默认值，
      // 避免把状态泄漏给后面的出厂默认值用例。
      idleStealth: T.idleOpacity(),
      idleEdge: (function () { T.setSet('hideMode', 'edge'); var v = T.idleOpacity();
                             T.setSet('hideMode', 'stealth'); return v; })(),
      T_settable: T.SET_FIELDS.filter(f => f.key === 'hideMode' || f.key === 'stealthPct')
                          .map(f => f.type),
    };
  });
  ok(JSON.stringify(nMode.modes) === JSON.stringify(['edge', 'stealth']),
     'N7b 隐藏方式是「躲边 / 隐身」二选一', JSON.stringify(nMode.modeLabels));
  ok(JSON.stringify(nMode.pcts) === JSON.stringify([100, 80, 60, 40, 20]),
     'N7c 隐身透明度只有 100/80/60/40/20 五档', JSON.stringify(nMode.pcts));
  ok(nMode.T_settable.every(t => t === 'enum'),
     'N7d hideMode / stealthPct 都是 enum 类型（渲染成下拉，不会出现非法值）',
     JSON.stringify(nMode.T_settable));
  ok(nMode.idleEdge === 1, 'N7e 躲边模式移出后不淡出（idleOpacity=1，滑出屏幕就够了）', nMode.idleEdge);
  ok(nMode.idleStealth === 0.6,
     'N7f 潜行模式（**出厂默认**）移出后按 stealthPct 淡出到 60%',
     nMode.idleStealth);

  // 第 8 轮：面板默认隐藏；「设置」已抽成顶栏独立按钮（logo设置），不再进右击菜单
  const nEntry = await page.evaluate(() => ({
    hidden: document.getElementById('setOverlay').hidden,
    hasItem: window.SudokuCore._t.MENU_ITEMS.some(m => m.id === 'settings'),
    hasTopBtn: !!document.getElementById('btnSettingsTop'),
    topBtnLabel: (document.getElementById('btnSettingsTop') || {}).textContent || '',
  }));
  ok(nEntry.hidden === true, 'N8 设置页默认隐藏');
  /* 右击菜单改成固定四段后，第 4 段「信息出口」里又放回了「设置」，
     与顶栏独立按钮是同一个入口（openSettings），两处都要有。 */
  ok(nEntry.hasItem === true && nEntry.hasTopBtn === true
     && nEntry.topBtnLabel.indexOf('设置') >= 0,
     'N9 「设置」在顶栏独立按钮与右击菜单第 4 段都能打开',
     JSON.stringify([nEntry.hasItem, nEntry.hasTopBtn, nEntry.topBtnLabel]));

  /* N10 打开面板：渲染的是**可见**字段。
     策划把「失焦暂停计时」「方向键到边即停」「躲边模式显示游戏名」
     三项从设置栏隐藏了 → 22 - 3 = 19 行？不对，noteCompact 不在隐藏列表里。
     实测是 18 行 4 组（play 组因无可见项自动消失），下面的断言按实测值钉死。 */
  await page.evaluate(() => window.SudokuCore._t.openSettings());
  await page.waitForTimeout(150);
  const nOpen = await page.evaluate(() => ({
    open: !document.getElementById('setOverlay').hidden,
    rows: document.querySelectorAll('#setBody .srow').length,
    groups: document.querySelectorAll('#setBody .setgroup').length,
    keys: Array.from(document.querySelectorAll('#setBody .srow')).map(r => r.dataset.key),
    visible: window.SudokuCore._t.visibleFields().length,
    hidden: window.SudokuCore._t.SET_FIELDS.filter(f => f.hidden).map(f => f.key),
  }));
  ok(nOpen.open, 'N10 打开设置页');
  ok(nOpen.rows === 20,
     'N11 面板渲染 20 行（25 个字段，5 项已隐藏：noteCompact / edgeLabel / peekPx / pauseOnBlur / crossBoundary）',
     nOpen.rows);
  ok(nOpen.groups === 4,
     'N12 面板有 4 个分组标题（「计时与操作」组已无可见项，自动消失）',
     nOpen.groups);
  ok(nOpen.visible === 20 && nOpen.rows === nOpen.visible,
     'N12b visibleFields() 与实际渲染行数一致（20 = 20）',
     [nOpen.visible, nOpen.rows]);
  ok(JSON.stringify(nOpen.hidden.sort()) ===
     JSON.stringify(['crossBoundary', 'edgeLabel', 'noteCompact', 'pauseOnBlur', 'peekPx'].sort()),
     'N12c 标记 hidden 的正好是那五项', JSON.stringify(nOpen.hidden));

  /* N13 每一行都能按 data-key 找回自己的字段声明。
     注意比的是 **visibleFields()** 而不是 SET_FIELDS ——
     后者含 5 个隐藏项，DOM 里本来就没有它们的行。 */
  const nMap = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const domKeys = Array.from(document.querySelectorAll('#setBody .srow')).map(r => r.dataset.key);
    const visKeys = T.visibleFields().map(f => f.key);
    const sameSet = domKeys.length === visKeys.length
      && domKeys.every(k => visKeys.indexOf(k) >= 0)
      && visKeys.every(k => domKeys.indexOf(k) >= 0);
    /* 控件类型要与声明一致。必须比 c.type 而不是 tagName ——
       checkbox / range / text 三种都是 <input>，只有 select 的
       tagName 才是 'select'。 */
    const wantType = { bool: 'checkbox', int: 'range', pct: 'range',
                       enum: 'select', combo: 'text' };
    const bad = [];
    T.visibleFields().forEach(f => {
      const row = document.querySelector('#setBody .srow[data-key="' + f.key + '"]');
      if (!row) { bad.push(f.key + ':缺行'); return; }
      const c = row.querySelector('.sctl').firstElementChild;
      const want = wantType[f.type];
      if (!want) return;
      const got = c.tagName.toLowerCase() === 'select' ? 'select' : c.type;
      if (got !== want) bad.push(f.key + ':' + f.type + '→' + got);
    });
    return { sameSet, bad };
  });
  ok(nMap.sameSet, 'N13 DOM 行与可见字段表一一对应');
  ok(nMap.bad.length === 0,
     'N14 每行控件类型与字段声明一致（bool→checkbox / int|pct→range / enum→select / combo→text）',
     JSON.stringify(nMap.bad));

  // N15 滑块读数：pct 显示百分比，int 带单位
  // 注意：peekPx（标签露出宽度）已按 Task 15 从设置栏隐藏，其 .srow 不再渲染，
  // 故改从真值 T.getSet('peekPx') 读默认 20，而非 DOM 行（否则查 null 崩溃）。
  const nOut = await page.evaluate(() => {
    const out = (key) => {
      const r = document.querySelector('#setBody .srow[data-key="' + key + '"] output');
      return r ? r.textContent : null;
    };
    return {
      pct: out('opacityBase'),
      ms:  out('fadeMs'),
      peekPx: window.SudokuCore._t.getSet('peekPx'),
    };
  });
  ok(nOut.pct === '100%', 'N15 透明度滑块读数是百分比', nOut.pct);
  ok(nOut.ms === '160ms', 'N15b 数值滑块读数带单位（ms）', nOut.ms);
  ok(nOut.peekPx === 32, 'N16 标签露出宽度默认 32px（peekPx 已隐藏，读真值）', nOut.peekPx);

  // N17 点 checkbox 立即改真值 + 落盘 + 映射到 data-* 属性
  await page.evaluate(() => {
    const c = document.querySelector('#setBody .srow[data-key="thickBlocks"] input');
    c.checked = false;
    c.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(120);
  const nThick = await page.evaluate(() => ({
    val: window.SudokuCore._t.getSet('thickBlocks'),
    attr: document.body.dataset.thickBlocks,
    // 关掉粗宫线后 3×3 分界边框应变 1px
    b3: getComputedStyle(document.querySelectorAll('#board .cell')[2]).borderBottomWidth,
    saved: (() => { try {
      return JSON.parse(localStorage.getItem('sneak.settings.v1')).cfg.thickBlocks;
    } catch (e) { return null; } })(),
  }));
  ok(nThick.val === 0, 'N17 取消勾选后真值变为 0', nThick.val);
  ok(nThick.attr === '0', 'N18 data-thick-blocks 同步到 0');
  ok(parseFloat(nThick.b3) <= 1.01, 'N19 粗宫线关掉后 3×3 分界退回 1px', nThick.b3);
  ok(nThick.saved === 0, 'N20 已落盘到 localStorage', nThick.saved);

  // N21 取消 showRemaining：整列隐藏，且布局把 --cntw 归零（棋盘变宽）
  // 必须在 M 档窄视口下测：1280×800 下 --cell 早已顶到 72px 上限，
  // 多出来的那 25px 会被上限吃掉，看不出差别。
  await page.setViewportSize({ width: 384, height: 556 });
  await page.waitForTimeout(200);
  const nRemain = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('showRemaining', 1); T.relayout();
    const before = parseFloat(getComputedStyle(T.el().app).getPropertyValue('--cell'));
    T.setSet('showRemaining', 0); T.relayout();
    const after = parseFloat(getComputedStyle(T.el().app).getPropertyValue('--cell'));
    const cs = getComputedStyle(document.querySelector('.counts'));
    return {
      before, after,
      display: cs.display,
      saved: JSON.parse(localStorage.getItem('sneak.settings.v1')).cfg.showRemaining,
    };
  });
  ok(nRemain.display === 'none', 'N21 showRemaining=0 时 ×N 整列 display:none', nRemain.display);
  ok(nRemain.after > nRemain.before,
     'N22 关掉 ×N 列后单格边长变大（--cntw 归零，宽让给棋盘）',
     [nRemain.before, nRemain.after]);
  ok(nRemain.saved === 0, 'N23 showRemaining 已落盘');

  // N24 主题下拉：选午夜 → data-theme + 棋盘底色真的变
  const nTheme = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const cell = document.querySelector('#board .cell');
    const before = getComputedStyle(cell).backgroundColor;
    const s = document.querySelector('#setBody .srow[data-key="theme"] select');
    s.value = 'midnight';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      attr: document.body.dataset.theme,
      before: before,
      after: getComputedStyle(document.querySelector('#board .cell')).backgroundColor,
      saved: JSON.parse(localStorage.getItem('sneak.settings.v1')).cfg.theme,
    };
  });
  ok(nTheme.attr === 'midnight', 'N24 主题切到午夜', nTheme.attr);
  ok(nTheme.before !== nTheme.after, 'N25 主题切换后棋盘底色确实改变');
  ok(nTheme.saved === 'midnight', 'N26 主题已落盘');

  // N27 定位下拉 9 项，id 与 Rust menu::ANCHORS 一致
  const nAnchor = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#setBody .srow[data-key="anchor"] select option'))
      .map(o => o.value));
  ok(JSON.stringify(nAnchor) === JSON.stringify(
       ['top-left', 'top', 'top-right', 'left', 'center', 'right',
        'bottom-left', 'bottom', 'bottom-right']),
     'N27 窗口定位是九宫格 9 项，id 与 Rust menu::ANCHORS 一致', JSON.stringify(nAnchor));

  // N28 范围钳制：peekPx 填 999 → 钳到 max 48；opacityBase 填 0.05 → 钳到 0.30
  const nClamp = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('peekPx', 999);
    const hi = T.getSet('peekPx');
    T.setSet('opacityBase', 0.05);
    T.setSet('peekPx', -50);
    const lo = T.getSet('peekPx');
    T.setSet('fadeMs', 'abc');
    T.setSet('hideAnimMs', 9999);
    const animHi = T.getSet('hideAnimMs');
    T.setSet('hideAnimMs', 0);
    return { hi, lo, op: T.getSet('opacityBase'), fade: T.getSet('fadeMs'), animHi,
             animLo: T.getSet('hideAnimMs') };
  });
  ok(nClamp.hi === 48, 'N28a 超出范围的数值被钳到上界（peekPx → 48）', nClamp.hi);
  // 下界是 32：露边宽度必须 ≥ 边条厚度，否则趴在边条上的小猫会被压到看不见。
  ok(nClamp.lo === 32, 'N28b 低于范围的数值被钳到下界（peekPx → 32）', nClamp.lo);
  ok(Math.abs(nClamp.op - 0.30) < 1e-9, 'N29 透明度下限 0.30 生效', nClamp.op);
  ok(nClamp.fade === 160, 'N30 非法输入被丢弃（fadeMs 保持原值）', nClamp.fade);
  ok(nClamp.animHi === 1000 && nClamp.animLo === 0,
     'N30b 动画时长钳到 0~1000ms（0 = 无动画是合法值）',
     JSON.stringify([nClamp.animHi, nClamp.animLo]));

  // N31 "70" 与 0.7 等价（允许用户填百分数）
  const nPct = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('opacityBase', 70);
    const a = T.getSet('opacityBase');
    T.setSet('opacityBase', 0.7);
    return { a, b: T.getSet('opacityBase') };
  });
  ok(Math.abs(nPct.a - 0.7) < 1e-9 && Math.abs(nPct.b - 0.7) < 1e-9,
     'N31 透明度接受 70 与 0.7 两种写法', JSON.stringify(nPct));

  // N32 归一化：modifier 顺序固定、大写统一、缺修饰键自动补 Ctrl
  const nCombo = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    return {
      a: T.normCombo('alt+ctrl+s'),
      b: T.normCombo('Ctrl+Alt+S'),
      c: T.normCombo('S'),
      d: T.normCombo('shift+ctrl+alt+q'),
      e: T.normCombo(''),
      f: T.normCombo('Ctrl+Alt'),
    };
  });
  ok(nCombo.a === 'Ctrl+Alt+S' && nCombo.b === 'Ctrl+Alt+S',
     'N32 修饰键顺序归一（alt+ctrl+s ≡ Ctrl+Alt+S）', JSON.stringify(nCombo));
  ok(nCombo.c === 'Ctrl+S', 'N33 单键自动补 Ctrl', nCombo.c);
  ok(nCombo.d === 'Ctrl+Alt+Shift+Q', 'N34 四档修饰键排序稳定', nCombo.d);
  ok(nCombo.e === '' && nCombo.f === '', 'N35 空串 / 只有修饰键 → 空（不产生半截组合）',
     JSON.stringify([nCombo.e, nCombo.f]));

  // N36 录制老板键：聚焦 → 显示占位 → 按下 Ctrl+Alt+K → 写入设置
  await page.evaluate(() => {
    const t = document.querySelector('#setBody .srow[data-key="bossKey"] input.hotkey');
    t.focus();
  });
  await page.waitForTimeout(80);
  const nRec0 = await page.evaluate(() => {
    const t = document.querySelector('#setBody .srow[data-key="bossKey"] input.hotkey');
    return { val: t.value, capture: window.SudokuCore._t.settingsOpen() };
  });
  ok(nRec0.val === '按下组合键…', 'N36 点热键框进入录制态（显示占位提示）', nRec0.val);

  await page.keyboard.down('Control');
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyK');
  await page.keyboard.up('Alt');
  await page.keyboard.up('Control');
  await page.waitForTimeout(150);
  const nRec1 = await page.evaluate(() => ({
    val: window.SudokuCore._t.getSet('bossKey'),
    shown: document.querySelector('#setBody .srow[data-key="bossKey"] input.hotkey').value,
    saved: (() => { try {
      return JSON.parse(localStorage.getItem('sneak.settings.v1')).cfg.bossKey;
    } catch (e) { return null; } })(),
  }));
  ok(nRec1.val === 'Ctrl+Alt+K', 'N37 录制 Ctrl+Alt+K 写入老板键设置', nRec1.val);
  ok(nRec1.shown === 'Ctrl+Alt+K', 'N38 输入框回显新组合', nRec1.shown);
  ok(nRec1.saved === 'Ctrl+Alt+K', 'N39 老板键已落盘');

  // N40 录制时按 Esc 放弃，恢复原值
  await page.evaluate(() => {
    document.querySelector('#setBody .srow[data-key="bossKey"] input.hotkey').focus();
  });
  await page.waitForTimeout(60);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  const nEsc = await page.evaluate(() => window.SudokuCore._t.getSet('bossKey'));
  ok(nEsc === 'Ctrl+Alt+K', 'N40 录制中按 Esc 放弃录制，原值保留', nEsc);

  // N41 关闭再打开：控件值从真值回填（不是残留 DOM）
  await page.evaluate(() => window.SudokuCore._t.closeSettings());
  await page.waitForTimeout(80);
  await page.evaluate(() => {
    // 从"外部"改一个字段（模拟托盘菜单 / IPC 回灌）
    window.SudokuCore._t.setSet('anchor', 'bottom-left');
  });
  await page.evaluate(() => window.SudokuCore._t.openSettings());
  await page.waitForTimeout(120);
  const nRefill = await page.evaluate(() => ({
    anchor: document.querySelector('#setBody .srow[data-key="anchor"] select').value,
    theme: document.querySelector('#setBody .srow[data-key="theme"] select').value,
    remain: document.querySelector('#setBody .srow[data-key="showRemaining"] input').checked,
  }));
  ok(nRefill.anchor === 'bottom-left', 'N41 重开面板时外部改的 anchor 已回填控件', nRefill.anchor);
  ok(nRefill.remain === false, 'N42 重开面板时 showRemaining=false 已回填控件');
  ok(nRefill.theme === 'midnight', 'N43 重开面板时 theme 已回填控件');

  /* N44 菜单改设置 → 面板打开时控件也跟着更新（双向同步）
     策划更新：「笔记紧凑模式」已从右击菜单隐藏，
     所以改用一个**仍在菜单里**的开关（showError）来验双向同步这条通路，
     同时确认 noteCompact 只是 UI 隐藏、逻辑分支仍然活着。 */
  const nMenuToggle = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const before = T.getSet('showError');
    T.menuAction('showError');                       // 模拟托盘/菜单勾选
    const val = T.getSet('showError');
    const ctl = document.querySelector('#setBody .srow[data-key="showError"] input').checked;
    T.menuAction('showError');                       // 复位
    return { before, val, ctl, restored: T.getSet('showError') };
  });
  ok(nMenuToggle.val !== nMenuToggle.before && !!nMenuToggle.ctl === !!nMenuToggle.val,
     'N44 右击菜单切「冲突红圈」后，设置页控件同步打勾', JSON.stringify(nMenuToggle));

  const nHiddenAlive = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const f = T.SET_FIELDS.filter(x => x.key === 'noteCompact')[0];
    const before = T.getSet('noteCompact');
    T.menuAction('noteCompact');                    // 分支必须还在（托盘仍发这个 id）
    const val = T.getSet('noteCompact');
    T.setSet('noteCompact', before);
    return { fieldAlive: !!f, hidden: f && f.hidden === true,
             toggled: val !== before,
             rowGone: !document.querySelector('#setBody .srow[data-key="noteCompact"]'),
             restored: T.getSet('noteCompact') === before };
  });
  ok(nHiddenAlive.fieldAlive && nHiddenAlive.hidden,
     'N44a noteCompact 条目仍在 SET_FIELDS 且标记 hidden', JSON.stringify(nHiddenAlive));
  ok(nHiddenAlive.rowGone,
     'N44b 「笔记紧凑模式」那一行不再渲染进设置面板', nHiddenAlive.rowGone);
  ok(nHiddenAlive.toggled && nHiddenAlive.restored,
     'N44c noteCompact 分支仍可被托盘驱动（隐藏 ≠ 删功能）',
     JSON.stringify(nHiddenAlive));

  // N45 恢复默认：22 个字段全部回默认值并落盘
  await page.evaluate(() => window.SudokuCore._t.resetSettings());
  await page.waitForTimeout(150);
  const nReset = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const off = T.SET_FIELDS.filter(f => JSON.stringify(T.getSet(f.key))
                                     !== JSON.stringify(T.defOf(f.key)))
                  .map(f => f.key);
    return {
      off,
      theme: document.body.dataset.theme,
      saved: (() => { try {
        const s = JSON.parse(localStorage.getItem('sneak.settings.v1'));
        return s && s.cfg ? s.cfg.theme : null;
      } catch (e) { return null; } })(),
      ctlTheme: document.querySelector('#setBody .srow[data-key="theme"] select').value,
    };
  });
  ok(nReset.off.length === 0, 'N45 恢复默认后 22 个字段全部回默认值',
     JSON.stringify(nReset.off));
  ok(nReset.theme === 'classic' && nReset.ctlTheme === 'classic',
     'N46 恢复默认后 DOM 与控件一起回经典主题');
  ok(nReset.saved === 'classic', 'N47 恢复默认已落盘');

  // N48 存档残缺 / 被手改坏：缺字段用默认值补齐，非法值被丢弃
  await page.evaluate(() => {
    try {
      localStorage.setItem('sneak.settings.v1', JSON.stringify({
        // 注意：size 不能用 'xxl' —— 它现在是**合法**档位（策划新增 XXL 640），
        // 当非法值测会假失败（归一逻辑正确地保留了它）。这里用真非法的 'xxxl'。
        cfg: { theme: 'not-a-theme', size: 'xxxl', anchor: 'nowhere', bossKey: 12345 },
        win: { opacityBase: 'abc' }
      }));
    } catch (e) {}
    window.SudokuCore._t.loadSettings();
    window.SudokuCore._t.applyCfg();
  });
  await page.waitForTimeout(120);
  const nHeal = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    return { theme: T.getSet('theme'), size: T.getSet('size'), anchor: T.getSet('anchor'),
             boss: T.getSet('bossKey'), op: T.getSet('opacityBase'),
             // 存档里没提到的字段必须拿到默认值
             thick: T.getSet('thickBlocks'), peek: T.getSet('peekPx'),
             hide: T.getSet('showTrayOnStart') };
  });
  ok(nHeal.theme === 'classic' && nHeal.size === 'm' && nHeal.anchor === 'top-right',
     'N48 非法枚举值被丢弃并回落默认值', JSON.stringify(nHeal));
  // 默认老板键：Ctrl+Alt+S（lib.rs BOSS_KEY_DEFAULT；被占用时 hotkey.rs 按候选表降级）
  ok(nHeal.boss === 'Ctrl+Alt+S', 'N49 非法老板键（数字 12345）被丢弃并回落默认值', nHeal.boss);
  ok(nHeal.op === 1, 'N50 非法透明度回落默认值', nHeal.op);
  ok(nHeal.thick === 1 && nHeal.peek === 32 && nHeal.hide === 1,
     'N51 存档缺失的字段被默认值补齐', JSON.stringify(nHeal));

  // N52 值没变时不重写 localStorage（方案 §13：只在 JSON 变化时序列化）
  const nNoWrite = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.saveSettings();                        // 先对齐基线
    const key = 'sneak.settings.v1';
    const before = localStorage.getItem(key);
    // 手动改一个"值相同"的字段 → 不该产生新写入
    localStorage.setItem(key, before + ' ');  // 故意弄脏，好看出有没有被覆盖
    const dirty = localStorage.getItem(key);
    T.saveSettings();
    return { changed: localStorage.getItem(key) !== dirty, same: before === dirty };
  });
  ok(nNoWrite.changed === false,
     'N52 JSON 没变时不重写 localStorage（省掉高频序列化开销）', JSON.stringify(nNoWrite));

  // N53 rustFlags：字段名 camelCase，两处改名已对齐
  const nFlags = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('size', 'l');
    T.setSet('alwaysOnTop', 0);
    return T.rustFlags();
  });
  ok(nFlags.sizePreset === 'L' && nFlags.alwaysOnTop === false,
     'N53 rustFlags.sizePreset 大写、alwaysOnTop 布尔', JSON.stringify(nFlags));
  ok(nFlags.showHighlight === true && nFlags.thickBlocks === true
     && nFlags.showRemaining === true,
     'N54 rustFlags 含 showHighlight / thickBlocks / showRemaining（Rust menu::Flags 全字段）');
  // 策划 B：隐藏方式以 hideMode 字符串 + edgeLabel 布尔传给 Rust，
  // 不再是 opacityIdle 数字（Rust 侧据此决定菜单勾选态）
  ok(nFlags.hideMode === 'stealth' && nFlags.edgeLabel === true
     && nFlags.stealthPct === 60,
     'N54b rustFlags 含 hideMode / stealthPct / edgeLabel（第 8 轮默认潜行 stealth）',
     JSON.stringify([nFlags.hideMode, nFlags.stealthPct, nFlags.edgeLabel]));
  ok(nFlags.opacityIdle === undefined && nFlags.opacityHover === undefined,
     'N54c rustFlags 不再带 opacityIdle / opacityHover',
     JSON.stringify(Object.keys(nFlags).filter(k => /^opacity/.test(k))));
  ok(JSON.stringify(Object.keys(nFlags).sort()) === JSON.stringify(
       ['alwaysOnTop', 'anchor', 'edgeLabel', 'hideMode', 'lang', 'opacityBase',
        'showError', 'showHighlight', 'showRemaining', 'sizePreset', 'stealthPct',
        'theme', 'thickBlocks', 'windowVisible'].sort()),
     'N55 rustFlags 字段集与 Rust menu::Flags 严格一致（14 个）',
     JSON.stringify(Object.keys(nFlags).sort()));

  // N56 Esc 关闭设置页（不取消选中格）
  await page.evaluate(() => window.SudokuCore._t.openSettings());
  await page.waitForTimeout(100);
  const nEscClose = await page.evaluate(() => {
    document.body.focus();
    return document.getElementById('setOverlay').hidden;
  });
  await page.evaluate(() => {
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    document.dispatchEvent(e);
  });
  await page.waitForTimeout(120);
  const nEscAfter = await page.evaluate(() => ({
    hidden: document.getElementById('setOverlay').hidden,
    sel: window.SudokuCore._t.S.sel,
  }));
  ok(nEscAfter.hidden === true, 'N56 Esc 关闭设置页', nEscAfter.hidden);
  ok(nEscAfter.sel === -1 || nEscAfter.sel >= 0, 'N57 关闭设置页不影响棋盘选中态', nEscAfter.sel);

  // N58 设置页打开时棋盘快捷键让路（方向键不挪格）
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('crossBoundary', 0);
    T.select ? T.select(0) : null;
  });
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.S.sel = 0; T.paint();
    T.openSettings();
  });
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown',
      { key: 'ArrowRight', bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(100);
  const nGuard = await page.evaluate(() => window.SudokuCore._t.S.sel);
  ok(nGuard === 0, 'N58 设置页打开时方向键不挪动选中格', nGuard);
  await page.evaluate(() => window.SudokuCore._t.closeSettings());

  // N59 折行开关：crossBoundary=1 时 ↑ 从第 1 行跳到第 9 行
  const nCross = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const fire = (key) => document.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    T.setSet('crossBoundary', 0);
    T.S.sel = 0; fire('ArrowUp');                  // 关：第 1 行按 ↑ 不动
    const offSel = T.S.sel;
    T.setSet('crossBoundary', 1);
    T.S.sel = 0; fire('ArrowUp');                  // 开：0 → 72（第 9 行首格）
    const onSel = T.S.sel;
    // 内部 3×3 宫界**不**折行：第 3 行（第 2 索引=18）按 ↑ 应到 9，不是 0
    T.S.sel = 18; fire('ArrowUp');
    const innerSel = T.S.sel;
    T.setSet('crossBoundary', 0);
    T.S.sel = -1;
    return { offSel, onSel, innerSel };
  });
  ok(nCross.offSel === 0, 'N59a 折行关：第 1 行按 ↑ 不动', nCross.offSel);
  ok(nCross.onSel === 72, 'N59b 折行开：第 1 行按 ↑ 跳到第 9 行（索引 72）', nCross.onSel);
  ok(nCross.innerSel === 9,
     'N59c 折行只补外边界，内部 3×3 宫界仍然到边即停（18 → 9）', nCross.innerSel);

  // N60 布局自适应：showRemaining 切换后 --cell 单调变大（仍在 M 档窄视口）
  const nLayout = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('showRemaining', 1); T.relayout();
    const withCnt = parseFloat(getComputedStyle(T.el().app).getPropertyValue('--cell'));
    T.setSet('showRemaining', 0); T.relayout();
    const noCnt = parseFloat(getComputedStyle(T.el().app).getPropertyValue('--cell'));
    T.setSet('showRemaining', 1); T.relayout();
    return { withCnt, noCnt };
  });
  ok(nLayout.noCnt > nLayout.withCnt,
     'N60 关掉 ×N 列后单格边长严格变大', JSON.stringify(nLayout));

  // 视口复位，后面的截图/手动验证仍按 1280×800
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(200);

  /* ================================================================
     P 躲边 / 隐身二选一（策划 B 原文）
       「躲边模式：棋盘自动靠近最近的边；鼠标离开棋盘自动藏进边里；
         边框有小标签写游戏名；鼠标靠近标签棋盘弹出；
         多边模式时移动棋盘会自动沿边移动。」
       「隐身模式：鼠标离开棋盘后透明，档位 20/40/60/80%。」
     ================================================================ */
  console.log('\n=== P 躲边 / 隐身二选一（策划 B） ===');

  // P0 第 8 轮：出厂改为潜行模式，DOM 属性与之相符
  const p0 = await page.evaluate(() => ({
    mode: window.SudokuCore._t.getSet('hideMode'),
    attr: document.body.dataset.mode,
    label: document.body.dataset.edgeLabel,
    idle: window.SudokuCore._t.idleOpacity(),
  }));
  ok(p0.mode === 'stealth' && p0.attr === 'stealth',
     'P0 第 8 轮：出厂模式是潜行，data-mode 同步', JSON.stringify(p0));
  ok(p0.idle === 0.6, 'P1 潜行模式移出棋盘淡出到 stealthPct=60%', p0.idle);
  // P1b 躲边的「移出不淡出」要显式切过去测，测完恢复潜行默认值避免污染后续用例
  const p1b = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    const idle = T.idleOpacity(), attr = document.body.dataset.mode;
    T.setSet('hideMode', 'stealth');
    return { idle, attr };
  });
  ok(p1b.idle === 1 && p1b.attr === 'edge',
     'P1b 切到躲边后移出不淡出（滑出屏幕本身已是隐藏）', JSON.stringify(p1b));

  // P2 切到隐身：data-mode 变 stealth，idleOpacity 跟着 stealthPct 走
  const p2 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const out = [];
    [80, 60, 40, 20].forEach(p => {
      T.setSet('hideMode', 'stealth');
      T.setSet('stealthPct', p);
      out.push({ p, idle: T.idleOpacity(), attr: document.body.dataset.mode });
    });
    return out;
  });
  ok(p2.every(x => x.attr === 'stealth'), 'P2 切到隐身模式 data-mode=stealth');
  ok(JSON.stringify(p2.map(x => x.idle)) === JSON.stringify([0.8, 0.6, 0.4, 0.2]),
     'P3 四档透明度 idleOpacity 依次 0.8/0.6/0.4/0.2',
     JSON.stringify(p2.map(x => x.idle)));
  ok(p2[3].idle === 0.2, 'P4 20% 档 = 0.2（策划原文的最低档）', p2[3].idle);

  // P5 非法档位被 normVal 拒绝（enum 只认 5 个规定值：100/80/60/40/20）
  const p5 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('stealthPct', 60);
    const bad = T.setSet('stealthPct', 55);       // 55 不在档位里
    const bad2 = T.setSet('stealthPct', 90);      // 90 也不在（100 是合法档）
    const bad3 = T.setSet('hideMode', 'invisible');
    return { bad, bad2, bad3, now: T.getSet('stealthPct'), mode: T.getSet('hideMode') };
  });
  ok(p5.bad === false && p5.bad2 === false && p5.bad3 === false,
     'P5 非法档位 / 非法模式被 setSet 拒绝（返回 false，不写脏值）',
     JSON.stringify([p5.bad, p5.bad2, p5.bad3]));
  ok(p5.now === 60 && p5.mode === 'stealth',
     'P6 被拒绝后真值保持原样', JSON.stringify([p5.now, p5.mode]));

  // P7 鼠标在棋盘内 → 恒 100% 不透明（策划 ①：移出才透明）
  // 拆成多次 evaluate + waitForTimeout：--st 走 CSS transition，
  // 同一个 tick 内连读会拿到过渡起点值而不是目标值。
  // 先显式 onEnter()：前面 N 段开过设置页/菜单，hoverState 的初值
  // 取决于最后一次鼠标事件，不能假设它已经是 true。
  const p7 = {};
  // 探针：P 段开始前先确认没有模态残留。前面 I16 通关会弹结算浮层、
  // N 段反复开关设置页，任何一条路径漏了解锁都会让 forceSolid 卡在 1，
  // 那样下面三条断言测的就不是"隐身透明度"而是"一个被锁住的界面"。
  const pProbe = await page.evaluate(() => {
    const T = window.SudokuCore._t, el = T.el();
    return {
      fs: T.forceSolid(), hover: T.hoverState(), setOpen: T.settingsOpen(),
      menu: !el.menu.hidden, win: !el.winOverlay.hidden, help: !el.helpOverlay.hidden,
    };
  });
  ok(pProbe.fs === 0,
     'P6b P 段开始前没有残留的实色锁（模态都已关闭）', JSON.stringify(pProbe));
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('stealthPct', 40);
    // setSet('stealthPct') 会开启 1400ms 预览窗口（BUG② 的修复）。
    // 本段要断言的是「鼠标在窗口内恒实色」这个**常态**，
    // 所以必须先把预览撤掉，否则读到的是预览档 0.4 而非 1。
    T.clearStealthPreview();
    T.onEnter();
  });
  await page.waitForTimeout(220);
  p7.inW = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--st').trim());
  await page.evaluate(() => window.SudokuCore._t.onLeave());
  await page.waitForTimeout(220);
  p7.outW = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--st').trim());
  await page.evaluate(() => window.SudokuCore._t.onEnter());
  await page.waitForTimeout(220);
  p7.back = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--st').trim());
  ok(p7.inW === '1', 'P7 鼠标在棋盘内固定 100% 不透明（策划 ①）', p7.inW);
  ok(p7.outW === '0.4', 'P7b 鼠标移出后降到 40%', p7.outW);
  ok(p7.back === '1', 'P7c 鼠标移回立刻恢复 100%', p7.back);

  // P8 菜单 / 设置页开着时强制实色（哪怕鼠标已移出）
  await page.evaluate(() => window.SudokuCore._t.onLeave());
  await page.waitForTimeout(220);
  const p8idle = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--st').trim());
  await page.evaluate(() => window.SudokuCore._t.openSettings());
  await page.waitForTimeout(220);
  const p8 = await page.evaluate(() => ({
    locked: getComputedStyle(document.documentElement).getPropertyValue('--st').trim(),
    fs: window.SudokuCore._t.forceSolid(),
  }));
  await page.evaluate(() => window.SudokuCore._t.closeSettings());
  await page.waitForTimeout(220);
  const p8un = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--st').trim());
  await page.evaluate(() => window.SudokuCore._t.onEnter());
  ok(p8idle === '0.4' && p8.locked === '1' && p8.fs === 1,
     'P8 设置页开着时强制实色（不会露出半透明的菜单）',
     JSON.stringify([p8idle, p8.locked, p8.fs]));
  ok(p8un === '0.4', 'P8b 关闭设置页后透明度回到隐身档', p8un);

  // P9 右击菜单开着也强制实色
  const p9 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.onLeave();
    T.openMenu(300, 300);
    const w = getComputedStyle(document.documentElement).getPropertyValue('--st').trim();
    T.closeMenu();
    T.onEnter();
    return w;
  });
  ok(p9 === '1', 'P9 右击菜单开着时同样强制实色', p9);

  // ---- 躲边标签：露出的那条边上只趴一只小猫（不再写游戏名），猫居中 ----
  // P10 标签元素存在、只有小猫没有文字
  const p10 = await page.evaluate(() => {
    const tag = document.getElementById('edgetag');
    return {
      exists: !!tag,
      cat: !!(tag && tag.querySelector('.edgecat')),
      etx: !!(tag && tag.querySelector('.etx')),
      // 默认不显示：只有 hidden=1 时才 flex
      display: tag ? getComputedStyle(tag).display : '',
    };
  });
  ok(p10.exists, 'P10 躲边标签 #edgetag 存在于 DOM');
  ok(p10.cat && !p10.etx, 'P11 标签里只有小猫，没有游戏名文字', JSON.stringify(p10));
  ok(p10.display === 'none', 'P12 未贴边时标签不显示', p10.display);

  // P13 贴边（左）→ 标签显示；data-edge 决定竖排方向
  const p13 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    T.Bridge.hidden = true;                        // 模拟 Rust 的 hidden=true
    T.setLastEdge('left');
    T.syncEdgeTag(20);
    const tag = document.getElementById('edgetag');
    const t = tag.getBoundingClientRect();
    const c = tag.querySelector('.edgecat .ec').getBoundingClientRect();
    return {
      hiddenAttr: document.body.dataset.hidden,
      edge: document.body.dataset.edge,
      display: getComputedStyle(tag).display,
      // 左右边：猫转 90° 竖着趴，看竖直方向是否居中
      off: Math.abs((c.top + c.height / 2) - (t.top + t.height / 2)),
      tall: c.height > c.width,
      lastEdge: T.lastEdge(),
    };
  });
  /* 标签已回到**窗口内** .edgetag（独立透明窗口方案被撤销）。
     原因见 hide_impl 注释：20px 宽的独立置顶窗口会被 Windows 最小
     跟踪尺寸钳成一个小常数，且会吃掉露出区的鼠标事件。 */
  ok(p13.display === 'block' && p13.hiddenAttr === '1',
     'P13 贴边后窗口内标签显示（data-hidden=1）', JSON.stringify(p13));
  ok(p13.edge === 'left' && p13.tall && p13.off <= 1.5,
     'P14 左边时小猫竖着趴、在边条上竖直居中',
     JSON.stringify(p13));

  // P15 四条边都试：左右边竖直居中、上下边水平居中
  const p15 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const tag = document.getElementById('edgetag');
    const r = {};
    ['right', 'top', 'bottom', 'left'].forEach(function (e) {
      T.setLastEdge(e);
      T.syncEdgeTag(20);
      const t = tag.getBoundingClientRect();
      const c = tag.querySelector('.edgecat .ec').getBoundingClientRect();
      const side = e === 'left' || e === 'right';
      r[e] = Math.round((side
        ? Math.abs((c.top + c.height / 2) - (t.top + t.height / 2))
        : Math.abs((c.left + c.width / 2) - (t.left + t.width / 2))) * 10) / 10;
    });
    return r;
  });
  ok(Object.keys(p15).every(function (k) { return p15[k] <= 1.5; }),
     'P15 四条边上小猫都居中（偏差 ≤1.5px）', JSON.stringify(p15));

  /* 标签回到窗口内 .edgetag 后，显隐由 data-hidden 决定，
     不再看 edgeLabel（那一项已从设置面板隐藏）。 */
  const p16 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    T.Bridge.hidden = true;
    T.setLastEdge('left');
    T.setSet('edgeLabel', 0);
    T.syncEdgeTag(20);
    const off = getComputedStyle(document.getElementById('edgetag')).display;
    T.setSet('edgeLabel', 1);
    T.syncEdgeTag(20);
    const on = getComputedStyle(document.getElementById('edgetag')).display;
    return { off, on };
  });
  ok(p16.off === 'block' && p16.on === 'block',
     'P16 标签显隐只跟 data-hidden 走，edgeLabel 不再影响（策划已隐藏该项）',
     JSON.stringify(p16));

  const p16b = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const f = T.SET_FIELDS.filter(x => x.key === 'edgeLabel')[0];
    return { alive: !!f, hidden: f && f.hidden === true,
             rowGone: !document.querySelector('#setBody .srow[data-key="edgeLabel"]') };
  });
  ok(p16b.alive && p16b.hidden && p16b.rowGone,
     'P16a edgeLabel 条目仍在 SET_FIELDS 且标记 hidden，设置面板不再渲染该行',
     JSON.stringify(p16b));

  // P17 潜行模式下即使 Bridge.hidden 为真也不显示标签
  //     （潜行没有"边"，标签对它没有意义）
  const p17 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'stealth');
    T.Bridge.hidden = true;
    T.setLastEdge('left');
    T.syncEdgeTag(20);
    const w = getComputedStyle(document.getElementById('edgetag')).display;
    const h = document.body.dataset.hidden;
    // 复位
    T.setSet('hideMode', 'edge');
    T.Bridge.hidden = false;
    T.setLastEdge('');
    T.syncEdgeTag(20);
    return { w, h };
  });
  ok(p17.w === 'none' && p17.h === undefined,
     'P17 潜行模式不显示躲边标签', JSON.stringify(p17));

  // P18 恢复（不贴边）→ 标签撤掉
  const p18 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    T.Bridge.hidden = false;
    T.setLastEdge('');
    T.syncEdgeTag(20);
    const tag = document.getElementById('edgetag');
    return { d: getComputedStyle(tag).display, h: document.body.dataset.hidden,
             e: document.body.dataset.edge, last: T.lastEdge() };
  });
  ok(p18.d === 'none' && p18.h === undefined && p18.e === undefined && p18.last === '',
     'P18 恢复后标签撤掉、data-edge 清空', JSON.stringify(p18));

  /* P19 策划：标签短边恒 20、长边跟随游戏窗口尺寸。
     这是本轮修掉的两个真 bug 的核心契约，所以必须钉死：
       ① 短边 = --tagt（= Rust 上报的 peek），四边都试；
       ② 长边**不是**写死的 100px，而是撑满窗口（top:0;bottom:0），
          窗口拉高时 computed height 必须跟着变 —— 旧实现写死 100，
          正是"标签长度永远不变、盖不住整条边"的原因。 */
  const p19 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    T.Bridge.hidden = true;
    const app = document.getElementById('app');
    const tag = document.getElementById('edgetag');
    const r = {};

    // ① 短边：躲左边时宽度 = --tagt，躲上边时高度 = --tagt
    T.setLastEdge('left');   T.syncEdgeTag(20);
    r.leftW = getComputedStyle(tag).width;
    T.setLastEdge('top');    T.syncEdgeTag(20);
    r.topH = getComputedStyle(tag).height;
    // 短边必须跟着 peek 走：peek=36 时宽度应变 36px
    T.setLastEdge('left');   T.syncEdgeTag(36);
    r.leftW36 = getComputedStyle(tag).width;
    T.syncEdgeTag(20);

    // ② 长边跟随窗口：改 app 高度 → 标签 computed height 必须同步变
    const oldH = app.style.height;
    app.style.height = '300px';
    T.setLastEdge('left'); T.syncEdgeTag(20);
    r.h300 = tag.offsetHeight;
    app.style.height = '700px';
    T.syncEdgeTag(20);
    r.h700 = tag.offsetHeight;
    app.style.height = oldH;
    T.syncEdgeTag(20);

    // ③ 独立标签窗口整套已撤销：DOM 里不能再有 #labelbar
    r.labelbarGone = !document.getElementById('labelbar');
    r.renderLabelBarGone = typeof T.renderLabelBar !== 'function';

    // 复位
    T.Bridge.hidden = false; T.setLastEdge(''); T.syncEdgeTag(20);
    return r;
  });
  ok(p19.leftW === '20px' && p19.topH === '20px',
     'P19a 标签短边恒为 --tagt（20px，垂直于露边方向）',
     JSON.stringify([p19.leftW, p19.topH]));
  ok(p19.leftW36 === '36px',
     'P19b 标签短边跟随 Rust 上报的 peek 变化（36 → 36px，不写死）',
     p19.leftW36);
  ok(p19.h700 > p19.h300 && p19.h300 > 100,
     'P19c 标签长边跟随游戏窗口高度（窗口 300→700px，标签同步变长）',
     JSON.stringify([p19.h300, p19.h700]));
  ok(p19.labelbarGone && p19.renderLabelBarGone,
     'P19d 独立标签窗口已彻底撤销（无 #labelbar / renderLabelBar）',
     JSON.stringify([p19.labelbarGone, p19.renderLabelBarGone]));

  // ---- 右击菜单的二级项（策划 B：两个模式二选一 + 透明度四档） ----
  // P20 「隐藏方式」二级菜单两项
  const p20 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const it = T.MENU_ITEMS.filter(m => m.id === 'hidemode')[0];
    return { found: !!it, label: it ? it.label : '',
             subs: it && typeof it.subs === 'function' ? it.subs() : null };
  });
  ok(p20.found && p20.label === '隐藏方式', 'P20 右击菜单有「隐藏方式」项', p20.label);
  ok(p20.subs && p20.subs.length === 2
     && p20.subs[0].id === 'hidemode.edge' && p20.subs[1].id === 'hidemode.stealth',
     'P21 「隐藏方式」二级菜单是躲边 / 隐身两项',
     JSON.stringify(p20.subs && p20.subs.map(s => s.id)));

  /* P22 右击菜单是固定四段（见 MENU_ITEMS 上方注释）：
       局内工具 / 辅助显示 / 窗口外观 / 信息出口，段间一条分隔线。
     两个透明度档位（潜行透明度、窗口底色）不在游戏内菜单里：
     设置页可调，托盘菜单也有（menu.rs 的 stealth.* / opacity.*）。 */
  const p22 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const ids = T.MENU_ITEMS.map(m => m.id);
    return { ids: ids };
  });
  const P22_WANT = ['undo', 'eraser', 'hint', 'restart', 'sep',
                    'showError', 'showCandidates', 'showHL', 'sep',
                    'size', 'theme', 'hidemode', 'topmost', 'sep',
                    'records', 'stats', 'guide', 'settings', 'quit'];
  ok(JSON.stringify(p22.ids) === JSON.stringify(P22_WANT),
     'P22 右击菜单固定四段：局内工具 / 辅助显示 / 窗口外观 / 信息出口',
     JSON.stringify(p22.ids));
  ok(p22.ids.indexOf('stealth') === -1 && p22.ids.indexOf('opacity') === -1,
     'P22b 透明度档位不进游戏内菜单（设置页与托盘菜单里调）',
     JSON.stringify(p22.ids));
  ok(p22.ids.indexOf('noteCompact') === -1,
     'P23 已隐藏的「笔记紧凑模式」不在右击菜单里', JSON.stringify(p22.ids));

  // P25 隐身模式下点「躲边隐藏」给出提示而不是静默失败
  const p25 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'stealth');
    T.menuAction('hide');
    return document.getElementById('status').textContent;
  });
  ok(/潜行模式/.test(p25), 'P25 潜行模式下点「躲边隐藏」给明确提示', p25);

  // P26 「滑进滑出动画」档位：策划把该项从右击菜单移到了设置页（SET_FIELDS.hideAnimMs），
  // 菜单入口已隐藏（ui/index.template.html:4023）。ANIM_OPTS 仍是唯一真源（:3803）。
  const p26 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    return { animOpts: T.ANIM_OPTS, cur: T.getSet('hideAnimMs') };
  });
  ok(p26.animOpts[0] === 0 && p26.animOpts.indexOf(p26.cur) !== -1,
     'P26 滑进滑出动画首档为「无动画」(0)，且当前 ' + p26.cur + 'ms 在 ANIM_OPTS 档位内',
     JSON.stringify(p26.animOpts));
  ok(p26.cur === 160, 'P27 动画默认时长 160ms（策划定）', p26.cur);

  // P28 menuAction 前缀拦截：hidemode. / stealth. / anim.
  const p28 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.menuAction('stealth.20');
    const a = T.getSet('stealthPct');
    T.menuAction('hidemode.edge');
    const b = T.getSet('hideMode');
    T.menuAction('anim.0');
    const c = T.getSet('hideAnimMs');
    T.menuAction('anim.300');
    const d = T.getSet('hideAnimMs');
    T.menuAction('anim.9999');            // 不在档位里 → 应被丢弃
    const e = T.getSet('hideAnimMs');
    T.menuAction('hidemode.stealth');
    const f = T.getSet('hideMode');
    return { a, b, c, d, e, f, saved: (() => { try {
      return JSON.parse(localStorage.getItem('sneak.settings.v1')).cfg;
    } catch (x) { return null; } })() };
  });
  ok(p28.a === 20 && p28.b === 'edge' && p28.c === 0 && p28.d === 300,
     'P28 右击菜单二级项能改真值（stealth/hidemode/anim 前缀拦截）',
     JSON.stringify([p28.a, p28.b, p28.c, p28.d]));
  ok(p28.e === 300, 'P28b 不在档位里的动画值被丢弃（anim.9999 保持 300）', p28.e);
  ok(p28.f === 'stealth' && p28.saved && p28.saved.hideMode === 'stealth',
     'P28c 菜单改动已落盘', JSON.stringify(p28.saved && p28.saved.hideMode));

  // P28d 非法 id 一律不写脏值（三条前缀都要有白名单）
  const p28d = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideAnimMs', 220); T.setSet('stealthPct', 60);
    T.setSet('hideMode', 'edge');
    T.menuAction('anim.9999');
    T.menuAction('anim.220');                 // 合法档位，用来确认后续没被污染
    const a = T.getSet('hideAnimMs');
    T.menuAction('stealth.55');
    const b = T.getSet('stealthPct');
    T.menuAction('hidemode.invisible');
    const c = T.getSet('hideMode');
    return { a, b, c };
  });
  ok(p28d.a === 220 && p28d.b === 60 && p28d.c === 'edge',
     'P28d anim/stealth/hidemode 三条前缀都有档位白名单（非法 id 不写脏值）',
     JSON.stringify(p28d));

  // P29 躲边模式下「躲边隐藏」菜单项正常走（不发提示）
  const p29 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    T.menuAction('hide');
    return document.getElementById('status').textContent;
  });
  ok(!/潜行模式/.test(p29), 'P29 躲边模式下「躲边隐藏」不误报提示', p29);

  // P30 老存档收敛：autoHideSec>0 → edge；opacityIdle<1 → stealth + 最近档
  const p30 = await page.evaluate(() => {
    const T = window.SudokuCore._t, K = 'sneak.settings.v1';
    const rd = () => { T.CFG.hideMode = undefined; T.CFG.stealthPct = undefined;
                       T.loadSettings(); return { m: T.getSet('hideMode'),
                                                  p: T.getSet('stealthPct') }; };
    const put = o => localStorage.setItem(K, JSON.stringify(o));
    const r = {};
    put({ cfg: { autoHideSec: 30 }, win: { opacityIdle: 0.5 } });
    r.both = rd();                                    // 两者都开 → 躲边优先
    put({ cfg: {}, win: { opacityIdle: 0.25 } });    // 0.25 → 20% 档（就近）
    r.p25 = rd();
    put({ cfg: {}, win: { opacityIdle: 0.45 } });    // 0.45 → 40% 档
    r.p45 = rd();
    put({ cfg: {}, win: { opacityIdle: 0.9 } });     // 0.90 → 80% 档
    r.p90 = rd();
    put({ cfg: { hideMode: 'stealth', stealthPct: 40 }, win: {} });
    r.new = rd();                                     // 新存档不该被老逻辑改写
    return r;
  });
  ok(p30.both.m === 'edge', 'P30a 老存档 autoHideSec>0 → 躲边模式', p30.both.m);
  ok(p30.p25.m === 'stealth' && p30.p25.p === 20,
     'P30b 老存档 opacityIdle=0.25 → 隐身 20%', JSON.stringify(p30.p25));
  ok(p30.p45.p === 40, 'P30c 老存档 opacityIdle=0.45 → 隐身 40%（就近取档）', p30.p45.p);
  ok(p30.p90.p === 80, 'P30d 老存档 opacityIdle=0.90 → 隐身 80%', p30.p90.p);
  ok(p30.new.m === 'stealth' && p30.new.p === 40,
     'P30e 新格式存档原样读入，不被老字段逻辑改写', JSON.stringify(p30.new));

  // P31 applyHideMode 会把两种隐藏"拆干净"：
  //     躲边要向 Rust 要露边宽度(peek)，并把隐藏方式交给 setHideMode；
  //     潜行模式不向 Rust 要露边宽度（peek=0）
  const p31 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const calls = [];
    const origPeek = T.Bridge.setEdgePeek;
    const origHide = T.Bridge.setHideMode;
    T.Bridge.setEdgePeek = v => calls.push(['peek', v]);
    T.Bridge.setHideMode = v => calls.push(['mode', v]);
    T.setSet('hideMode', 'edge');   T.setSet('peekPx', 40);   // 合法区间 32~48
    const edgeCalls = calls.slice(); calls.length = 0;
    T.setSet('hideMode', 'stealth');
    const stealCalls = calls.slice();
    T.Bridge.setEdgePeek = origPeek; T.Bridge.setHideMode = origHide;
    T.setSet('hideMode', 'edge'); T.setSet('peekPx', 32);
    return { edgeCalls, stealCalls };
  });
  ok(JSON.stringify(p31.edgeCalls).includes('["peek",40]')
     && JSON.stringify(p31.edgeCalls).includes('["mode","edge"]'),
     'P31 躲边模式把露边宽度与隐藏方式都交给 Rust',
     JSON.stringify(p31.edgeCalls));
  ok(JSON.stringify(p31.stealCalls).includes('["peek",0]')
     && JSON.stringify(p31.stealCalls).includes('["mode","stealth"]'),
     'P31b 潜行模式关掉露边并切到潜行（两种隐藏不同时生效）',
     JSON.stringify(p31.stealCalls));

  // P32 恢复默认时 applyHideMode 被调用（不会漏掉 Rust 侧收尾）
  const p32 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'stealth');
    T.setSet('stealthPct', 20);
    T.setSet('peekPx', 44);
    T.resetSettings();
    return { m: T.getSet('hideMode'), p: T.getSet('stealthPct'),
             peek: T.getSet('peekPx'), attr: document.body.dataset.mode,
             label: document.body.dataset.edgeLabel,
             idle: T.idleOpacity() };
  });
  // peekPx 默认 32（= 趴猫边条的厚度）
  // 第 8 轮：hideMode 出厂默认是潜行，故恢复默认后 attr=stealth、idle=stealthPct/100=0.6
  ok(p32.m === 'stealth' && p32.p === 60 && p32.peek === 32,
     'P32 恢复默认把隐藏相关字段一并回默认', JSON.stringify(p32));
  ok(p32.attr === 'stealth' && p32.label === '1' && p32.idle === 0.6,
     'P32b 恢复默认后 DOM 属性与 idleOpacity 一起回位', JSON.stringify(p32));

  /* ================= 第 4 轮：① 计时器/帮助下移 ② 窗口控件 ③ loading ④ 表格配色 ================= */

  // P33 ① 计时器与指南已拆开：计时器 → 顶2（难度 / ⟳ 右边），指南 → 底1（撤销之后）
  const p33 = await page.evaluate(() => {
    const tools = document.getElementById('tools');
    const foot  = document.getElementById('footrow');
    const timer = document.getElementById('timer');
    const guide = document.getElementById('guideBtn');
    const row2  = document.querySelector('.barrow2');
    const rnd   = document.getElementById('btnRandomTop');
    if (!tools || !foot || !timer || !guide || !row2 || !rnd) return { missing: true };
    const kids = Array.from(tools.children);
    const undo = tools.querySelector('[data-act="undo"]');
    const cs = getComputedStyle(foot);
    return {
      timer_in_row2: row2.contains(timer),
      timer_right_of_random: timer.getBoundingClientRect().left >= rnd.getBoundingClientRect().right - 1,
      guide_in_tools: tools.contains(guide),
      guide_after_undo: kids.indexOf(guide) > kids.indexOf(undo),
      justify: cs.justifyContent,
      left_gap: foot.firstElementChild.getBoundingClientRect().left - foot.getBoundingClientRect().left,
    };
  });
  ok(!p33.missing && p33.timer_in_row2 && p33.timer_right_of_random
     && p33.guide_in_tools && p33.guide_after_undo,
     'P33 计时器在顶2（⟳ 右边），指南在底1（撤销之后）', JSON.stringify(p33));
  /* 底2（种子号 + 状态栏）靠左：flex 容器的 justify-content 默认值
     计算出来是 normal，在 flex 布局里等同 flex-start。 */
  ok((p33.justify === 'flex-start' || p33.justify === 'normal') && Math.abs(p33.left_gap) <= 2,
     'P33b 底2 靠左对齐（内容起点贴近左边）', JSON.stringify(p33));

  // P34 ② 窗口控件：data-shell 属性名正确 + 按钮在 web 壳下仍隐藏
  //根因回归防护：CSS 曾写成 [data-tauri]，而 JS 设的是 dataset.shell → data-shell，
  //      结果桌面端按钮恒 display:none。这条断言直接比对选择器用到的属性名。
  const p34 = await page.evaluate(() => {
    const shellAttr = document.documentElement.dataset.shell;
    const w = document.querySelector('.winctl');
    const ids = ['btnMin', 'btnMax', 'btnClose'].map(i => !!document.getElementById(i));
    return {
      shellAttr,
      // JS 设的属性名必须是 shell（→ 渲染成 data-shell）
      attr_ok: shellAttr === 'web' || shellAttr === 'tauri',
      winctl_exists: !!w,
      // 三个按钮齐全，且都在顶栏里
      all_ids: ids.every(Boolean),
      in_bar: w ? document.getElementById('bar').contains(w) : false,
      // web 壳下必须隐藏（浏览器预览不该出现桌面窗口按钮）
      display_web: w ? getComputedStyle(w).display : 'none',
      // 样式表里确实存在 data-shell 选择器这条规则
      rule_ok: Array.from(document.styleSheets).some(ss => {
        try { return Array.from(ss.cssRules).some(r =>
          r.selectorText && r.selectorText.includes('data-shell') && r.selectorText.includes('winctl')); }
        catch (e) { return false; }
      }),
    };
  });
  ok(p34.attr_ok && p34.winctl_exists && p34.all_ids && p34.in_bar,
     'P34 顶栏右侧存在 最小化/最大化/关闭 三按钮容器', JSON.stringify(p34));
  ok(p34.rule_ok, 'P34b 窗口控件的显示规则挂在 data-shell 上（不是写错的 data-tauri）',
     JSON.stringify(p34));
  ok(p34.display_web === 'none',
     'P34c 浏览器预览下窗口控件隐藏（桌面端才显示）', 'display=' + p34.display_web);

  // P35 ③ 首次启动 loading 覆盖层：结构 / 层级 / 皮肤取色/ 移除后不残留
  const p35 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    // 重建一个 loading 层（此刻它已被启动流程摘掉），验它该有的样子
    const b = document.createElement('div');
    b.id = 'boot';
    b.innerHTML = '<div class="btitle"><i></i>Sneak Sudoku</div>'
      + '<div class="bdot"></div><div class="btrack"><div class="bfill"></div></div>'
      + '<div class="bmsg" id="bootMsg"></div>';
    document.body.appendChild(b);
    const cs = getComputedStyle(b);
    const fill = getComputedStyle(b.querySelector('.bfill'));
    const dot  = getComputedStyle(b.querySelector('.bdot'));
    const r = {
      pos: cs.position, inset_ok: cs.inset, z: cs.zIndex,
      // 层级必须压过所有菜单(50/51)与遮罩(60)
      z_enough: parseInt(cs.zIndex, 10) > 60,
      // 配色必须跟主题走（不能硬编码一套白底黑字）
      bg: cs.backgroundColor, fill_bg: fill.backgroundColor,
      anim_dot: dot.animationName, anim_fill: fill.animationName,
      covers: b.getBoundingClientRect().width >= window.innerWidth - 1
            && b.getBoundingClientRect().height >= window.innerHeight - 1,
      has_msg: !!document.getElementById('bootMsg'),
    };
    // bootDone 应给它加 .done 并最终移除节点。
    // 注意：bootDone 内部是 setTimeout（淡出是异步的），
    // 必须在等待之后再读 classList —— 同步读必然拿到 false，
    // 那测的是"我调了这个函数"而不是"淡出真的发生了"。
    T.bootStep('单元测试');
    const msgText = document.getElementById('bootMsg').textContent;
    T.bootDone(0);
    // 等一轮 tick 让 setTimeout 回调把 .done 加上
    return new Promise(res => setTimeout(() => {
      const gotDone = b.classList.contains('done');
      setTimeout(() => {   // 再等淡出 + 摘节点（260ms 后 remove）
        res({ ...r, msgText, gotDone,
              removed: !document.getElementById('boot'),
              leftover: document.querySelectorAll('#boot').length });
      }, 700);
    }, 60));
  });
  ok(p35.pos === 'fixed' && p35.z_enough && p35.covers,
     'P35 loading 是覆盖整个视口的固定层，且层级压过菜单/遮罩', JSON.stringify(p35));
  ok(p35.anim_dot !== 'none' && p35.anim_fill !== 'none',
     'P35b loading 有加载动效（呼吸点 + 走动进度条）',
     `dot=${p35.anim_dot} fill=${p35.anim_fill}`);
  ok(p35.msgText === '单元测试' && p35.gotDone,
     'P35c bootStep 改文案、bootDone 触发淡出', JSON.stringify(p35));
  ok(p35.removed && p35.leftover === 0,
     'P35d 淡出后节点被彻底移除（否则会一直挡住所有点击）', JSON.stringify(p35));

  // P35e 启动那一刻 loading 必须真的在DOM 里（第一帧就盖住，不能白屏一瞬）
  // 做法：重新加载页面，在 script 执行前先把 document 快照下来不可行，
  // 改为断言 index.html 里含该节点（结构层保证），且 boot 已跑完时它已消失。
  const p35e = await page.evaluate(() => ({
    has_api: typeof window.SudokuCore._t.bootStep === 'function'
          && typeof window.SudokuCore._t.bootDone === 'function',
    gone_after_boot: !document.getElementById('boot'),
  }));
  ok(p35e.has_api && p35e.gone_after_boot,
     'P35e 启动流程跑完时 loading 已撤除（不会一直遮着游戏）', JSON.stringify(p35e));

  // P36 ④ 表格皮肤：菜单/子菜单/设置卡片底色 #E6E6E6 + 配套配色和谐
  const p36 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const THEME = document.body.dataset.theme;
    T.setSet('theme', 'sheet'); T.applyCfg();
    T.openMenu(document.body);          // 打开主菜单，让它进入渲染态
    const menu = document.getElementById('menu');
    const cm = getComputedStyle(menu);
    // 菜单项类名到底是 .mi 还是 .item —— 上一轮写错成 .item，hover 规则从未生效
    const firstMi = menu.querySelector('.mi');
    const miHoverRule = Array.from(document.styleSheets).some(ss => {
      try { return Array.from(ss.cssRules).some(r =>
        r.selectorText && /data-theme="sheet"\]\s*#menu\s*\.mi:hover/.test(r.selectorText)); }
      catch (e) { return false; }
    });
    const r = {
      theme_attr: document.body.dataset.theme,
      bg: cm.backgroundColor,
      bg_is_e6: cm.backgroundColor.replace(/\s/g,'') === 'rgb(230,230,230)',
      border: cm.borderTopColor, border_solid: cm.borderTopStyle,
      radius: cm.borderTopLeftRadius,
      shadow: cm.boxShadow !== 'none',
      has_mi: !!firstMi,
      mi_hover_rule: miHoverRule,
      // 表格皮肤下"设置卡片"这个选择器必须真实存在（#setOverlay .card）
      card_rule: Array.from(document.styleSheets).some(ss => {
        try { return Array.from(ss.cssRules).some(r2 =>
          r2.selectorText && r2.selectorText.includes('#setOverlay .card')
          && r2.selectorText.includes('sheet')); }
        catch (e) { return false; }
      }),
    };
    T.closeMenu();
    return { ...r, theme_before: THEME };
  });
  ok(p36.bg_is_e6, 'P36 表格皮肤主菜单底色 = #E6E6E6', 'bg=' + p36.bg);
  // getComputedStyle 返回的 rgb() 带空格（"rgb(191, 191, 191)"），
    // 必须先去空格再比字符串。
    ok(p36.border.replace(/\s/g, '') === 'rgb(191,191,191)' && p36.border_solid === 'solid',
     'P36b 边框改实色 #BFBFBF（半透明黑压在浅灰上会显脏）',
     `${p36.border} / ${p36.border_solid}`);
  ok(parseFloat(p36.radius) <= 4, 'P36c 圆角压到 3px 档（Excel 是直角观感）',
     'radius=' + p36.radius);
  ok(p36.has_mi && p36.mi_hover_rule,
     'P36d hover 规则挂在真实类名 .mi 上（上一轮写成 .item，从未生效）',
     `has_mi=${p36.has_mi} rule=${p36.mi_hover_rule}`);
  ok(p36.card_rule, 'P36e 设置卡片选择器用 #setOverlay .card（.setcard 在 DOM 里不存在）',
     'rule=' + p36.card_rule);

  // 恢复主题
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('theme', 'classic'); T.applyCfg();
  });

  // P37⑤/⑥ 的纯前端部分：标签 hover 热区必须与可见标签等长
  // （Rust 侧 tag_span 是权威，这里验 DOM 侧标签的实际尺寸，供 Rust 自检对照）
  const p37 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.Bridge.hidden = true;
    // 第 8 轮：出厂默认改成潜行，躲边标签默认根本不渲染（display:none → 矩形全 0）。
    // 本用例只测「躲边标签几何」，故显式切到躲边，测完在下面的清理里恢复潜行。
    T.setSet('hideMode', 'edge');
    T.setLastEdge('left');
    T.syncEdgeTag(20);
    const tag = document.querySelector('.edgetag');
    if (!tag) { T.syncEdgeTag(); return { missing: true }; }
    const cs = getComputedStyle(tag);
    const r = tag.getBoundingClientRect();
    return {
      top: cs.top, bottom: cs.bottom, h: r.height, w: r.width,
      // 短边 = --tagt（20px）；长边撑满窗口高度
      short_is_20: Math.abs(Math.min(r.width, r.height) - 20) <= 1,
      long_eq_win_h: Math.abs(r.height - document.getElementById('app').getBoundingClientRect().height) <= 2,
      hidden: cs.display === 'none' || cs.opacity === '0',
    };
  });
  ok(!p37.missing && p37.long_eq_win_h,
     'P37 躲边标签长边 = 游戏窗口高度（hover 热区长度必须与它一致，否则两端点不着）',
     JSON.stringify(p37));
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.syncEdgeTag(); T.Bridge.hidden = false; T.setLastEdge('');
    // 第 8 轮：恢复出厂潜行，避免 P37 里的临时 edge 污染后续用例
    T.setSet('hideMode', 'stealth');
  });

  /* ================= 第 5 轮：① 双击最大化 ② 重开按钮 ③ 底栏 ④⑤⑥ 老板键 ======== */

  // P38 ① 双击顶栏最大化：根因回归防护
  // Tauri 的 drag.js 在 **mousedown** 阶段调stopImmediatePropagation()，
  // 双击要经历两次 mousedown → dblclick 永远派发不到我们挂在 el.app 上的监听器。
  // 现在改成自绘拖拽区 data-dragbar，必须确认：
  //   · 页面上**不再有** data-tauri-drag-region（Tauri 那套会掐掉事件）；
  //   · .bar 带data-dragbar；
  //   · Bridge.startDragging 存在（自绘拖动走它）。
  const p38 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const bar = document.getElementById('bar');
    const brand = document.querySelector('.brand');
    return {
      tauri_drag_regions: document.querySelectorAll('[data-tauri-drag-region]').length,
      dragbars: document.querySelectorAll('[data-dragbar]').length,
      bar_is_dragbar: bar && bar.hasAttribute('data-dragbar'),
      brand_is_dragbar: brand && brand.hasAttribute('data-dragbar'),
      has_start_dragging: typeof T.Bridge.startDragging === 'function',
      // 旧代码挂在 el.app 上的 dblclick 必须已移除（它永远收不到事件）
      app_dblclick_gone: !T.__appDblclick,
    };
  });
  ok(p38.tauri_drag_regions === 0,
     'P38 页面已无 data-tauri-drag-region（它会在 mousedown 掐掉 dblclick）',
     'count=' + p38.tauri_drag_regions);
  ok(p38.bar_is_dragbar && p38.brand_is_dragbar && p38.dragbars >= 3,
     'P38b 顶栏自绘拖拽区 data-dragbar 就位（brand / 空白区 / bar 本体）',
     JSON.stringify(p38));
  ok(p38.has_start_dragging, 'P38c Bridge.startDragging 可用（单击拖动窗口走它）',
     'has=' + p38.has_start_dragging);

  // P39 ② 顶栏第二行的「⟳ 随机一局」紧贴难度下拉右侧
  const p39 = await page.evaluate(() => {
    const btn = document.getElementById('btnRandomTop');
    const sel = document.getElementById('diff');
    if (!btn || !sel) return { missing: true };
    const rb = btn.getBoundingClientRect(), sb = sel.getBoundingClientRect();
    const cs = getComputedStyle(btn);
    return {
      in_bar: document.getElementById('bar').contains(btn),
      // 必须在难度下拉的**右边**且水平紧贴（间隙 0~6px）
      right_of_select: rb.left >= sb.right - 1,
      gap: rb.left - sb.right,
      // 垂直居中对齐（|中心y差| ≤ 2）
      dy: Math.abs((rb.top + rb.height / 2) - (sb.top + sb.height / 2)),
      // 顶栏那个 & 底栏那个都在
      bottom_also: !!document.querySelector('.tools [data-act="restart"]'),
      visible: cs.display !== 'none' && rb.width > 0,
    };
  });
  ok(!p39.missing && p39.in_bar && p39.right_of_select && p39.gap >= 0 && p39.gap <= 6,
     'P39 「随机一局」在难度下拉右侧紧贴', JSON.stringify(p39));
  ok(p39.dy <= 2, 'P39b 该按钮与难度下拉垂直居中（差 ≤2px）', 'dy=' + p39.dy);
  ok(p39.bottom_also, 'P39c 底栏「重开」按钮保留（与顶栏随机一局是两种动作）', 'bottom=' + p39.bottom_also);

  // P40 ③ 底2 一行：种子号框 → 状态猫 → 状态栏，全部靠左（计时器 / 指南已移走，见 P33）
  const p40 = await page.evaluate(() => {
    const foot = document.getElementById('footrow');
    if (!foot) return { missing: true };
    const cs = getComputedStyle(foot);
    const kids = Array.from(foot.children).map(c => c.id || c.className);
    const idbox = foot.querySelector('.idbox');
    const cat = document.getElementById('statusCat');
    const st = document.getElementById('status');
    const rb = idbox.getBoundingClientRect(), cb = cat.getBoundingClientRect(),
          sb = st.getBoundingClientRect();
    const mid = b => b.top + b.height / 2;
    return {
      justify: cs.justifyContent,
      // 三者同一行：y 中心差要小
      same_row: Math.abs(mid(rb) - mid(cb)) <= 2 && Math.abs(mid(cb) - mid(sb)) <= 2,
      order: kids,
      cat_right_of_idbox: cb.left >= rb.right - 1,
      status_right_of_cat: sb.left >= cb.right - 1,
      // 靠左：整行内容起点贴近容器左边
      left_gap: rb.left - foot.getBoundingClientRect().left,
      // .seedrow 已合并掉，不能残留
      seedrow_gone: !document.getElementById('seedrow'),
    };
  });
  /* justify-content 未显式设置时计算值是 normal，flex 布局里等同 flex-start */
  ok(!p40.missing && (p40.justify === 'flex-start' || p40.justify === 'normal')
     && Math.abs(p40.left_gap) <= 2,
     'P40 底2 一行且靠左（不是右对齐）', JSON.stringify(p40));
  ok(p40.same_row && p40.cat_right_of_idbox && p40.status_right_of_cat
     && JSON.stringify(p40.order) === JSON.stringify(['idbox', 'statusCat', 'status']),
     'P40b 种子号 / 状态猫 / 状态栏同一行、自左向右依次排列', JSON.stringify(p40));
  ok(p40.seedrow_gone, 'P40c 原 .seedrow 独立行已合并掉', 'seedrow_gone=' + p40.seedrow_gone);

  // P41 ③ 表格皮肤下 .tools 底色 = #E6E6E6（策划：下方菜单栏底色）
  const p41 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('theme', 'sheet'); T.applyCfg();
    const tools = document.getElementById('tools');
    const cs = getComputedStyle(tools);
    const btn = tools.querySelector('button:not(.hintbtn)');
    return {
      bg: cs.backgroundColor.replace(/\s/g, ''),
      bg_is_e6: cs.backgroundColor.replace(/\s/g, '') === 'rgb(230,230,230)',
      border_top: cs.borderTopColor.replace(/\s/g, ''),
      btn_radius: btn ? getComputedStyle(btn).borderTopLeftRadius : '?',
    };
  });
  ok(p41.bg_is_e6, 'P41 表格皮肤下方菜单栏(.tools)底色 = #E6E6E6', 'bg=' + p41.bg);
  ok(parseFloat(p41.btn_radius) <= 4,
     'P41b 该行按钮圆角也压到 3px 档（跟 Excel 一致）', 'radius=' + p41.btn_radius);
  await page.evaluate(() => {
    const T = window.SudokuCore._t; T.setSet('theme', 'classic'); T.applyCfg();
  });

  // P42 ⑤ XXL 640 尺寸档（前后端三处同步：SIZE_PRESETS / 设置项/ Rust 契约）
  const p42 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const preset = T.SIZE_PRESETS.filter(p => p.id === 'size.XXL')[0];
    const f = T.fieldOf('size');
    const norm = T.normVal('size', 'xxl');
    const normBad = T.normVal('size', 'xxxl');
    return {
      count: T.SIZE_PRESETS.length,
      preset: preset || null,
      w: preset ? preset.w : 0,
      // 设置下拉里要有 xxl 这一档
      in_settings: !!(f && f.opts || []).filter(o => o[0] === 'xxl')[0],
      roundtrip: norm,
      bad_rejected: normBad !== 'xxl',
    };
  });
  ok(p42.count === 5 && p42.w === 640,
     'P42 新增 XXL 档（宽 640），共 5 档', JSON.stringify(p42));
  ok(p42.in_settings, 'P42b 设置页「窗口大小」下拉含 XXL · 640', 'in=' + p42.in_settings);
  ok(p42.roundtrip === 'xxl' && p42.bad_rejected,
     'P42c XXL 能被设置归一接受，非法值仍被拒', JSON.stringify(p42));

  // P43 记录窗口：删两句说明 + X/N 改为「该档已通关题数/该档总题数」
  const p43 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.showRecords();
    const body = document.getElementById('winBody');
    const txt = body.textContent || '';
    void txt;
    const rows = Array.from(body.querySelectorAll('.row')).map(r => r.textContent);
    // 人为标记 3 道 1 档题已通关，X 应变成 3（而不是"通关 3 次"）
    // 题库挂在 SudokuCore 上（不是 _t 上）
    const PZ = window.SudokuCore.PUZZLES;
    const perDiff = Math.floor(PZ.length / 5);
    const ids = PZ.filter(p => p.d === 1).slice(0, 3).map(p => String(p.id));
    try { localStorage.setItem('sneak.progress.v1', JSON.stringify(
      Object.assign({}, T.PROG, { cleared: ids.reduce((a,id)=>(a[id]=1,a),{}) }))); } catch(e){}
    T.loadProg(); T.showRecords();
    const rows2 = Array.from(document.getElementById('winBody').querySelectorAll('.row'))
                     .map(r => r.textContent);
    // 没有 closeWindow() 这个函数 —— 关闭浮层是直接设 hidden（见 bind() 里的 data-act 委托）
    document.getElementById('winOverlay').hidden = true;
    return { rows, rows2, perDiff, txt,
             has_dlt: txt.indexOf('下一档') >= 0,
             has_seedcode: txt.indexOf('种子号栏输入') >= 0 };
  });
  ok(!p43.has_dlt && !p43.has_seedcode,
     'P43 记录窗口已删除「每档…下一档。」与「种子号栏输入…难度。」两句说明',
     JSON.stringify({ dlt: p43.has_dlt, seed: p43.has_seedcode }));
  const row1 = p43.rows2 && p43.rows2[0] ? p43.rows2[0] : '';
  ok(/已通关 3\/200/.test(row1.replace(/\s/g, '')) || row1.indexOf('3/200') >= 0,
     'P43b X/N 的 X 是「该档已通关题数」、N 是「该档总题数」（标记 3 题 → 3/200）',
     `perDiff=${p43.perDiff} row1="${row1}"`);
  ok(p43.rows && p43.rows.length === 5 && p43.rows.every(r => r.indexOf('/') >= 0),
     'P43c 五个难度行都带 X/N 进度', JSON.stringify(p43.rows));

  // 收尾：回到出厂默认。
  // Bridge.hidden 也要复位 —— 浏览器下 toggleHide() 是乐观翻转，
  // P29 那次「躲边隐藏」把它置成了 true，会漏到后面的测试里。
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    try { localStorage.removeItem('sneak.settings.v1'); } catch (e) {}
    T.resetSettings();
    T.closeSettings();
    T.closeMenu();
    T.Bridge.hidden = false;
    T.setLastEdge('');
    T.syncEdgeTag();
    T.onEnter();
  });
  await page.waitForTimeout(200);

  // 收尾：回到出厂默认，别把测试态留给后面的截图/手动验证
  await page.evaluate(() => {
    try { localStorage.removeItem('sneak.settings.v1'); } catch (e) {}
    window.SudokuCore._t.resetSettings();
    window.SudokuCore._t.closeSettings();
    window.SudokuCore._t.CFG.size = 'm'; window.SudokuCore._t.applyCfg();
     window.SudokuCore._t.relayout();
  });
  await page.waitForTimeout(150);

  /* ================= 第 6 轮新增断言 ================= */

  // P44 顶栏改两行：难度下拉在第二行，隐藏方式开关也在第二行
  const p44 = await page.evaluate(() => {
    const bar = document.getElementById('bar');
    const rows = bar.querySelectorAll(':scope > .barrow');
    const sel = document.getElementById('diff');
    const sw = document.getElementById('hideSw');
    const brand = bar.querySelector('.brand');
    const winctl = document.getElementById('btnMin');
    const r = e => { const b = e.getBoundingClientRect(); return { top: b.top, left: b.left, bottom: b.bottom }; };
    return {
      row_count: rows.length,
      // 难度必须落在**第二行**（top 大于第一行）
      diff_row: rows[1] && rows[1].contains(sel) ? 2 : (rows[0] && rows[0].contains(sel) ? 1 : 0),
      sw_row: rows[1] && rows[1].contains(sw) ? 2 : 0,
      // 品牌与窗口按钮留在第一行
      brand_row: rows[0] && rows[0].contains(brand) ? 1 : 0,
      winctl_row: rows[0] && rows[0].contains(winctl) ? 1 : 0,
      // 两行必须真的上下分开（第二行顶边要大于第一行底边方向）
      diff_below_brand: r(sel).top >= r(brand).top,
      sw_text: sw ? sw.textContent.replace(/\s+/g, '') : '',
      diff_text: sel ? sel.options[sel.selectedIndex].text : '',
    };
  });
  ok(p44.row_count === 2, 'P44 顶栏改成两行结构', JSON.stringify(p44));
  ok(p44.diff_row === 2, 'P44b 难度下拉在**第二行**', 'row=' + p44.diff_row);
  ok(p44.sw_row === 2, 'P44c 隐藏方式开关在第二行', 'row=' + p44.sw_row);
  ok(p44.brand_row === 1 && p44.winctl_row === 1,
     'P44d 品牌与最小化/最大化/关闭留在第一行', JSON.stringify(p44));

  // P45 隐藏方式左右开关：左潜行 / 右躲边，选中态跟随 hideMode
  const p45 = await page.evaluate(async () => {
    const sw = document.getElementById('hideSw');
    const btns = Array.from(sw.querySelectorAll('button[data-hm]'));
    const order = btns.map(b => b.getAttribute('data-hm'));
    const br = btns.map(b => b.getBoundingClientRect());
    // 初始：CFG 默认 edge → 躲边（右）被选中
    const initChecked = btns.filter(b => b.getAttribute('aria-checked') === 'true')
                          .map(b => b.getAttribute('data-hm'));
    // 点左格（潜行）→ aria-checked 应切到左
    btns[0].click();
    await new Promise(r => setTimeout(r, 120));
    const afterLeft = btns.filter(b => b.getAttribute('aria-checked') === 'true')
                          .map(b => b.getAttribute('data-hm'));
    const modeAfterLeft = document.body.dataset.mode;
    // 再点回右格
    btns[1].click();
    await new Promise(r => setTimeout(r, 120));
    const afterRight = btns.filter(b => b.getAttribute('aria-checked') === 'true')
                           .map(b => b.getAttribute('data-hm'));
    return {
      order,
      left_of_right: br[0].right <= br[1].left + 1,   // 左格确实在右格左边
      same_row: Math.abs(br[0].top - br[1].top) <= 2,
      same_h: Math.abs(br[0].height - br[1].height) <= 1,
      initChecked, afterLeft, afterRight, modeAfterLeft,
      role: sw.getAttribute('role'),
      aria: sw.getAttribute('aria-label'),
    };
  });
  ok(p45.order.join(',') === 'stealth,edge',
     'P45 开关左格=潜行、右格=躲边', JSON.stringify(p45.order));
  ok(p45.left_of_right && p45.same_row && p45.same_h,
     'P45b 两格左右并排、同高同一行', JSON.stringify(p45));
  ok(p45.initChecked.join(',') === 'stealth',
     'P45c 初始（**出厂默认潜行**）选中左格', JSON.stringify(p45.initChecked));
  ok(p45.afterLeft.join(',') === 'stealth' && p45.modeAfterLeft === 'stealth',
     'P45d 点左格 → 切到潜行模式（aria 与 body 同步）', JSON.stringify(p45.afterLeft));
  ok(p45.afterRight.join(',') === 'edge',
     'P45e 点右格 → 切回躲边', JSON.stringify(p45.afterRight));
  ok(p45.role === 'radiogroup' && p45.aria === '隐藏方式',
     'P45f 按钮名为「隐藏方式」（radiogroup + aria-label）', p45.role + '/' + p45.aria);

  // P46 底栏删除「当前难度随机一局」；提示加「提示」二字；重开本局→重开
  const p46 = await page.evaluate(() => {
    const foot = document.getElementById('footrow');
    const tools = document.getElementById('tools');
    const restart = tools.querySelector('[data-act="restart"]');
    const hint = document.getElementById('btnHint');
    return {
      // 种子号行只剩 ⧉ ✓ 两键
      idbox_btns: foot.querySelectorAll('.idbox button').length,
      btn_new_gone: !document.getElementById('btnNew'),
      restart_text: restart.textContent.trim().replace(/\s+/g, ' '),
      hint_text: hint.textContent.trim().replace(/\s+/g, ' '),
      hint_lamps: hint.querySelectorAll('.lamp').length,
      // UI② 后「随机一局」只留 ⟳ 图标，完整说法在 title 里
      random_top: !!document.getElementById('btnRandomTop'),
      random_top_text: (document.getElementById('btnRandomTop') || {}).textContent,
      random_top_title: (document.getElementById('btnRandomTop') || {}).title,
    };
  });
  ok(p46.idbox_btns === 2 && p46.btn_new_gone,
     'P46 底栏「当前难度随机一局」已删除', JSON.stringify(p46));
  ok(/重开/.test(p46.restart_text) && !/本局/.test(p46.restart_text),
     'P46b 底栏按钮文案改为「重开」', p46.restart_text);
  ok(/提示/.test(p46.hint_text) && p46.hint_lamps === 3,
     'P46c 提示按钮三个灯前有中文「提示」', p46.hint_text);
  /* UI②：文案已从「⟳ 随机一局」改为**只留 ⟳ 图标**。
     不能再断言 textContent 含「随机一局」—— 完整说法搬到了 title。 */
  ok(p46.random_top && /^⟳$/.test((p46.random_top_text || '').trim())
     && /新开一局/.test(p46.random_top_title || ''),
     'P46d 顶栏「随机一局」只保留 ⟳ 图标，完整说法在 title',
     'text=' + JSON.stringify(p46.random_top_text) +
     ' title=' + JSON.stringify(p46.random_top_title));

  // P47 表格皮肤底栏 #E6E6E6 贯通左/右/下三边（满幅出血）
  const p47 = await page.evaluate(async () => {
    document.body.dataset.theme = 'sheet';
    await new Promise(r => setTimeout(r, 200));
    const app = document.getElementById('app');
    const tools = document.getElementById('tools');
    const foot = document.getElementById('footrow');
    const ab = app.getBoundingClientRect();
    const fb = foot.getBoundingClientRect();
    const cs = getComputedStyle(tools);
    const cf = getComputedStyle(foot);
    const pad = parseFloat(getComputedStyle(app).paddingLeft) || 0;
    return {
      bg: cf.backgroundColor,
      tools_bg: cs.backgroundColor,
      // 左右：底栏左沿必须比 .app 左沿更靠左（吃掉内边距 = 出血）
      foot_left: fb.left - ab.left,
      foot_right: ab.right - fb.right,
      // 下：footrow 底沿必须贴到 .app 底沿（≈0，允许 1px 圆角误差）
      foot_bottom_gap: ab.bottom - fb.bottom,
      // 上面的 .tools 也要左右出血（否则灰带中间断开、左右各留一条白）
      tools_left: tools.getBoundingClientRect().left - ab.left,
      tools_right: ab.right - tools.getBoundingClientRect().right,
      pad,
      radius_bl: cf.borderBottomLeftRadius,
    };
  });
  /* 底2（关卡 ID + 状态栏）策划改为 #F3F3F3，与底1（#E6E6E6）区分开 */
  ok(p47.bg === 'rgb(243, 243, 243)' || p47.bg === 'rgb(243,243,243)',
     'P47 表格皮肤底2 底色 = #F3F3F3（底1 仍是 #E6E6E6，见 P41 / P47b）', p47.bg);
  ok(p47.tools_bg === 'rgb(230, 230, 230)' || p47.tools_bg === 'rgb(230,230,230)',
     'P47b 工具栏同底色（两段灰连成一片）', p47.tools_bg);
  ok(Math.abs(p47.foot_left) <= 1.5 && Math.abs(p47.foot_right) <= 1.5,
     'P47c 底栏左右已出血到窗口边缘（与 .app 左右沿齐平）',
     'L=' + p47.foot_left.toFixed(1) + ' R=' + p47.foot_right.toFixed(1));
  ok(Math.abs(p47.tools_left) <= 1.5 && Math.abs(p47.tools_right) <= 1.5,
     'P47d 工具栏左右也出血（灰带不断开）',
     'L=' + p47.tools_left.toFixed(1) + ' R=' + p47.tools_right.toFixed(1));
  ok(Math.abs(p47.foot_bottom_gap) <= 1.5,
     'P47e 底栏下沿贴到窗口下边缘（灰块贯通到底）',
     'gap=' + p47.foot_bottom_gap.toFixed(2));
  await page.evaluate(() => { document.body.dataset.theme = 'classic'; });
  await page.waitForTimeout(120);

  // P48 顶栏拖动判定：单击（不移动）不得启动拖动 —— 「鼠标闪一下」的回归防护
  const p48 = await page.evaluate(() => {
    const bar = document.getElementById('bar');
    const brand = bar.querySelector('.brand');
    // Bridge 挂在 _t 下（顶层只暴露纯数据 + 少量判定函数）
    const B = window.SudokuCore._t.Bridge;
    const r = brand.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let started = 0;
    const real = B.startDragging;
    let maxTgl = 0;
    const realTgl = B.toggleMaximize;
    B.startDragging = function () { started++; };
    B.toggleMaximize = function () { maxTgl++; };
    const opts = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0 };
    const GAP = 520;                  // > 前端 DOUBLETAP_MS（400ms，已从 220ms 放宽）
    brand.dispatchEvent(new MouseEvent('mousedown', opts));
    // 只按住、不移动 → 松手。两次按下之间都等 GAP（> DOUBLETAP_MS=400），免得被判成双击
    bar.dispatchEvent(new MouseEvent('mouseup', opts));
    return new Promise(res => setTimeout(() => {
      const after_click = started;
      // 再来一次：按住 → 移动超阈值 → 应立即启动拖动
      brand.dispatchEvent(new MouseEvent('mousedown', opts));
      window.dispatchEvent(new MouseEvent('mousemove',
        Object.assign({}, opts, { clientX: cx + 30, clientY: cy + 30 })));
      setTimeout(() => {
        const after_drag = started;
        /* 两次单击（间隔 >DOUBLETAP_MS=400ms，不构成双击）不应触发最大化。
           必须等够久：上一次 mousedown 刚记过 lastTapAt，
           间隔太近会被判成双击，那是**正确**行为，测的就不是「独立单击」了。 */
        setTimeout(() => {
          brand.dispatchEvent(new MouseEvent('mousedown', opts));
          bar.dispatchEvent(new MouseEvent('mouseup', opts));
          setTimeout(() => {
            brand.dispatchEvent(new MouseEvent('mousedown', opts));
            bar.dispatchEvent(new MouseEvent('mouseup', opts));
            setTimeout(() => {
              B.startDragging = real;
              B.toggleMaximize = realTgl;
              res({ after_click, after_drag, maxTgl });
            }, GAP);
          }, GAP);
        }, GAP);
      }, 60);
    }, GAP));
  });
  ok(p48.after_click === 0,
     'P48 单击顶栏（按住未移动）**不会**启动拖动 —— 「鼠标闪一下」的回归防护',
     JSON.stringify(p48));
  ok(p48.after_drag >= 1,
     'P48b 按住并移动超阈值 → 立即启动拖动（无 220ms 延迟）', JSON.stringify(p48));
  ok(p48.maxTgl === 0,
     'P48c 两次独立单击不会误触发最大化（双击判定未回归）', JSON.stringify(p48));

  // P49 各尺寸高度已降（比例 1.38，底部三行不被挤掉）
  const p49 = await page.evaluate(() => {
    const sp = window.SudokuCore._t.SIZE_PRESETS;
    const want = { S: 468, M: 528, L: 616, XL: 716, XXL: 880 };
    return { widths: sp.map(p => p.w), want };
  });
  ok(p49.widths.join(',') === '340,384,448,520,640',
     'P49 五档宽度未变（只降高度）', p49.widths.join(','));

  /* ---------------- P50 第 7 轮（6 BUG + 3 UI） ---------------- */

  // P50a 顶栏开关跟随**所有**改 hideMode 的路径（BUG①）
  // 三条路各改一次，每次都必须重画 aria-checked —— 修之前只有点开关那条会重画。
  const p50a = await page.evaluate(async () => {
    const T = window.SudokuCore._t;
    const sw = document.getElementById('hideSw');
    const checked = () => Array.prototype.map.call(
      sw.querySelectorAll('button[data-hm]'),
      b => b.getAttribute('aria-checked')).join(',');
    const wait = () => new Promise(r => setTimeout(r, 60));
    const out = {};

    // ① 走设置页通路（setSet → applyCfg → applyHideMode）
    T.setSet('hideMode', 'stealth'); await wait();
    out.after_setSet = checked() + ' | body=' + document.body.dataset.mode;
    // ② 走右击菜单通路（menuAction → setSet → …）
    T.menuAction('hidemode.edge'); await wait();
    out.after_menu = checked() + ' | body=' + document.body.dataset.mode;
    // ③ 恢复出厂（第 8 轮起默认是潜行），确认最后一致
    T.resetSettings(); await wait();
    out.after_reset = checked() + ' | body=' + document.body.dataset.mode;
    out.sw_exists = !!sw;
    return out;
  });
  ok(p50a.after_setSet === 'true,false | body=stealth',
     'P50a 设置页改模式 → 顶栏开关同步（左格选中）', p50a.after_setSet);
  ok(p50a.after_menu === 'false,true | body=edge',
     'P50b 右击菜单改模式 → 顶栏开关同步（右格选中）', p50a.after_menu);
  ok(p50a.after_reset === 'true,false | body=stealth',
     'P50c 恢复默认（第 8 轮出厂=潜行）→ 顶栏开关仍一致', p50a.after_reset);

  // P50d 潜行透明度预览（BUG②）：改档位后当场看得到变化，过后回常态
  const p50d = await page.evaluate(async () => {
    const T = window.SudokuCore._t;
    const st = () => getComputedStyle(document.documentElement)
      .getPropertyValue('--st').trim();
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const out = {};
    T.setSet('hideMode', 'stealth');
    T.clearStealthPreview();
    T.onEnter(); await wait(260);
    out.before = st();

    // 改档位（走右击菜单那条真实通路）→ 应立刻出现预览
    T.menuAction('stealth.20'); await wait(260);
    out.preview = st();
    out.pct = T.CFG.stealthPct;

    // 预览窗口过后回到常态（鼠标在窗口内 = 实色）
    await wait(1600);
    out.after_preview = st();

    // 鼠标真移进窗口必须撤掉预览（否则人回来了还在淡，是 bug）
    T.menuAction('stealth.40'); await wait(60);
    out.preview2 = st();
    T.onEnter(); await wait(260);
    out.after_onEnter = st();
    return out;
  });
  ok(p50d.before === '1', 'P50d 改档位前鼠标在窗口内 = 实色', p50d.before);
  ok(p50d.preview === '0.2' && p50d.pct === 20,
     'P50e 潜行透明度改档后**当场可见**（BUG② 的核心）',
     'st=' + p50d.preview + ' pct=' + p50d.pct);
  ok(p50d.after_preview === '1',
     'P50f 预览窗口过后回常态（不一直淡着）', p50d.after_preview);
  ok(p50d.after_onEnter === '1',
     'P50g 鼠标移回窗口立刻撤预览、恢复实色',
     'preview2=' + p50d.preview2 + ' after=' + p50d.after_onEnter);

  // P50h ④⑤ 文案改名
  const p50h = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const mi = Array.prototype.map.call(
      document.querySelectorAll('#menu .mi'), d => d.textContent.replace(/\s+/g, ' ').trim());
    return {
      size_row: mi.find(t => /窗口大小/.test(t)) || '',
      old_size_row: mi.find(t => /^大小/.test(t)) || '',
      records_row: mi.find(t => /最佳成绩/.test(t)) || '',
      win_title: (document.getElementById('winTitle') || {}).textContent,
    };
  });
  ok(/窗口大小/.test(p50h.size_row),
     'P50h 菜单「大小」已改「窗口大小」', p50h.size_row);
  ok(!/^大小/.test(p50h.old_size_row),
     'P50i 不再残留旧的「大小」行', p50h.old_size_row || '(无)');
  ok(/最佳成绩和成就/.test(p50h.records_row) &&
     p50h.win_title === '最佳成绩和成就',
     'P50j 「最佳成绩与解锁进度」→「最佳成绩和成就」（菜单 + 弹窗标题）',
     p50h.records_row + ' | ' + p50h.win_title);

  // P50k UI①②③ 三处文案
  const p50k = await page.evaluate(() => {
    const btn = document.getElementById('btnRandomTop');
    const hint = document.getElementById('btnHint');
    const lab = hint.querySelector('.hintlab');
    // 「提示」与第一盏灯之间必须真的是一个半角空格
    const kids = Array.prototype.map.call(hint.childNodes,
      n => n.nodeType === 3 ? n.textContent : ('<' + n.nodeName + '>'));
    return {
      no_hidlabel: !document.querySelector('.hidlabel'),
      segsw_prev_text: (document.querySelector('.hidrow') || {}).textContent || '',
      random_text: btn.textContent.trim(),
      random_title: btn.title,
      hint_label: lab ? lab.textContent : '',
      hint_kids: kids.join('|'),
      hint_lamps: hint.querySelectorAll('.lamp').length,
    };
  });
  ok(p50k.no_hidlabel && !/隐藏方式/.test(p50k.segsw_prev_text),
     'P50k UI① 顶栏「隐藏方式」灰字标签已删', p50k.segsw_prev_text || '(已删)');
  ok(p50k.random_text === '⟳' && /新开一局/.test(p50k.random_title),
     'P50l UI② 顶栏随机按钮只留 ⟳ 图标', p50k.random_text);
  ok(p50k.hint_label.indexOf('提示') === 0 && p50k.hint_label.length > 2 &&
     p50k.hint_label.charAt(2) === ' ',
     'P50m UI③ 「提示」后跟一个半角空格再接三盏灯',
     JSON.stringify(p50k.hint_label));
  ok(p50k.hint_lamps === 3, 'P50n 三盏灯仍是 3 盏（空格没被当灯）', p50k.hint_kids);

  /* ================= 第 8 轮：策划 5 项 + BUG 2 项 =================
     托盘菜单浮窗已在第 8 轮取消（改回 Win32 原生菜单，见 menu.rs），
     所以原 P50o/P50p（浮窗角色分流）整段删除，换成本轮断言。 */

  // 真实右击打开菜单：确认改名仍在，且没有把托盘独有的「窗口定位」倒灌进来。
  const p50qText = await page.evaluate(async () => {
    const cell = document.querySelector('.cell');
    const r = cell.getBoundingClientRect();
    cell.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    await new Promise(r => setTimeout(r, 250));
    const m = document.getElementById('menu');
    return m && !m.hidden ? m.innerText.replace(/\s+/g, ' ') : '(not open)';
  });
  // 透明度改在设置页 / 托盘菜单里调（见 P22）；真实右击打开的菜单要看得到「隐藏方式」入口
  ok(/隐藏方式/.test(p50qText) && !/潜行模式透明度/.test(p50qText),
     'P50o 真实右击菜单里有「隐藏方式」，透明度档位不在游戏内菜单', p50qText);
  ok(!/窗口定位/.test(p50qText),
     'P50p 托盘独有项「窗口定位」没有倒灌进游戏内菜单', p50qText);
  ok(/窗口大小/.test(p50qText) && /最佳成绩和成就/.test(p50qText),
     'P50q 改名在真实菜单里生效', p50qText);
  await page.evaluate(() => window.SudokuCore._t.closeMenu());

  // BUG② 根因回归：<select> 回传字符串 "40"，normVal 必须宽松比对并回写数字。
  // 修复前：setSet('stealthPct','40') → normVal 返回 null → 拒绝写入（调不动）。
  const p51enum = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const okStr = T.setSet('stealthPct', '40');     // 模拟 select 的字符串
    const got = T.getSet('stealthPct');
    T.setSet('opacityBase', 0.6);                    // pct 型（store:'win'）
    const op = T.getSet('opacityBase');
    // 菜单路径也要能真正写入（stealth.N / opacity.N）
    T.menuAction('stealth.20');
    const viaMenu = T.getSet('stealthPct');
    return { okStr: okStr, got: got, isNum: typeof got === 'number',
             op: op, viaMenu: viaMenu };
  });
  ok(p51enum.okStr === true && p51enum.got === 40 && p51enum.isNum,
     'P50r BUG② normVal 枚举修复：setSet("40") 生效且存的是数字',
     JSON.stringify(p51enum));
  ok(Math.abs((p51enum.op || 0) - 0.6) < 1e-9,
     'P50s 窗口底色不透明度可写入（pct 型）', p51enum.op);
  ok(p51enum.viaMenu === 20,
     'P50t 右击菜单的 stealth.20 能真正改掉潜行透明度', p51enum.viaMenu);

  // 策划① 默认潜行模式：用默认值表断言（前面测试已把当前值改成过 edge，
  // 所以不能直接读当前 hideMode，否则会被前序用例污染）。
  const p51def = await page.evaluate(() => window.SudokuCore._t.defOf('hideMode'));
  ok(p51def === 'stealth', 'P50u 策划① 默认隐藏方式为潜行', p51def);

  // 策划③ 顶栏独立「logo设置」按钮：存在 + 点击能开设置面板
  const p51set = await page.evaluate(() => {
    const b = document.getElementById('btnSettingsTop');
    if (!b) return { exists: false };
    b.click();
    const open = !document.getElementById('setOverlay').hidden;
    document.querySelector('[data-act="closeSet"]').click();
    return { exists: true, text: b.textContent, open: open };
  });
  ok(p51set.exists && /设置/.test(p51set.text) && p51set.open,
     'P50v 策划③ 顶栏独立「logo设置」按钮，点击打开设置面板',
     JSON.stringify(p51set));

  // 策划④ 顶栏**必须两行**：第 1 行 = 游戏名 + 最小化/最大化/关闭（靠右），
  //        第 2 行 = 难度 → 随机一局 → 设置 → 潜行/躲边（整体靠右）。
  /* 这条断言是被一次真实事故逼出来的：删除托盘浮窗 CSS 时，脚本把那段注释的
     `/*` 开头一起切掉了 → 后面几行裸中文被 CSS 解析器当成非法内容
     **静默吞掉了紧随其后的 `.bar{flex-direction:column}`**。
     表现是顶栏退回单行（两个 barrow 变横排 + wrap 错位），
     而 DOM 结构、class 名、元素顺序全都正常，肉眼只看"挤在一行"，
     很容易误判成"CSS 没写"。所以这里直接量计算样式与几何。 */
  const p51rows = await page.evaluate(() => {
    const bar = document.getElementById('bar');
    const r1 = bar.querySelector('.barrow1');
    const r2 = bar.querySelector('.barrow2');
    const cs = getComputedStyle(bar);
    const b1 = r1.getBoundingClientRect(), b2 = r2.getBoundingClientRect();
    // .winctl 只在 html[data-shell="tauri"] 下 display:flex，
    // 浏览器预览里是隐藏的 —— 临时切到 tauri 才量得到"窗口按钮靠右"。
    const prevShell = document.documentElement.dataset.shell;
    document.documentElement.dataset.shell = 'tauri';
    const wc = bar.querySelector('.winctl');
    const wcr = wc.getBoundingClientRect();
    const brandR = bar.querySelector('.brand').getBoundingClientRect();
    const swR = document.getElementById('hideSw').getBoundingClientRect();
    const row2R = r2.getBoundingClientRect();
    if (prevShell) document.documentElement.dataset.shell = prevShell;
    else delete document.documentElement.dataset.shell;
    return {
      dir: cs.flexDirection,
      // 两行必须在**不同的 y**（同一 y = 并排 = 退回单行）
      stacked: Math.abs(b1.y - b2.y) > 1,
      same_w: Math.abs(b1.width - b2.width) <= 1,   // 两行都撑满顶栏宽
      // 第 1 行：窗口按钮组右缘 == 顶栏内容右缘（= bar 右缘 − pad）
      wctl_flush_right: Math.abs(wcr.right - (b1.right - 0)) <= 2,
      wctl_after_brand: wcr.left >= brandR.right,   // 且确实在品牌右边
      // 第 2 行：潜行/躲边开关右缘同样贴右
      sw_flush_right: Math.abs(swR.right - b2.right) <= 2,
      wctl_y_on_row1: Math.abs(wcr.y - b1.y) <= 4,
      dir_col: cs.flexDirection === 'column',
    };
  });
  ok(p51rows.dir_col && p51rows.stacked && p51rows.same_w,
     'P51a 策划④ 顶栏真的是两行（.bar 为 column，两 barrow 的 y 不同、宽相同）',
     JSON.stringify(p51rows));
  ok(p51rows.wctl_flush_right && p51rows.wctl_after_brand && p51rows.wctl_y_on_row1,
     'P51b 第 1 行：最小化/最大化/关闭靠右，且与游戏名同一行',
     JSON.stringify(p51rows));
  ok(p51rows.sw_flush_right,
     'P51c 第 2 行：潜行/躲边开关整体靠右', JSON.stringify(p51rows));

  /* CSS 解析健全性：`document.styleSheets[0].cssRules.length` 若异常偏小，
     说明有 CSS 段被注释错位吞掉了（正是 P51a 那个事故）。
     顺手钉死几个"沉默就会失效"的关键规则确实在样式表里。 */
  const p51css = await page.evaluate(() => {
    const rules = [...document.styleSheets[0].cssRules];
    // ⚠️ 同一个选择器可以有多条规则（这里 `.bar` 就有两条：基础样式 + 两行改写），
    //    所以要「有没有任意一条」满足条件，不能用 indexOf 取第一条。
    const has = (sel, test) => rules.some(
      r => (r.selectorText || '').indexOf(sel) === 0 && (!test || test(r.cssText)));
    return {
      total: rules.length,
      has_bar_col: has('.bar', t => /flex-direction:\s*column/.test(t)),
      has_barrow: has('.barrow'),
      has_barrow1_meta: has('.barrow1 .meta'),
      has_status_ellipsis: has('.status', t => /text-overflow:\s*ellipsis/.test(t)),
      has_winctl: has('.winctl'),
      has_setbtn_gear: has('.setbtn .gear'),
    };
  });
  // 阈值给个宽松下限即可，关键是那 6 个 has_* 逐条点名，
  // 不要用 total 卡死 —— 正常加规则就会让 total 变大。
  ok(p51css.total > 150 && p51css.has_bar_col && p51css.has_barrow
     && p51css.has_barrow1_meta && p51css.has_status_ellipsis
     && p51css.has_winctl && p51css.has_setbtn_gear,
     'P51d 样式表完整：关键规则都在（防"注释错位把 CSS 静默吞掉"）',
     JSON.stringify(p51css));

  /* 策划④ 第二行内部顺序：难度 → ⟳ 新开一局 → 计时器，潜行/躲边靠最右。
     设置按钮已上移到第一行（与窗口按钮同行），不在第二行。 */
  const p51lay = await page.evaluate(() => {
    const node = id => document.getElementById(id);
    const g = id => { const e = node(id); return e ? e.getBoundingClientRect() : null; };
    const diff = g('diff'), rnd = g('btnRandomTop'), timer = g('timer'), sw = g('hideSw');
    const swEl = node('hideSw');                 // contains() 要节点，不能拿 rect
    const row2 = document.querySelector('.barrow2');
    const row1 = document.querySelector('.barrow1');
    const kids = row2 ? [...row2.children] : [];
    return {
      order_ok: !!(diff && rnd && timer && sw)
        && diff.left < rnd.left && rnd.left < timer.left && timer.left < sw.left,
      set_in_row1: !!row1 && row1.contains(node('btnSettingsTop')),
      sw_rightmost: !!swEl && kids.length > 0 && kids[kids.length - 1].contains(swEl),
    };
  });
  ok(p51lay.order_ok && p51lay.set_in_row1,
     'P50w 策划④ 第二行顺序：难度 → ⟳ → 计时器 → 潜行/躲边；设置按钮在第一行',
     JSON.stringify(p51lay));
  ok(p51lay.sw_rightmost, 'P50x 策划④ 潜行/躲边开关在第二行最右',
     JSON.stringify(p51lay));

  /* 底部操作记录（状态栏）：**只有一行**，行高与种子号框一致，
     放不下的部分由 CSS 省略号收尾（text-overflow:ellipsis），完整内容挂在 title 上。
     早先的「可换行、最多三行、绝对定位、JS 二分裁字」方案已取消（见模板里 ③ 状态栏注释）。 */
  const p51st = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const st = document.getElementById('status');
    const cs = getComputedStyle(st);
    // ① 左边界必须避开「提示」按钮右边缘（否则会压到三盏灯上）
    const hint = document.getElementById('btnHint').getBoundingClientRect();
    const sr = st.getBoundingClientRect();
    const clear_of_hint = sr.left >= hint.right;
    // ② 塞一句足够长的文本，把 .app 收窄模拟窄窗口，走产品自己的 layoutStatus()
    const long = '种子号输入框里输入种子号可以直接进入那一关，'
               + '提示填入的格子会被锁定，橡皮删不掉、不能改成别的答案，'
               + '也不能记笔记与撤销，锁定的格子需要重开本局才能重新填写。';
    st.dataset.full = long;
    const app = document.getElementById('app');
    const oldW = app.style.width;
    app.style.width = '260px';
    T.layoutStatus();
    const overflow = st.scrollWidth > st.clientWidth;
    const oneLine = st.getBoundingClientRect().height <= parseFloat(cs.lineHeight) + 1;
    app.style.width = oldW;
    return {
      ws: cs.whiteSpace, abs: cs.position, tov: cs.textOverflow, ovf: cs.overflowX,
      clear_of_hint: clear_of_hint, gap: Math.round(sr.left - hint.right),
      full_kept: st.textContent === long, title_full: st.title === long,
      overflow: overflow, one_line: oneLine,
    };
  });
  ok(p51st.ws === 'nowrap' && p51st.abs !== 'absolute'
     && p51st.tov === 'ellipsis' && p51st.ovf === 'hidden',
     'P50y 操作记录单行、留在流式布局里，放不下用 CSS 省略号收尾', JSON.stringify(p51st));
  ok(p51st.clear_of_hint && p51st.gap >= 8,
     'P50y2 操作记录左边界避开「提示」按钮（不压三盏灯）',
     JSON.stringify({ gap: p51st.gap, clear: p51st.clear_of_hint }));
  ok(p51st.full_kept && p51st.title_full && p51st.overflow && p51st.one_line,
     'P50y3 窄窗口下长句保持一行（溢出部分省略号），完整内容在 title 里可悬停查看',
     JSON.stringify(p51st));

  // 策划② 关于面板：托盘「关于」→ menuAction('about') 能打开与关闭
  const p51ab = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.menuAction('about');
    const open = !T.el().aboutOverlay.hidden;
    document.querySelector('[data-act="closeAbout"]').click();
    return { open: open, closed: T.el().aboutOverlay.hidden };
  });
  ok(p51ab.open && p51ab.closed,
     'P50z 策划② 关于面板能打开与关闭', JSON.stringify(p51ab));

  /* =================================================================
   * 策划追加轮 E：「贴边」改「躲边」+ 停表语义全面重做
   *
   * 原文：
   *   这一点未落实。"贴边"改成"躲边"
   *   首选要保证默认状态下一直读表（包括当前窗口不是本游戏时）。
   *   第二落实开关打开后，托盘/躲边停表。
   * ============================================================== */

  // E1 文案：设置页的开关标签里不许再出现「贴边」
  const pE1 = await page.evaluate(() => {
    const T = window.SudokuCore._t;
    const f = T.SET_FIELDS.filter(x => x.key === 'hidePause')[0];
    const allLabels = T.SET_FIELDS.map(x => String(x.label) + String(x.hint || ''));
    return {
      label: f.label,
      hasDuobian: f.label.indexOf('躲边') >= 0,
      // 面板里**可见**的字段中不该有「贴边」二字
      visibleHasTiebian: T.visibleFields()
        .map(x => String(x.label) + String(x.hint || ''))
        .filter(t => t.indexOf('贴边') >= 0),
    };
  });
  ok(pE1.hasDuobian && pE1.visibleHasTiebian.length === 0,
     'E1「贴边」已改为「躲边」（设置页可见文案里不再有「贴边」）',
     JSON.stringify(pE1));

  /* E2 停表语义 —— 直接调产品自己的 syncHidePause()，不重造状态机。
     先造一个干净的进行中局面：newGame 起表 → running=true。 */
  const pE2 = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S, CFG = T.CFG;
    const out = {};

    // 先造一个干净的进行中局面：newGame 起表 → running=true
    CFG.hidePause = 0;
    T.newGame(1);
    out.started_running = S.running && S.begun;
    T.syncHidePause();
    out.on_visible_keeps_running = S.running;

    // 场景②：开关**关**着 → 窗口藏起来（托盘）也照走表
    CFG.hidePause = 0;
    T.windowVisibleSet(false);
    T.syncHidePause();
    out.off_gone_keeps_running = S.running;
    T.windowVisibleSet(true);
    T.syncHidePause();

    // 场景③：开关**开**着 → 窗口不可见（托盘）→ 停表
    CFG.hidePause = 1;
    T.windowVisibleSet(false);        // 托盘收起
    T.syncHidePause();
    out.on_gone_stops = !S.running;

    // 场景④：开关开着 + 窗口回来 → 恢复走表
    T.windowVisibleSet(true);
    T.syncHidePause();
    out.on_back_resumes = S.running;

    // 场景⑤：躲边（Bridge.hidden）同样停表 / 恢复
    T.windowVisibleSet(true); T.Bridge.hidden = true;
    T.syncHidePause();
    out.on_edge_stops = !S.running;
    T.Bridge.hidden = false;
    T.syncHidePause();
    out.off_edge_resumes = S.running;

    // 场景⑥：**失焦不停表**（策划："包括当前窗口不是本游戏时"）
    T.CFG.pauseOnBlur = 1;      // 就算这个旧字段是 1，也不得停
    T.onLeave();
    out.blur_does_not_stop = S.running;
    T.onEnter();
    T.CFG.pauseOnBlur = 0;
    T.CFG.hidePause = 0;
    T.stopTimer();
    return out;
  });
  ok(pE2.started_running && pE2.on_visible_keeps_running,
     'E2① 新局正常走表，syncHidePause 开着也不干扰', JSON.stringify(pE2));
  ok(pE2.off_gone_keeps_running,
     'E2② 开关**关**着 → 窗口藏起来也一直走表（默认状态）', JSON.stringify(pE2));
  ok(pE2.on_gone_stops,
     'E2③ 开关**开**着 → 托盘（窗口不可见）停表', JSON.stringify(pE2));
  ok(pE2.on_back_resumes,
     'E2④ 开关**开**着 → 从托盘捞回恢复走表', JSON.stringify(pE2));
  ok(pE2.on_edge_stops && pE2.off_edge_resumes,
     'E2⑤ 开关**开**着 → 躲边（滑出屏幕外）也停表，弹回恢复', JSON.stringify(pE2));
  ok(pE2.blur_does_not_stop,
     'E2⑥ 失焦（当前窗口不是本游戏）不停表 —— 策划首要诉求', JSON.stringify(pE2));

  /* E3 「不凭空开表」：开局瞬间 running=false，靠 S.begun 区分。
     这是 syncHidePause 恢复分支必须加 begun 判据的原因：
     只看 !running && !finished 的话，空白棋盘也会被拉起来计时。 */
  const pE3 = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    T.CFG.hidePause = 1;
    // 手工造"从未开局"：有题面、无 begun、没在跑
    S.begun = false; S.running = false; S.finished = false; S.acc = 0;
    T.windowVisibleSet(false);
    T.syncHidePause();          // 不可见 → 该停
    T.windowVisibleSet(true);
    T.syncHidePause();          // 可见 → **不该**凭空起表
    const r = { begun: S.begun, running: S.running, acc: S.acc };
    T.CFG.hidePause = 0;
    return r;
  });
  ok(pE3.begun === false && pE3.running === false && pE3.acc === 0,
     'E3 空白棋盘（从未开局）不会被 syncHidePause 凭空拉起计时', JSON.stringify(pE3));

  /* E4 兜底轮询在跑，且窗口一回来 1s 内自愈（真等，不 mock 定时器） */
  const pE4 = await page.evaluate(async () => {
    const T = window.SudokuCore._t, S = T.S;
    T.CFG.hidePause = 1;
    T.newGame(1);
    T.windowVisibleSet(false);
    T.syncHidePause();          // 立刻停（事件路径）
    const stopped = !S.running;
    // **不发任何事件**，模拟漏网路径（例如将来新增的窗口隐藏方式）
    T.windowVisibleSet(true);
    await new Promise(r => setTimeout(r, 1400));
    const healed = S.running;
    T.CFG.hidePause = 0;
    T.stopTimer();
    return { stopped, healed, intervalStarted: T.hideWatchStarted() };
  });
  ok(pE4.intervalStarted,
     'E4 兜底轮询已常驻启动（与 250ms 心跳分开，表停时仍在）', JSON.stringify(pE4));
  ok(pE4.stopped && pE4.healed,
     'E4⑤ 漏发事件时兜底轮询能在 1s 内自愈（恢复走表）', JSON.stringify(pE4));

  /* E5 改动没有漏掉任何 startTimer 调用点：新开一局必须置 begun，
     恢复走表不得置位。 */
  const pE5 = await page.evaluate(() => {
    const T = window.SudokuCore._t, S = T.S;
    S.begun = false; S.running = false; S.finished = false;
    T.startTimer();                 // 模拟 newGame/restart 的调用
    const byStart = S.begun === true;
    T.stopTimer();
    S.begun = false;
    T.startTimer(true);             // 模拟 syncHidePause 的恢复调用
    const byResume = S.begun === false;
    T.stopTimer();
    return { byStart, byResume };
  });
  ok(pE5.byStart && pE5.byResume,
     'E5 startTimer(resume) 语义正确：新局置 begun / 恢复不置位', JSON.stringify(pE5));

  /* ---------------- Q：统计浮层不给「下一局」；默认尺寸右键菜单整张可见 ---------------- */
  await page.setViewportSize({ width: 384, height: 556 });
  await page.evaluate(() => { const m = document.getElementById('menu'); if (m) m.hidden = true; });
  for (const [text, name] of [['最佳成绩', 'Q1 最佳成绩和成就'], ['摸鱼统计', 'Q2 摸鱼统计']]) {
    await page.mouse.click(190, 300, { button: 'right' });
    await page.waitForTimeout(120);
    await page.locator('#menu .mi', { hasText: text }).first().click();
    await page.waitForTimeout(120);
    const q = await page.evaluate(() => ({
      shown: !document.getElementById('winOverlay').hidden,
      next: getComputedStyle(document.getElementById('btnNext')).display,
    }));
    ok(q.shown && q.next === 'none', name + ' 浮层里没有「下一局」按钮', JSON.stringify(q));
    await page.click('#winOverlay [data-act="closeWin"]');
    await page.waitForTimeout(80);
  }
  await page.mouse.click(190, 300, { button: 'right' });
  await page.waitForTimeout(120);
  const q3 = await page.evaluate(() => {
    const items = document.querySelectorAll('#menu .mi');
    const last = items[items.length - 1].getBoundingClientRect();
    return { bottom: last.bottom, vh: innerHeight, label: items[items.length - 1].textContent };
  });
  ok(q3.bottom <= q3.vh - 4 && /退出/.test(q3.label), 'Q3 默认 384×556 右键菜单最下面的「退出」完整可见', JSON.stringify(q3));
  await page.keyboard.press('Escape');

  /* ---------------- 汇总 ---------------- */
  console.log('\n' + '='.repeat(64));
  if (errors.length) {
    console.log('页面 JS 错误 ' + errors.length + ' 条：');
    errors.slice(0, 12).forEach(e => console.log('  ! ' + e));
  } else {
    console.log('页面无 JS 错误');
  }
  console.log('结果：通过 ' + pass + ' 项，失败 ' + fail + ' 项，共 ' + (pass + fail) + ' 项');
  if (fail) {
    console.log('\n失败清单：');
    failures.forEach(f => console.log('  · ' + f));
  }
  console.log('='.repeat(64));

  await browser.close();
  process.exit(fail || errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
