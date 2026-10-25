const { chromium } = require('playwright-core');
const path = require('path');

const fileUrl = 'file://' + path.resolve(__dirname, '../ui/index.html');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 384, height: 556 } });
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(fileUrl, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);

  async function setShell(s) {
    await page.evaluate((s) => { document.documentElement.dataset.shell = s; }, s);
  }
  async function setTheme(t) {
    await page.evaluate((t) => { document.body.dataset.theme = t; window.dispatchEvent(new Event('resize')); }, t);
  }

  const out = {};

  // ---- BUG① 午夜背景 ----
  await setShell('tauri');
  await setTheme('midnight');
  await page.waitForTimeout(100);
  out.midnight = await page.evaluate(() => {
    const app = document.querySelector('.app');
    const r = app.getBoundingClientRect();
    const cs = getComputedStyle(app);
    const bcs = getComputedStyle(document.body);
    return {
      appRect: { x: r.x, y: r.y, w: Math.round(r.width), h: Math.round(r.height) },
      appBg: cs.backgroundColor,
      appBgImage: cs.backgroundImage,
      bodyBg: bcs.backgroundColor,
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      appFillViewport: (Math.round(r.width) >= 380 && Math.round(r.height) >= 550),
    };
  });

  // ---- BUG② 默认UI（340 宽）显示不全 ----
  await setShell('tauri');
  await setTheme('classic');
  await page.setViewportSize({ width: 340, height: 556 });
  await page.waitForTimeout(150);
  out.small340 = await page.evaluate(() => {
    const bar = document.querySelector('.bar');
    const vis = (sel) => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom), inView: r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1 && r.width > 0 };
    };
    return {
      barScrollW: bar.scrollWidth, barClientW: bar.clientWidth,
      barOverflow: bar.scrollWidth > bar.clientWidth + 1,
      timer: vis('#timer'), guide: vis('#guideBtn'), btnNew: vis('#btnNew'),
      diff: vis('#diff'), vpW: window.innerWidth,
    };
  });

  // ---- BUG③ 表格绿条 full-bleed ----
  await setTheme('sheet');
  await page.setViewportSize({ width: 384, height: 556 });
  await page.waitForTimeout(100);
  out.sheet = await page.evaluate(() => {
    const app = document.querySelector('.app');
    const bar = document.querySelector('.bar');
    const ar = app.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    return {
      appLeft: Math.round(ar.left), appTop: Math.round(ar.top),
      barLeft: Math.round(br.left), barTop: Math.round(br.top),
      barRight: Math.round(br.right), appRight: Math.round(ar.right),
      bleedLeftGap: Math.round(br.left - ar.left),
      bleedRightGap: Math.round(ar.right - br.right),
      bleedTopGap: Math.round(br.top - ar.top),
      barBg: getComputedStyle(bar).backgroundColor,
    };
  });

  out.consoleErrors = errs;
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
})().catch(e => { console.error('DIAG FAIL', e); process.exit(1); });
