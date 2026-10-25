/* 躲边标签观感截图 —— 策划 B 的「边框会有个小标签写着游戏名称」
 *
 * 浏览器里没有真窗口可贴边，所以这里直接把 body 的状态属性摆成
 * Rust 贴边之后的样子（data-hidden=1 + data-edge=左/右/上/下），
 * 截的是标签本身的观感：竖排/横排、强调色条、文字可读性。
 *
 * 用法：node tools/shot_edgetag.js
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const HTML = 'file:///' + path.resolve(__dirname, '..', 'ui', 'index.html')
  .replace(/\\/g, '/').replace(/^\//, '');
const OUT = path.resolve(__dirname, '..', 'shots');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch({ channel: 'msedge' });
  const p = await b.newPage({ viewport: { width: 1100, height: 720 } });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(HTML);
  await p.waitForTimeout(1200);

  // 1) 未贴边：标签不该出现（基线对照）
  await p.evaluate(() => window.SudokuCore._t.resetSettings());
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, 'edgetag-0-normal.png') });

  // 2) 四条边各截一张
  const edges = ['left', 'right', 'top', 'bottom'];
  for (const e of edges) {
    await p.evaluate((edge) => {
      const T = window.SudokuCore._t;
      T.setSet('hideMode', 'edge');
      T.setSet('edgeLabel', 1);
      T.Bridge.hidden = true;
      T.setLastEdge(edge);
      T.syncEdgeTag();
    }, e);
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(OUT, 'edgetag-' + e + '.png') });
  }

  // 3) 弹出中间态：策划要求「棋盘弹出过程中标签从 100×20 变成 100×0，
  //    然后暂时消失」—— data-tag="out" 就是那个过渡态，必须截到。
  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    T.Bridge.hidden = true;
    T.setLastEdge('left');
    T.syncEdgeTag();
    document.body.dataset.tag = 'out';
    // 过渡进行到一半时截，才看得到"标签正在收窄"
    const tag = document.getElementById('edgetag');
    tag.style.transition = 'width 3000ms linear, height 3000ms linear';
  });
  await p.waitForTimeout(1400);
  await p.screenshot({ path: path.join(OUT, 'edgetag-popping.png') });
  await p.evaluate(() => {
    document.getElementById('edgetag').style.transition = '';
    delete document.body.dataset.tag;
  });

  // 3b) 弹出完成：标签彻底消失（厚度 0）
  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.Bridge.hidden = true;
    T.setLastEdge('left');
    T.syncEdgeTag();
    document.body.dataset.tag = 'out';
  });
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(OUT, 'edgetag-gone.png') });

  // 4) 隐身模式：原地变透明（鼠标移出后）
  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'stealth');
    T.setSet('stealthPct', 40);
    T.Bridge.hidden = false;
    T.setLastEdge('');
    T.syncEdgeTag();
    T.onLeave();
  });
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(OUT, 'stealth-40-idle.png') });

  // 5) 隐身 20% 档
  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('stealthPct', 20);
    T.syncOpacity();
  });
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(OUT, 'stealth-20-idle.png') });

  /* 5b) 新主题「表格」：模拟 Excel 配色（#217346 / #F3F3F3 / #E6E6E6 / #FFF）
     目的是"看起来像一张表格而不像游戏"。截两张：正常 + 贴边态。 */
  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    T.setSet('stealthPct', 60);
    T.setSet('theme', 'sheet');
    T.onEnter();
  });
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(OUT, 'theme-sheet.png') });
  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.Bridge.hidden = true;
    T.setLastEdge('right');
    T.syncEdgeTag();
  });
  await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(OUT, 'theme-sheet-edgetag.png') });
  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.Bridge.hidden = false;
    T.setLastEdge('');
    T.setSet('theme', 'classic');
    T.syncEdgeTag();
    T.syncOpacity();
  });

  // 6) 设置页：隐藏与热键组
  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.setSet('hideMode', 'edge');
    T.openSettings();
  });
  await p.waitForTimeout(500);
  // 设置面板比视口矮，隐藏组在列表下半。滚过去再截，
  // 否则截到的只有「外观」几组，看不到 ④⑤⑥ 新增的那几行。
  // 滚动容器是 .card（max-height:86%; overflow:auto），不是 #setBody。
  await p.evaluate(() => {
    const card = document.querySelector('#setOverlay .card');
    const row = document.querySelector('#setBody .srow[data-key="hideMode"]');
    if (card && row) card.scrollTop = row.offsetTop - 40;
  });
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(OUT, 'settings-hide-group.png') });

  await p.evaluate(() => {
    const T = window.SudokuCore._t;
    T.closeSettings();
    T.resetSettings();
  });
  await p.waitForTimeout(200);

  console.log('截图已写入 ' + OUT);
  console.log('页面错误：' + (errs.length ? errs.join('; ') : '无'));
  await b.close();
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
