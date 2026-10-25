/**
 * verify_i18n.js —— 多语言接线后的浏览器回归
 *
 * 跑法（Windows Git Bash）：
 *   cd "C:/Users/AKira/WorkBuddy/Sneak Sudoku/sneak-sudoku"
 *   export NODE_PATH="C:/Users/AKira/.workbuddy/binaries/node/workspace/node_modules"
 *   node tools/verify_i18n.js
 *
 * 验的是「接线」而不是「翻译质量」：
 *   A 中文（默认）下界面一切照旧，词条表不生效
 *   B 切成 en-US 并 reload 后，静态 HTML 与动态文案都真的变成英文
 *   C 游戏名 Sneak Sudoku 在任何语言下都不被翻译
 *   D 拼接碎片的首尾空格没被吃掉（不出现 Used5times 这类粘连）
 *   E 八种语言都能装载，且没有词条导致 JS 报错
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'ui', 'index.html');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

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
  const errors = [];
  let page = null;

  /* 语言必须在**应用脚本之前**写进 localStorage。
     不能用「先 goto 再 setItem 再 reload」：页面有 beforeunload 回写
     （saveGame + saveSettings），reload 时旧页面的存档会把我们刚写的
     lang 覆盖掉 —— 那个回写本身是对的，是测试姿势不对。 */
  async function boot(lang) {
    if (page) await page.close();
    const ctx = await browser.newContext({ viewport: { width: 384, height: 556 } });
    if (lang) {
      await ctx.addInitScript((lg) => {
        try {
          localStorage.setItem('sneak.settings.v1',
            JSON.stringify({ cfg: { lang: lg }, win: {} }));
        } catch (e) {}
      }, lang);
    }
    page = await ctx.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto('file:///' + HTML.replace(/\\/g, '/'));
    await page.waitForFunction(() => window.SudokuCore && window.SudokuCore._t.el().board);
  }

  /* ---------------- A 默认中文 ---------------- */
  group('A 默认（zh-CN）不受影响');
  await boot(null);
  ok(await page.evaluate(() => window.SudokuCore._t.lang()) === 'zh-CN', '当前语言为 zh-CN');
  ok(await page.evaluate(() => window.SudokuCore._t.tr('设置')) === '设置', 'zh-CN 下 tr() 原样返回');
  ok(await page.evaluate(() => (document.getElementById('btnSettingsTop') || {}).title === '设置'),
     '静态 HTML 的 title 仍是中文');
  const zhStatus = await page.evaluate(() => document.getElementById('status').textContent);
  ok(/[\u4e00-\u9fff]/.test(zhStatus), '状态栏是中文：' + zhStatus);

  /* ---------------- B 切成英文 ---------------- */
  group('B 切到 en-US 后整页换语言');
  await boot('en-US');
  const langNow = await page.evaluate(() => window.SudokuCore._t.lang());
  ok(langNow === 'en-US', '当前语言为 en-US（实际 ' + langNow + '）');
  ok(await page.evaluate(() => document.documentElement.lang) === 'en-US', '<html lang> 跟着变');

  const titleSettings = await page.evaluate(() => (document.getElementById('btnSettingsTop') || {}).title);
  ok(titleSettings === 'Options', '静态 HTML 的 title 已翻译：' + titleSettings);

  ok(await page.evaluate(() => /New game|Seed|Sneak Sudoku/i.test(document.body.innerText)),
     '页面里出现英文文案');
  /* 允许两处刻意保留的中文：① 语言下拉框显示的是各语言**本名**
     （简体中文 / 日本語 / 한국어 …），本来就不该跟着界面语言变。
     ② <script> 的正文是代码不是文案。 */
  const zhLeft = await page.evaluate(() => {
    const native = new Set();
    document.querySelectorAll('select').forEach(s => {
      Array.prototype.forEach.call(s.options, o => native.add(o.textContent.trim()));
    });
    const out = [];
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
    let n;
    while ((n = w.nextNode())) {
      const p = n.parentNode && n.parentNode.nodeName;
      if (p === 'SCRIPT' || p === 'STYLE') continue;
      const v = n.nodeValue.trim();
      if (!v || native.has(v)) continue;
      if (/[\u4e00-\u9fff]{4,}/.test(v)) out.push(v.slice(0, 50));
    }
    return out;
  });
  ok(zhLeft.length === 0, '除语言本名外没有成段中文残留', zhLeft.join(' | '));

  // 动态文案：点一次提示，看状态栏是不是英文
  await page.evaluate(() => window.SudokuCore._t.hint());
  const enStatus = await page.evaluate(() => document.getElementById('status').textContent);
  ok(!/[\u4e00-\u9fff]/.test(enStatus), '动态状态栏已翻译：' + enStatus);

  /* ---------------- C 锁定项 ---------------- */
  group('C Sneak Sudoku 永不翻译');
  const packs = await page.evaluate(() => window.SudokuCore._t.I18N_PACKS);
  let lockedOk = true, badSample = '';
  for (const lg of Object.keys(packs)) {
    for (const [k, v] of Object.entries(packs[lg])) {
      if (k.indexOf('Sneak Sudoku') >= 0 && v.indexOf('Sneak Sudoku') < 0) {
        lockedOk = false; badSample = lg + ': ' + k + ' -> ' + v;
      }
    }
  }
  ok(lockedOk, '含游戏名的词条在所有语言里都保留 Sneak Sudoku', badSample);
  ok(await page.evaluate(() => window.SudokuCore._t.tr('退出 Sneak Sudoku')) === 'Quit Sneak Sudoku',
     'en-US 下「退出 Sneak Sudoku」= Quit Sneak Sudoku');
  const title = await page.title();
  ok(title === 'Sneak Sudoku', '窗口标题仍是 Sneak Sudoku');

  /* ---------------- D 拼接碎片空格 ---------------- */
  group('D 拼接碎片的首尾空格');
  const frags = await page.evaluate(() => {
    const tr = window.SudokuCore._t.tr;
    return { a: tr('用了 ') + 3 + tr(' 次（剩 ') + 2 + tr(' 次未用）') };
  });
  ok(/Used\s+3\s+/.test(frags.a), '碎片拼接没粘连：' + JSON.stringify(frags.a));

  /* ---------------- E 八种语言都装得上 ---------------- */
  group('E 八种语言依次装载');
  const langs = await page.evaluate(() => window.SudokuCore._t.LANG_OPTS.map(o => o[0]));
  for (const lg of langs) {
    if (lg === 'zh-CN') continue;
    await boot(lg);
    const got = await page.evaluate(() => window.SudokuCore._t.lang());
    const txt = await page.evaluate(() => document.body.innerText);
    const nonAsciiOrLatin = txt.replace(/\s/g, '').length > 20;
    ok(got === lg && nonAsciiOrLatin && txt.indexOf('Sneak Sudoku') >= 0,
       lg + ' 装载正常（' + got + '，页面非空且保留游戏名）');
  }

  group('F 运行期无 JS 报错');
  ok(errors.length === 0, '控制台无报错', errors.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n通过 ' + pass + ' / 失败 ' + fail);
  if (fail) { console.log('\n失败项：'); failures.forEach(f => console.log('  · ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
