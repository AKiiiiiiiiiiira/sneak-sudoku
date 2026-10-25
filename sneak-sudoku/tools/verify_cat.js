/* 像素猫验收：两处落点渲染 / 心情切换 / 办公皮肤灰化 / 布局未被顶坏 */
const path = require('path');
const { chromium } = require('playwright-core');
const HTML = process.argv[2] || path.resolve(__dirname, '..', 'ui', 'index.html');
const EXE = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOT = (n) => path.resolve(__dirname, '.tmp_cat_' + n + '.png');
let bad = 0;
const say = (ok, msg) => { console.log((ok ? '[OK] ' : '[NG] ') + msg); if (!ok) bad++; };

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const page = await browser.newPage({ viewport: { width: 384, height: 556 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('file:///' + HTML.replace(/\\/g, '/'));
  await page.waitForTimeout(600);

  // 1. 两处落点都有 SVG，且 rect 数量合理、fill 全部走 --cat-* 变量
  const base = await page.evaluate(() => {
    const grab = (id) => {
      const el = document.getElementById(id);
      if (!el) return null;
      const svg = el.querySelector('svg');
      const rects = el.querySelectorAll('rect');
      const fills = new Set([...rects].map((r) => r.getAttribute('fill')));
      const box = el.getBoundingClientRect();
      return {
        hasSvg: !!svg, rects: rects.length,
        fills: [...fills], w: box.width, h: box.height
      };
    };
    return { brand: grab('brandCat'), status: grab('statusCat') };
  });
  say(!!base.brand && base.brand.hasSvg, '品牌位 #brandCat 已注入 SVG');
  say(!!base.status && base.status.hasSvg, '状态位 #statusCat 已注入 SVG');
  say(base.brand && base.brand.rects > 100 && base.brand.rects < 200,
    '像素 rect 数量合理（brand=' + (base.brand && base.brand.rects) + '，全脸约 140）');
  say(base.brand && base.brand.fills.every((f) => f.startsWith('var(--cat-')),
    'fill 全部引用 --cat-* 变量（' + (base.brand && base.brand.fills.join(' ')) + '）');
  say(base.brand && Math.abs(base.brand.w - 16) < 0.5 && Math.abs(base.brand.h - 16) < 0.5,
    '品牌猫头 16x16（1:1 整数缩放，实际 ' + (base.brand && base.brand.w.toFixed(1)) + 'x' + (base.brand && base.brand.h.toFixed(1)) + '）');
  say(base.status && Math.abs(base.status.w - 16) < 0.5 && Math.abs(base.status.h - 16) < 0.5,
    '状态猫 16x16（1:1 整数缩放，实际 ' + (base.status && base.status.w.toFixed(1)) + 'x' + (base.status && base.status.h.toFixed(1)) + '）');
  await page.screenshot({ path: SHOT('idle') });

  // 2. 心情切换：drowsy 眼睛行被覆盖成横线，happy 有腮红，alarm 有汗滴
  //    （应用 JS 包在 IIFE 里，走 globalThis.SudokuCore._t 回归出口）
  const moods = await page.evaluate(() => {
    const _t = globalThis.SudokuCore._t;
    const rectsOf = () => [...document.getElementById('statusCat').querySelectorAll('rect')];
    const eyeRow = (m) => {
      _t.setCatMood(m);
      return rectsOf().filter((r) => r.getAttribute('y') === '8')
        .map((r) => r.getAttribute('x') + ':' + r.getAttribute('fill')).join(' ');
    };
    const out = {};
    out.idle = eyeRow('idle');
    out.drowsy = eyeRow('drowsy');
    out.alarm = eyeRow('alarm');
    _t.setCatMood('happy');
    out.happyBlush = rectsOf().some((r) => r.getAttribute('fill') === 'var(--cat-l)');
    out.moodNow = _t.catMoodNow();
    _t.setCatMood('idle');
    return out;
  });
  say(moods.idle.includes('var(--cat-e)'), 'idle 睁眼（眼睛用 --cat-e）：' + moods.idle);
  say(!moods.drowsy.includes('var(--cat-e)') && moods.drowsy.includes('var(--cat-o)'),
    'drowsy 眯眼（眼睛收成轮廓色横线）：' + moods.drowsy);
  say(moods.alarm.includes('var(--cat-e)'), 'alarm 瞪眼保留：' + moods.alarm);
  say(moods.happyBlush, 'happy 有腮红（--cat-l）');
  await page.evaluate(() => globalThis.SudokuCore._t.setCatMood('happy'));
  await page.screenshot({ path: SHOT('happy') });
  await page.evaluate(() => globalThis.SudokuCore._t.setCatMood('alarm'));
  await page.screenshot({ path: SHOT('alarm') });
  await page.evaluate(() => globalThis.SudokuCore._t.setCatMood('drowsy'));
  await page.screenshot({ path: SHOT('drowsy') });

  // 3. 布局未被顶坏：footrow2 高度仍在菜单行高附近，状态栏文本没被挤出
  const layout = await page.evaluate(() => {
    const row = document.getElementById('footrow');
    const st = document.getElementById('status');
    const cs = getComputedStyle(document.documentElement);
    return { rowH: row.getBoundingClientRect().height, menuh: cs.getPropertyValue('--menuh').trim(),
             stW: st.getBoundingClientRect().width, stOverflow: st.scrollWidth > st.clientWidth + 1 };
  });
  say(Math.abs(layout.rowH - parseFloat(layout.menuh)) < 3,
    'footrow2 高度没被顶坏（' + layout.rowH.toFixed(1) + 'px ≈ --menuh ' + layout.menuh + '）');
  say(layout.stW > 60, '状态栏仍有 ' + layout.stW.toFixed(0) + 'px 宽放文案');

  /* 量布局终态时禁掉入场动画 —— display none→block 会重启动画，
     getBoundingClientRect 可能读到 from 帧（-8px 位移）。 */
  await page.evaluate(() => {
    const st = document.createElement('style');
    st.textContent = '*{animation:none !important}';
    document.head.appendChild(st);
  });

  // 4d. 猫爪拍灯：三枚 .lamp 都画入了 8x8 爪印，且 on/off 透明度联动正确
  const paws = await page.evaluate(async () => {
    const lamps = [...document.querySelectorAll('#btnHint .lamp')];
    const base = lamps.map((l) => ({
      rects: l.querySelectorAll('rect').length,
      viewBox: l.querySelector('svg') ? l.querySelector('svg').getAttribute('viewBox') : null,
      on: l.classList.contains('on'),
    }));
    lamps[2].classList.remove('on');           // 模拟用掉一次
    await new Promise((r) => setTimeout(r, 320)); // 等 opacity 过渡走完
    const offOpacity = getComputedStyle(lamps[2]).opacity;
    lamps[2].classList.add('on');
    return { base, offOpacity };
  });
  say(paws.base.length === 3 && paws.base.every((p) => p.rects > 20 && p.rects < 60 && p.viewBox === '0 0 8 8'),
    '三枚猫爪印已画入（8x8，rects=' + paws.base.map((p) => p.rects).join('/') + '）');
  say(paws.base.every((p) => p.on) && parseFloat(paws.offOpacity) < 0.5,
    '用掉一枚爪印即灰化（off opacity=' + paws.offOpacity + '）');

  // 5. 办公伪装皮肤：猫灰化 + 降不透明度
  await page.evaluate(() => { document.body.dataset.theme = 'sheet'; });
  const dis = await page.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('statusCat'));
    return { filter: cs.filter, opacity: cs.opacity };
  });
  say(/grayscale/.test(dis.filter), '办公伪装皮肤下猫已灰化（filter=' + dis.filter + '）');
  say(parseFloat(dis.opacity) < 0.7, '办公伪装皮肤下猫已降调（opacity=' + dis.opacity + '）');
  await page.screenshot({ path: SHOT('sheet') });
  await page.evaluate(() => { document.body.dataset.theme = ''; });

  // 6. 页面无 JS 错误
  say(errs.length === 0, '全程无 pageerror' + (errs.length ? '（' + errs.join(' | ') + '）' : ''));

  await browser.close();
  console.log(bad === 0 ? 'ALL PASS' : bad + ' 项失败');
  process.exit(bad === 0 ? 0 : 1);
})();
