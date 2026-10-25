/* 真浏览器探针：量出数字牌 9 个键的真实几何位置，并对每个键做左击/右击验证。
   用法: node browser_probe.js [html路径]                                        */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const HTML = process.argv[2] ||
  path.resolve(__dirname, '..', '..', 'SneakSudoku_原型.html');
const EXE = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto('file:///' + HTML.replace(/\\/g, '/'));
  await page.waitForTimeout(300);

  // ---- 几何：每个键的 box、键中心点、以及中心点实际命中的元素 ----
  const geo = await page.evaluate(() => {
    const pad = document.getElementById('pad');
    const keys = [...pad.children];
    const pb = pad.getBoundingClientRect();
    return {
      pad: { x: pb.x, y: pb.y, w: pb.width, h: pb.height },
      keys: keys.map((k, i) => {
        const r = k.getBoundingClientRect();
        const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        return {
          n: i + 1,
          box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
          hit: hit ? (hit.className || hit.tagName) : 'null',
          hitIsKey: !!(hit && hit.closest && hit.closest('.key'))
        };
      })
    };
  });
  console.log('pad box:', JSON.stringify(geo.pad));
  geo.keys.forEach((k) => console.log(
    `  key ${k.n}: box=${JSON.stringify(k.box)} 中心命中=${k.hit} ${k.hitIsKey ? 'OK' : '✗ 没命中 key!'}`
  ));

  // ---- 逐个键：选中一个空格 → 右击该键 → 看笔记有没有写进去 ----
  const padBox = geo.pad;
  const res = [];
  for (let n = 1; n <= 9; n++) {
    const r = await page.evaluate(() => {
      // 找一个非预设的空格
      const cells = [...document.querySelectorAll('.cell')];
      const c = cells.find((x) => !x.classList.contains('given'));
      c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      return [...document.querySelectorAll('.cell')].indexOf(c);
    });
    const kb = geo.keys[n - 1].box;
    const cx = kb[0] + kb[2] / 2, cy = kb[1] + kb[3] / 2;
    // 用真实鼠标右击（会走 contextmenu 冒泡 + elementFromPoint 命中测试）
    await page.mouse.click(cx, cy, { button: 'right' });
    await page.waitForTimeout(30);
    const st = await page.evaluate((idx) => {
      const c = document.querySelectorAll('.cell')[idx];
      const notes = [...c.querySelectorAll('.notes i')].map((i) => i.className);
      const menuOpen = !document.getElementById('menu').hidden;
      return { val: c.querySelector('.v').textContent, on: notes.filter((x) => x).length, menuOpen };
    }, r);
    res.push({ n, cell: r, ...st });
    console.log(`右击 key ${n} → 笔记数=${st.on} 答案="${st.val}" 菜单弹出=${st.menuOpen}` +
      (st.menuOpen ? '  ✗ 变成了菜单！' : (st.on ? ' ✓' : ' ✗ 没写进去')));
    if (st.menuOpen) await page.keyboard.press('Escape');
  }

  console.log('\n页面错误:', errs.length ? errs.join('\n') : '无');
  await browser.close();
})();
