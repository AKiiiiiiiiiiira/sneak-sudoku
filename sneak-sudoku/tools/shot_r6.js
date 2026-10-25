/* 第 6 轮观感截图：顶栏两行 + 隐藏方式开关 + 表格皮肤底栏出血 */
const { chromium } = require('playwright-core');
const path = require('path');

const FILE = 'file:///' + path.resolve(__dirname, '..', 'ui', 'index.html').replace(/\\/g, '/');
const EXE = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

(async () => {
  const b = await chromium.launch({ executablePath: EXE, headless: true });
  const shots = [
    { name: 'r6_classic', theme: 'classic', vp: { width: 420, height: 560 } },
    { name: 'r6_sheet',   theme: 'sheet',   vp: { width: 420, height: 560 } },
    { name: 'r6_sheet_stealth', theme: 'sheet', vp: { width: 420, height: 560 }, mode: 'stealth' },
  ];
  for (const s of shots) {
    const pg = await b.newPage({ viewport: s.vp, deviceScaleFactor: 2 });
    await pg.goto(FILE);
    await pg.waitForTimeout(900);
    await pg.evaluate(([t, m]) => {
      const T = window.SudokuCore._t;
      T.setSet('theme', t);
      if (m) T.setSet('hideMode', m);
    }, [s.theme, s.mode || null]);
    await pg.waitForTimeout(500);
    const out = path.resolve(__dirname, '..', 'shots', s.name + '.png');
    await pg.screenshot({ path: out });
    console.log('  -> ' + out);
    await pg.close();
  }
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
