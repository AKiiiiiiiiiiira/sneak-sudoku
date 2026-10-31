/**
 * shot_store.js —— 生成 Steam 商店截图（1920×1080 PNG），写到 assets/steam/store/。
 *
 *   cd sneak-sudoku/tools && npm install   （首次）
 *   node shot_store.js
 *
 * 做法：网页版 ui/index.html 按默认窗口 384×556 打开，放大 1.8 倍截图，
 * 再居中贴到 1920×1080 的浅色底上。局面、进度、统计都是脚本里临时灌的样例数据，
 * 不碰任何真实存档（无痕浏览器上下文，每张图一个新页面）。
 * 场景说明见 docs/steam/store-page.md 第 7 节。
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright-core');
const EXE = require('./browser_path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'steam', 'store');
const URL = pathToFileURL(path.join(ROOT, 'ui', 'index.html')).href;
const SCALE = 1.8;

/* 页面里执行：开一局标准档，填一半答案、留几格笔记、选中一格 —— 看起来像正在解题 */
function midGame(theme) {
  const T = window.SudokuCore._t, S = T.S;
  T.setSet('theme', theme);
  T.newGame(3);
  const empty = [];
  for (let i = 0; i < 81; i++) if (!S.given[i]) empty.push(i);
  empty.forEach((i, k) => {
    if (k % 5 < 3) S.val[i] = S.sol[i];
    else if (k % 5 === 3) S.notes[i] = (1 << (S.sol[i] - 1)) | (1 << ((S.sol[i] + 3) % 9));
  });
  S.sel = empty.find((i, k) => k % 5 === 4) || 40;
  S.acc = (6 * 60 + 42) * 1000;                     // 计时器显示 06:4x，像下了一会儿
  T.paint();
  T.setStatus('');
}

/* 每张图都先灌一份像玩了两周的进度：通关局数、最佳成绩、带薪时长、十来个已解锁成就 */
function seedProgress() {
  const T = window.SudokuCore._t, P = T.PROG, st = P.stats, now = Date.now();
  const games = [0, 23, 18, 12, 6, 2], best = [0, 142000, 265000, 498000, 1020000, 1755000];
  for (let d = 1; d <= 5; d++) {
    st.games[d] = games[d]; st.ms[d] = best[d] * 1.4 * games[d];
    P.best[d] = best[d];
    P.clears[d] = d < 5 ? Math.max(games[d], T.unlockAt(d)) : games[d];   // 五档都解锁
    window.SudokuCore.PUZZLES.filter(p => p.d === d).slice(0, games[d])
      .forEach(p => { P.cleared[p.id] = 1; });
  }
  st.clean = 27; st.playMs = 61 * 3600000; st.bestCombo = 24; st.boss = 58; st.edge = 41; st.office = 9;
  const d = new Date();
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  st.week = { id: m.getFullYear() + '-' + (m.getMonth() + 1) + '-' + m.getDate(), ms: 5.2 * 3600000, paid: 4.1 * 3600000 };
  P.ach = {};
  ['ACH_FIRST_CLEAR', 'ACH_CLEAR_10', 'ACH_CLEAR_50', 'ACH_UNLOCK_D2', 'ACH_UNLOCK_D3', 'ACH_UNLOCK_D4',
   'ACH_UNLOCK_D5', 'ACH_CLEAN_1', 'ACH_CLEAN_20', 'ACH_COMBO_20', 'ACH_BOSS_FIRST', 'ACH_PAID_1H',
   'ACH_LUNCH', 'ACH_SPEED_D1', 'ACH_PET_CAT'].forEach((id, i) => { P.ach[id] = now - i * 86400000; });
}

const SCENES = [
  ['01_classic', async p => { await p.evaluate(midGame, 'classic'); }],
  ['02_office', async p => { await p.evaluate(midGame, 'sheet'); }],
  ['03_office2', async p => { await p.evaluate(midGame, 'office2'); }],
  ['04_celebrate', async p => {
    await p.evaluate(midGame, 'classic');
    await p.evaluate(() => window.SneakDebug.solve());    // 真解完这局 → 走正式结算（celebrate() 预览会带 🛠 字样）
    await p.waitForTimeout(900);                      // 等庆祝猫站好
  }],
  ['05_achievements', async p => {
    await p.evaluate(midGame, 'classic');
    await openFromMenu(p, '最佳成绩');
  }],
  ['06_stats', async p => {
    await p.evaluate(midGame, 'paper');
    await openFromMenu(p, '摸鱼统计');
  }],
  ['07_midnight', async p => { await p.evaluate(midGame, 'midnight'); }],
  ['08_glass', async p => { await p.evaluate(midGame, 'glass'); }]
];

async function openFromMenu(page, text) {
  await page.mouse.click(190, 300, { button: 'right' });
  await page.waitForTimeout(150);
  await page.locator('#menu .mi', { hasText: text }).first().click();
  await page.waitForTimeout(300);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  for (const [name, setup] of SCENES) {
    const ctx = await browser.newContext({ viewport: { width: 384, height: 556 }, deviceScaleFactor: SCALE });
    const page = await ctx.newPage();
    await page.goto(URL + '?debug=1');
    await page.waitForTimeout(700);
    await page.evaluate(() => {                        // 调试面板只为拿 SneakDebug，截图里不要它
      const d = document.querySelector('.dbgpanel, #dbg, [data-debug-panel]');
      if (d) d.style.display = 'none';
    });
    await page.evaluate(seedProgress);               // 先灌进度：五档全解锁，midGame 才开得出标准档
    await setup(page);
    await page.mouse.move(190, 300);                   // 鼠标留在窗口里：不触发潜行变透明
    await page.waitForTimeout(400);
    const shot = (await page.screenshot()).toString('base64');
    await ctx.close();

    /* 居中贴到 1920×1080 浅色底上，加一圈柔和阴影，像桌面上的一个小窗口 */
    const bg = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await bg.setContent(
      '<body style="margin:0;width:1920px;height:1080px;display:flex;align-items:center;justify-content:center;' +
      'background:linear-gradient(160deg,#eef2f7,#d9e1ec)">' +
      '<img src="data:image/png;base64,' + shot + '" style="border-radius:10px;' +
      'box-shadow:0 24px 60px rgba(30,40,60,.28),0 2px 6px rgba(30,40,60,.18)"></body>');
    await bg.waitForTimeout(100);
    await bg.screenshot({ path: path.join(OUT, name + '.png') });
    await bg.close();
    console.log('  ' + name + '.png');
  }
  await browser.close();
  console.log('写出 ' + SCENES.length + ' 张 → ' + OUT);
})().catch(e => { console.error(e); process.exit(1); });
