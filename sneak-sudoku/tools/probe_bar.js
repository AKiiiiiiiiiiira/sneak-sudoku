/* 顶栏两行结构探针：量 .bar / .barrow1 / .barrow2 的实际几何与计算样式。
   用法：node tools/probe_bar.js  （需先 build_index.py） */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const FILE = 'file:///' + path.join(ROOT, 'ui', 'index.html').replace(/\\/g, '/');

(async () => {
  const b = await chromium.launch({ channel: 'msedge', args: ['--force-device-scale-factor=1'] });
  const p = await b.newPage({ viewport: { width: 384, height: 528 } });
  await p.goto(FILE);
  await p.waitForTimeout(1800);
  // 模拟 Tauri 环境：.winctl 只在 html[data-shell="tauri"] 下 display:flex，
  // 浏览器预览里是隐藏的 —— 不切这个模式就量不到"窗口按钮靠右"这件事。
  await p.evaluate(() => {
    document.documentElement.dataset.shell = 'tauri';
    if (window.SudokuCore && window.SudokuCore._t) window.SudokuCore._t.layout();
  });
  await p.waitForTimeout(400);

  const out = await p.evaluate(() => {
    const cs = (el) => el ? getComputedStyle(el) : null;
    const r = (el) => el ? el.getBoundingClientRect() : null;
    const bar = document.getElementById('bar');
    const r1 = bar && bar.querySelector('.barrow1');
    const r2 = bar && bar.querySelector('.barrow2');
    const brand = bar && bar.querySelector('.brand');
    const wctl = bar && bar.querySelector('.winctl');
    const sw = document.getElementById('hideSw');
    const setb = document.getElementById('btnSettingsTop');
    const diff = document.getElementById('diff');
    const rnd = document.getElementById('btnRandomTop');
    return {
      barDir: cs(bar) && cs(bar).flexDirection,
      barWrap: cs(bar) && cs(bar).flexWrap,
      barRect: r(bar) && { x: r(bar).x, y: r(bar).y, w: r(bar).width, h: r(bar).height },
      row1: r1 && { y: r1.getBoundingClientRect().y, h: r1.getBoundingClientRect().height,
                    w: r1.getBoundingClientRect().width },
      row2: r2 && { y: r2.getBoundingClientRect().y, h: r2.getBoundingClientRect().height,
                    w: r2.getBoundingClientRect().width },
      // 关键：两行的 y 是否真的不同（不同 = 真的分了两行）
      two_rows: r1 && r2
        ? Math.abs(r1.getBoundingClientRect().y - r2.getBoundingClientRect().y) > 1
        : null,
      brand: r(brand) && { x: r(brand).x, y: r(brand).y },
      wctl: r(wctl) && { x: r(wctl).x, y: r(wctl).y,
                         right: r(wctl).right },
      wctl_meta_margin: (function () {
        const m = r1 && r1.querySelector('.meta');
        return m ? getComputedStyle(m).marginLeft : null;
      })(),
      setb: r(setb) && { x: r(setb).x, y: r(setb).y },
      diff: r(diff) && { x: r(diff).x, y: r(diff).y },
      rnd: r(rnd) && { x: r(rnd).x, y: r(rnd).y },
      sw: r(sw) && { x: r(sw).x, y: r(sw).y, right: r(sw).right },
      bar_right: r(bar) && r(bar).right,
    };
  });
  console.log(JSON.stringify(out, null, 2));

  await p.screenshot({ path: path.join(ROOT, 'tools', '_bar_top.png'), clip: { x: 0, y: 0, width: 384, height: 120 } });
  await b.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
