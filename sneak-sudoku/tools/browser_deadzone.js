/* 死区扫描：在数字牌每个键上按 5×5 网格取样，报告哪些点没命中的是 .key */
const path = require('path');
const { chromium } = require('playwright-core');
const HTML = process.argv[2] || path.resolve(__dirname, '..', '..', 'SneakSudoku_原型.html');
const EXE = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SIZES = [[1200, 900], [1366, 700], [1024, 620], [1600, 1000]];

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  for (const [w, h] of SIZES) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.goto('file:///' + HTML.replace(/\\/g, '/'));
    await page.waitForTimeout(200);
    const out = await page.evaluate(() => {
      const pad = document.getElementById('pad');
      const keys = [...pad.children];
      const bad = [];
      keys.forEach((k, i) => {
        const r = k.getBoundingClientRect();
        for (let fy = 0; fy <= 1.001; fy += 0.25) {
          for (let fx = 0.1; fx <= 0.91; fx += 0.4) {
            const x = r.x + r.width * fx, y = r.y + r.height * fy;
            const e = document.elementFromPoint(x, y);
            const okk = e && e.closest && e.closest('.key') === k;
            if (!okk) bad.push(`key${i + 1} (${fx.toFixed(2)},${fy.toFixed(2)}) -> ${e ? (e.className || e.tagName) : 'null'}`);
          }
        }
        // 键与键之间的缝（键底边再往下 2px）
        if (i < 8) {
          const y = r.bottom + 2, x = r.x + r.width / 2;
          const e = document.elementFromPoint(x, y);
          if (e && e.closest && e.closest('.key')) { /* 缝里也能命中，没问题 */ }
          else bad.push(`gap  key${i + 1}/key${i + 2} 缝隙 -> ${e ? (e.className || e.tagName) : 'null'}`);
        }
      });
      // 数字牌整体是否超出可视区
      const pb = pad.getBoundingClientRect();
      return { bad, padTop: Math.round(pb.top), padBottom: Math.round(pb.bottom), vh: innerHeight, docH: document.documentElement.scrollHeight };
    });
    console.log(`\n=== ${w}x${h} === pad y:${out.padTop}-${out.padBottom} 视口高:${out.vh} 文档高:${out.docH}`);
    if (!out.bad.length) console.log('  无死区 ✓');
    else out.bad.forEach((b) => console.log('  ✗ ' + b));
    await page.close();
  }
  await browser.close();
})();
