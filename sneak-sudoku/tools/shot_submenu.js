/**
 * shot_submenu.js —— 给「右击菜单二级项」拍观感截图
 *
 * 二级菜单的展开/翻转/选中态是纯前端 CSS 行为，浏览器里看最准
 * （真机窗口只有 384 宽，截不到菜单溢出到窗口外的部分）。
 *
 * 跑法：
 *   cd "C:/Users/AKira/WorkBuddy/Sneak Sudoku/sneak-sudoku"
 *   export NODE_PATH="C:/Users/AKira/.workbuddy/binaries/node/workspace/node_modules"
 *   node tools/shot_submenu.js
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const PAGE = 'file:///' + path.join(ROOT, 'ui', 'index.html').replace(/\\/g, '/');
const OUT = path.join(ROOT, 'shots');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async function () {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({
    executablePath: CHROME,
    args: ['--allow-file-access-from-files', '--force-device-scale-factor=2'],
  });
  const page = await browser.newPage({ viewport: { width: 900, height: 720 } });
  const errs = [];
  page.on('pageerror', e => errs.push(String(e)));

  await page.goto(PAGE, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.SudokuCore, null, { timeout: 30000 });
  await sleep(600);

  // 视口比窗口大，把窗口摆到中间，右击菜单就有向四周展开的余地
  await page.evaluate(() => {
    const a = document.getElementById('app');
    a.style.position = 'absolute';
    a.style.left = '260px';
    a.style.top = '90px';
    a.style.right = 'auto';
    a.style.bottom = 'auto';
    a.style.width = '384px';
    a.style.height = '556px';
  });
  await sleep(200);

  async function shot(name, note) {
    const f = path.join(OUT, name);
    await page.screenshot({ path: f });
    console.log('  写出 ' + path.relative(ROOT, f) + (note ? '   ' + note : ''));
  }

  // 1. 主菜单（关掉二级）
  await page.mouse.move(20, 20);
  await sleep(80);
  await page.evaluate(() => window.SudokuCore._t.openMenu(30, 120));
  await sleep(200);
  await shot('submenu-1-main.png', '主菜单，「大小」「窗口透明度」右侧带 ▸');

  // 2. 悬停「大小」→ 展开 4 档
  const sizeRow = await page.evaluate(() => {
    const r = Array.from(document.querySelectorAll('#menu .mi'))
                    .filter(x => /大小/.test(x.textContent))[0];
    if (!r) return null;
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  if (sizeRow) {
    await page.mouse.move(sizeRow.x, sizeRow.y);
    await sleep(300);
    await shot('submenu-2-size.png', '「大小」二级菜单展开（S/M/L/XL，默认 M）');
  }

  // 3. 悬停「窗口透明度」→ 展开 8 档（切过去时二级应换成透明度的档位）
  const opRow = await page.evaluate(() => {
    const r = Array.from(document.querySelectorAll('#menu .mi'))
                    .filter(x => /窗口透明度/.test(x.textContent))[0];
    if (!r) return null;
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  if (opRow) {
    await page.mouse.move(opRow.x, opRow.y);
    await sleep(300);
    await shot('submenu-3-opacity.png', '「窗口透明度」二级菜单（30%…100%）');
  }

  // 4. 选 70% 后的状态：再打开菜单，透明度应勾在 70%
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#submenu .mi'));
    rows.filter(x => x.textContent.indexOf('70%') >= 0)[0].click();
  });
  await sleep(300);
  await page.mouse.move(20, 20);
  await sleep(100);
  await page.evaluate(() => window.SudokuCore._t.openMenu(30, 120));
  await sleep(150);
  const opRow2 = await page.evaluate(() => {
    const r = Array.from(document.querySelectorAll('#menu .mi'))
                    .filter(x => /窗口透明度/.test(x.textContent))[0];
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  if (opRow2) {
    await page.mouse.move(opRow2.x, opRow2.y);
    await sleep(300);
    await shot('submenu-4-picked.png', '选过 70% 后再打开，选中态跟着走');
  }

  // 5. 越界翻转：菜单贴最右，二级应改挂左侧
  // 窄视口才真正触发翻转条件（sub.left + sub.width > innerWidth - 6）。
  // 900px 宽视口下主菜单自身被钳到 ~220px 处，右侧还剩 ~570px，
  // 放得下 150px 的二级菜单，所以不会翻 —— 这不是 bug。
  // 这里把视口临时收窄到 420px 模拟真实小屏。
  await page.setViewportSize({ width: 420, height: 720 });
  await sleep(200);
  await page.mouse.move(20, 20);
  await sleep(100);
  await page.evaluate(() => {
    const T = window.SudokuCore._t;
    T.WIN.opacityBase = 1.0; T.applyCfg();
    T.openMenu(window.innerWidth - 8, 260);
  });
  await sleep(200);
  const flipRow = await page.evaluate(() => {
    const r = Array.from(document.querySelectorAll('#menu .mi'))
                    .filter(x => /大小/.test(x.textContent))[0];
    if (!r) return null;
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  if (flipRow) {
    await page.mouse.move(flipRow.x, flipRow.y);
    await sleep(300);
    const flip = await page.evaluate(() => {
      const m = document.getElementById('menu').getBoundingClientRect();
      const s = document.getElementById('submenu').getBoundingClientRect();
      return {
        // 翻到左侧 = 二级左缘跑到主菜单左缘左边。
        // 不能拿「二级右缘 <= 主菜单左缘」当判据：openSub 定位是
        // left = r.left - w + 3，末尾那个 +3 就是故意留的 3px 视觉重叠，
        // 右缘总会比主菜单左缘大一点点，用右缘判会永远判不出翻转。
        flipped: s.left < m.left,
        // 无论翻没翻，都必须完整落在视口内
        inViewport: s.left >= 0 && s.right <= window.innerWidth + 1,
        sLeft: Math.round(s.left), sRight: Math.round(s.right),
        mLeft: Math.round(m.left), mRight: Math.round(m.right),
        vw: window.innerWidth,
      };
    });
    await shot('submenu-5-flip.png',
      '窄视口(420px)下贴右缘 → 二级翻到左侧  ' + JSON.stringify(flip));
    if (!flip.flipped) console.log('  [!] 窄视口下仍未翻转，需检查 openSub 的越界判定');
    if (!flip.inViewport) console.log('  [!] 二级菜单溢出视口');
  }
  await page.setViewportSize({ width: 900, height: 720 });
  await sleep(200);

  await page.evaluate(() => window.SudokuCore._t.closeMenu());
  await sleep(200);
  await shot('submenu-6-clean.png', '收起后状态栏（大小 M / 透明度回到 100%）');

  console.log(errs.length ? '\n页面 JS 错误：\n  ' + errs.join('\n  ') : '\n页面无 JS 错误');
  await browser.close();
})();
