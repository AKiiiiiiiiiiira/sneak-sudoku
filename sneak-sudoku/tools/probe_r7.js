/* 拍右击菜单（游戏内）+ 设置页，用于定位本轮 BUG */
const { chromium } = require('playwright-core');
const path = require('path');
const FILE = 'file:///' + path.resolve(__dirname, '..', 'ui', 'index.html').replace(/\\/g, '/');
const EXE = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

(async () => {
  const b = await chromium.launch({ executablePath: EXE, headless: true });
  const pg = await b.newPage({ viewport: { width: 460, height: 600 }, deviceScaleFactor: 2 });
  await pg.goto(FILE);
  await pg.waitForTimeout(900);

  // 右击菜单 —— 用真实路径：派发 contextmenu 到棋盘
  await pg.evaluate(() => {
    const cell = document.querySelector('.cell');
    const r = cell.getBoundingClientRect();
    cell.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
    }));
  });
  await pg.waitForTimeout(400);
  const menuText = await pg.evaluate(() => {
    const m = document.getElementById('menu');
    return m && !m.hidden ? m.innerText : '(menu not open)';
  });
  console.log('  ---- 右击菜单内容 ----\n' + menuText + '\n  ------------------------');
  await pg.screenshot({ path: path.resolve(__dirname, '..', 'shots', 'r7_menu.png') });

  // 打开设置页
  await pg.evaluate(() => { window.SudokuCore._t.closeMenu(); });
  await pg.evaluate(() => {
    const T = window.SudokuCore._t;
    T.openSettings();
  });
  await pg.waitForTimeout(400);
  const setText = await pg.evaluate(() => {
    const c = document.querySelector('#setOverlay .card');
    return c ? c.innerText : '(no card)';
  });
  console.log('  ---- 设置页内容 ----\n' + setText + '\n  ------------------------');
  await pg.screenshot({ path: path.resolve(__dirname, '..', 'shots', 'r7_settings.png') });

  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
