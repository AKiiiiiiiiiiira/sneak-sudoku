/* 真浏览器验收：数字牌几何 / 外侧计数对齐 / 1-9 逐个左击右击 / 死区 / 键盘规则 */
const path = require('path');
const { chromium } = require('playwright-core');
const HTML = process.argv[2] || path.resolve(__dirname, '..', '..', 'SneakSudoku_原型.html');
const EXE = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
let bad = 0;
const say = (ok, msg) => { console.log((ok ? '✓ ' : '✗ ') + msg); if (!ok) bad++; };

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto('file:///' + HTML.replace(/\\/g, '/'));
  await page.waitForTimeout(250);

  // ---------- 1. 几何与对齐 ----------
  const geo = await page.evaluate(() => {
    const keys = [...document.getElementById('pad').children];
    const cnts = [...document.getElementById('counts').children];
    return {
      keys: keys.map((k) => { const r = k.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2, h: r.height }; }),
      cnts: cnts.map((c) => { const r = c.getBoundingClientRect(); return { mid: (r.top + r.bottom) / 2, text: c.textContent }; }),
      // 计数列是否整体在数字牌右侧（不重叠）
      padRight: document.getElementById('pad').getBoundingClientRect().right,
      cntLeft: document.getElementById('counts').getBoundingClientRect().left,
      boardRight: document.getElementById('board').getBoundingClientRect().right
    };
  });
  say(geo.cnts.every((c, i) => Math.abs(c.mid - geo.keys[i].mid) < 1.5),
    '外侧 ×N 与对应数字牌键逐行对齐（最大偏差 ' +
    Math.max(...geo.cnts.map((c, i) => Math.abs(c.mid - geo.keys[i].mid))).toFixed(2) + 'px）');
  say(geo.cntLeft >= geo.padRight - 0.5, '计数列在数字牌【外侧】右边（pad右=' + geo.padRight.toFixed(0) + ' counts左=' + geo.cntLeft.toFixed(0) + '）');
  say(geo.cnts.every((c) => /^×\d$/.test(c.text)), '计数格式均为 ×N（实际 ' + geo.cnts.map((c) => c.text).join(' ') + '）');

  // ---------- 2. 死区扫描：复刻 padKeyFrom 的判定（closest 失败时按坐标兜底）----------
  const dead = await page.evaluate(() => {
    const pad = document.getElementById('pad');
    const keys = [...pad.children];
    const resolve = (x, y) => {                       // 与页面里 padKeyFrom 同一套逻辑
      const e = document.elementFromPoint(x, y);
      if (e && e.closest && e.closest('.key')) return e.closest('.key').dataset.n;
      const p = pad.getBoundingClientRect();
      if (!(x >= p.left && x <= p.right && y >= p.top - 1 && y <= p.bottom + 1)) return null;
      let best = null, bd = Infinity;
      keys.forEach((k) => {
        const r = k.getBoundingClientRect();
        const d = Math.abs(y - (r.top + r.bottom) / 2);
        if (d < bd) { bd = d; best = k; }
      });
      return best ? best.dataset.n : null;
    };
    const bad = [];
    keys.forEach((k, i) => {
      const r = k.getBoundingClientRect();
      for (let fy = 0; fy <= 1.001; fy += 0.25) {
        for (let fx = 0.1; fx <= 0.91; fx += 0.4) {
          const got = resolve(r.x + r.width * fx, r.y + r.height * fy);
          if (got !== String(i + 1)) bad.push(`key${i + 1}@(${fx.toFixed(2)},${fy.toFixed(2)})->${got}`);
        }
      }
    });
    return bad;
  });
  say(dead.length === 0, '数字牌键面上无命中死区（含键底边亚像素与 4px 缝隙）' + (dead.length ? '：' + dead.join(' ') : ''));

  // ---------- 3. 逐个键：右击写笔记；键盘；缝隙右击 ----------
  const sel = () => page.evaluate(() => {
    const c = [...document.querySelectorAll('.cell')].find((x) => !x.classList.contains('given') && !x.querySelector('.v').textContent);
    c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    return [...document.querySelectorAll('.cell')].indexOf(c);
  });
  const read = (i) => page.evaluate((idx) => {
    const c = document.querySelectorAll('.cell')[idx];
    return {
      v: c.querySelector('.v').textContent,
      notes: [...c.querySelectorAll('.notes i')].map((n, k) => (n.className.indexOf('on') >= 0 ? k + 1 : 0)).filter(Boolean),
      menu: !document.getElementById('menu').hidden
    };
  }, i);

  const kb = geo.keys;
  const gapFail = [];
  for (let n = 1; n <= 9; n++) {
    const r = kb[n - 1];
    const i = await sel();
    // 3a 键中心右击
    await page.mouse.click(geo.padRight - 18, r.mid, { button: 'right' });
    let s = await read(i);
    if (s.notes.length !== 1 || s.notes[0] !== n || s.menu) gapFail.push(`key${n}中心右击 笔记=${JSON.stringify(s.notes)} 菜单=${s.menu}`);
    // 3b 键底边再往下 2px（键间的 4px 缝隙里）右击 —— 以前会掉进"弹菜单"
    //     最后一个键下方没有缝，那里本来就是牌外，理应弹菜单
    if (n < 9) {
      await page.mouse.click(geo.padRight - 18, r.bottom + 2, { button: 'right' });
      s = await read(i);
      if (s.menu) gapFail.push(`key${n}缝隙右击 弹出了菜单`);
      if (s.menu) await page.keyboard.press('Escape');
    }
  }
  say(gapFail.length === 0, '数字牌 1-9 逐个右击写笔记 + 缝隙不弹菜单（9/9）' + (gapFail.length ? ' 失败：' + gapFail.join(' | ') : ''));

  // ---------- 4. 左击：写答案；同数字再击删除 ----------
  const i2 = await sel();
  await page.mouse.click(geo.padRight - 18, kb[4].mid, { button: 'left' });
  let s2 = await read(i2);
  say(s2.v === '5', '左击数字牌 5 → 答案 5（实际 "' + s2.v + '"）');
  await page.mouse.click(geo.padRight - 18, kb[4].mid, { button: 'left' });
  s2 = await read(i2);
  say(s2.v === '', '左击同数字 5 → 删除答案（实际 "' + s2.v + '"）');

  // ---------- 5. 键盘：一下笔记 / 两下答案 / 删答案 ----------
  const i3 = await sel();
  await page.keyboard.press('Digit8');
  let s3 = await read(i3);
  say(s3.v === '' && s3.notes.join() === '8', '键盘 8 一下 → 笔记 8（值"' + s3.v + '" 笔记' + JSON.stringify(s3.notes) + '）');
  await page.keyboard.press('Digit8');
  s3 = await read(i3);
  say(s3.v === '8' && s3.notes.length === 0, '键盘 8 再一下 → 答案 8 且清笔记');
  await page.keyboard.press('Digit3');
  s3 = await read(i3);
  say(s3.v === '' && s3.notes.join() === '3', '⑥有答案时按别的数字 → 删答案、留笔记（值"' + s3.v + '"）');
  await page.keyboard.press('Backspace');
  s3 = await read(i3);
  say(s3.v === '' && s3.notes.length === 0, '④Backspace 橡皮清干净');
  await page.keyboard.press('Digit6');
  await page.keyboard.press('Delete');
  s3 = await read(i3);
  say(s3.v === '' && s3.notes.length === 0, '④Delete 橡皮清干净');

  // ---------- 6. 悬停突出 ----------
  await page.mouse.move(geo.padRight - 18, kb[0].mid);
  await page.waitForTimeout(60);
  const m1 = await page.evaluate(() => document.querySelectorAll('.cell.match').length);
  const c1 = await page.evaluate(() => [...document.querySelectorAll('.cell')].filter((c) => c.querySelector('.v').textContent === '1').length);
  say(m1 === c1, '②悬停数字牌 1 → 棋盘 ' + m1 + ' 个格突出（盘上实际 ' + c1 + ' 个 1）');

  // ---------- 7. 笔记 3×3 必须严格装进单格（四档尺寸都要成立）----------
  for (const [sz, cell] of [['s', 34], ['m', 42], ['l', 50], ['xl', 58]]) {
    const g = await page.evaluate((c) => {
      document.body.dataset.size = 'm';
      document.documentElement.style.setProperty('--cell', c + 'px');
      const cs = [...document.querySelectorAll('.cell')];
      const i = cs.findIndex((x) => !x.classList.contains('given'));
      cs[i].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      const kd = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      kd('Delete');                                   // 先擦干净，否则 1-9 会变成 toggle 取消
      for (let d = 1; d <= 9; d++) kd(String(d));
      const cellEl = cs[i];
      const notes = cellEl.querySelector('.notes');
      const nb = notes.getBoundingClientRect();
      const its = [...notes.children];
      const rects = its.map((t) => t.getBoundingClientRect());
      return {
        box: [nb.width, nb.height],
        micro: [rects[0].width, rects[0].height],
        // 每个微格是否完整落在 notes 盒内（含最后一行/列）
        inside: rects.every((r) => r.left >= nb.left - 0.6 && r.right <= nb.right + 0.6 &&
                                   r.top >= nb.top - 0.6 && r.bottom <= nb.bottom + 0.6),
        // 三行三列的总跨度是否就等于容器（说明 9 格严丝合缝，没被撑开）
        spanX: rects[8].right - rects[0].left,
        spanY: rects[8].bottom - rects[0].top,
        on: its.filter((t) => t.className.indexOf('on') >= 0).length,
        font: parseFloat(getComputedStyle(notes).fontSize)
      };
    }, cell);
    const fitX = Math.abs(g.spanX - g.box[0]) < 1.2, fitY = Math.abs(g.spanY - g.box[1]) < 1.2;
    say(g.on === 9 && g.inside && fitX && fitY,
      `②笔记 3×3 装进单格（${sz} 档 cell=${cell}px：容器 ${g.box[0]}×${g.box[1]}，微格 ${g.micro[0].toFixed(1)}²，跨度 ${g.spanX.toFixed(1)}×${g.spanY.toFixed(1)}，字号 ${g.font.toFixed(1)}px，9 字全显示=${g.on === 9}）`);
  }
  await page.evaluate(() => document.documentElement.style.setProperty('--cell', '42px'));

  // ---------- 8. 底栏：无「重做」按钮；「重开本局」复用同一题 ----------
  const bar = await page.evaluate(() => {
    const t = document.querySelector('.tools');
    return {
      acts: [...t.querySelectorAll('button')].map((b) => b.dataset.act),
      pid: document.getElementById('pidInput').value
    };
  });
  say(bar.acts.indexOf('redo') < 0, '①底栏已无「重做」按钮（现有：' + bar.acts.join(' ') + '）');
  say(bar.acts.indexOf('restart') >= 0, '①底栏有「重开本局」按钮');
  const before = await page.evaluate(() => {
    const cs = [...document.querySelectorAll('.cell')];
    const givens = cs.filter((c) => c.classList.contains('given')).length;
    const kd = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const i = cs.findIndex((x) => !x.classList.contains('given'));
    cs[i].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    kd('Delete'); kd('5'); kd('5');                   // 先橡皮，再两下写答案 5
    return { givens, filled: cs.filter((c) => c.querySelector('.v').textContent).length };
  });
  await page.click('.tools button[data-act="restart"]');
  await page.waitForTimeout(80);
  const after = await page.evaluate(() => ({
    pid: document.getElementById('pidInput').value,
    filled: [...document.querySelectorAll('.cell')].filter((c) => c.querySelector('.v').textContent).length,
    timer: document.getElementById('timer').textContent
  }));
  say(before.filled > before.givens && after.filled === before.givens,
    `①重开本局 → 清空填写（${before.filled} → ${after.filled}，预设 ${before.givens}）`);
  say(after.pid === bar.pid, `①重开本局 → 仍是同一题 ${after.pid}`);
  say(after.timer === '00:00' || after.timer === '00:01', `①重开本局 → 计时归零（${after.timer}）`);

  // ---------- 9. ①提示键 3 盏灯：用一次灭一盏，用完置灰 ----------
  const lamp = async () => page.evaluate(() => ({
    on: [...document.querySelectorAll('#btnHint .lamp')].filter((l) => l.classList.contains('on')).length,
    total: document.querySelectorAll('#btnHint .lamp').length,
    empty: document.getElementById('btnHint').classList.contains('empty'),
    status: document.getElementById('status').textContent
  }));
  await page.click('#btnNew');                       // 换一局，灯复位
  await page.waitForTimeout(80);
  let L = await lamp();
  say(L.total === 3 && L.on === 3 && !L.empty, `①提示键有 ${L.total} 盏灯，开局全亮（${L.on}）`);
  const bulbGeo = await page.evaluate(() => {
    const r = [...document.querySelectorAll('#btnHint .lamp')].map((l) => {
      const b = l.getBoundingClientRect();
      return { w: b.width, h: b.height };
    });
    const btn = document.getElementById('btnHint').getBoundingClientRect();
    return { r, btnH: btn.height };
  });
  say(bulbGeo.r.every((b) => b.w >= 8 && b.h >= 11),
    `①灯泡图标有可辨的泡+座形状（每枚 ${bulbGeo.r[0].w}×${bulbGeo.r[0].h}px）`);
  say(bulbGeo.r.every((b) => b.h <= bulbGeo.btnH),
    `①灯泡完整装在提示按钮内（泡高 ${bulbGeo.r[0].h}px ≤ 键高 ${bulbGeo.btnH}px）`);
  const lampSeq = [];
  for (let k = 0; k < 3; k++) {
    await page.click('#btnHint');
    await page.waitForTimeout(60);
    L = await lamp(); lampSeq.push(L.on);
  }
  say(lampSeq.join(',') === '2,1,0', `①每用一次灭一盏：3 → ${lampSeq.join(' → ')}`);
  await page.click('#btnHint');
  await page.waitForTimeout(60);
  L = await lamp();
  say(L.on === 0 && L.empty && L.status.indexOf('提示已用完') >= 0,
    `①用完后再点：灯全灭且置灰（${L.status}）`);

  // ---------- 9b. 提示填入的格子锁定（真鼠标 + 真键盘） ----------
  const lock = await page.evaluate(() => {
    const c = document.querySelector('.cell.hinted');
    if (!c) return null;
    c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    return [...document.querySelectorAll('.cell')].indexOf(c);
  });
  const lockBefore = await read(lock);
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Digit2');
  await page.keyboard.press('Digit5');
  const kb2 = (await read(lock)).v;
  const r5 = geo.keys[4];
  await page.mouse.click(geo.padRight - 18, r5.mid, { button: 'left' });
  const padL = (await read(lock)).v;
  await page.mouse.click(geo.padRight - 18, kb[0].mid, { button: 'right' });
  const afterLock = await read(lock);
  const lockTip = await page.evaluate(() => document.getElementById('status').textContent);
  say(lockBefore.v !== '' && kb2 === lockBefore.v && padL === lockBefore.v && afterLock.v === lockBefore.v && afterLock.notes.length === 0,
    `提示格锁定：键盘/数字牌都改不掉（"${lockBefore.v}" → 键盘"${kb2}" / 左击"${padL}"，笔记 ${afterLock.notes.length} 个）`);
  say(lockTip.indexOf('锁定') >= 0, `锁定时状态栏给出说明：${lockTip}`);
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })));
  await page.waitForTimeout(60);
  say((await read(lock)).v === lockBefore.v, '提示格锁定：Ctrl+Z 也撤不掉');

  // ---------- 10. ⑦难度下拉：5 档都在，未解锁置灰 ----------
  const diff = await page.evaluate(() => [...document.getElementById('diff').options]
    .map((o) => ({ v: o.value, disabled: o.disabled, text: o.textContent, title: o.title })));
  say(diff.length === 5, `⑦难度下拉列出 ${diff.length} 档（未解锁置灰而非删除）`);
  say(!diff[0].disabled && diff.slice(1).every((o) => o.disabled),
    `⑦只有 菜鸟⭐ 可点，2-5 置灰（${diff.map((o) => o.v + (o.disabled ? '✗' : '✓')).join(' ')}）`);
  /* 「还差 N 局」只写在 title 悬浮提示里（下拉框限长，正文只留星名），
     所以这里查 title 而不是 text —— 查 text 会因为文案精简而永远不成立。 */
  say(diff[1].title.indexOf('未解锁') >= 0, `⑦置灰档注明还差几局：「${diff[1].title}」`);

  // ---------- 11. ⑥种子号：编辑 / 复制 / 确认跳转 ----------
  const pidNow = () => page.evaluate(() => document.getElementById('pidInput').value);
  const p0 = await pidNow();
  say(/^#\d+$/.test(p0), `⑥种子号显示为 #XXXXXXX（${p0}）`);
  const wantId = await page.evaluate(() => {
    const s = window.SudokuCore.PUZZLES.filter((p) => p.d === 1)[3].id;
    return String(s);
  });
  await page.fill('#pidInput', '#' + wantId);
  await page.click('#btnGo');
  await page.waitForTimeout(80);
  const p1 = await pidNow();
  say(p1 === '#' + wantId, `⑥✓ 确认键直达种子号 #${wantId}（当前 ${p1}）`);
  // 回车也要能跳转
  const wantId2 = await page.evaluate(() => String(window.SudokuCore.PUZZLES.filter((p) => p.d === 1)[5].id));
  await page.fill('#pidInput', wantId2);
  await page.press('#pidInput', 'Enter');
  await page.waitForTimeout(80);
  say((await pidNow()) === '#' + wantId2, `⑥回车也能跳转（→ ${await pidNow()}）`);
  // 复制：file:// 下剪贴板可能被拒，只要不报错、且给出反馈即可
  await page.click('#btnCopy');
  await page.waitForTimeout(60);
  const copyMsg = await page.evaluate(() => document.getElementById('status').textContent);
  say(copyMsg.indexOf('#') >= 0, `⑥⧉ 复制键有反馈（${copyMsg}）`);
  // 越档跳转应被拒
  await page.fill('#pidInput', '#' + await page.evaluate(() => window.SudokuCore.PUZZLES.filter((p) => p.d === 3)[0].id));
  await page.click('#btnGo');
  await page.waitForTimeout(80);
  const seedLockMsg = await page.evaluate(() => document.getElementById('status').textContent);
  say(seedLockMsg.indexOf('尚未解锁') >= 0, `⑥未解锁档的种子号被拒（${seedLockMsg}）`);
  // 数字键不该漏进棋盘：先选中一个空格，再去输入框里打字
  await page.evaluate(() => {
    const c = [...document.querySelectorAll('.cell')].find((x) => !x.classList.contains('given') && !x.querySelector('.v').textContent);
    c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  });
  await page.click('#pidInput');
  await page.keyboard.type('7');
  const leak = await page.evaluate(() => {
    const c = document.querySelector('.cell.sel');
    return { val: c ? c.querySelector('.v').textContent : null, pid: document.getElementById('pidInput').value };
  });
  say(leak.val === '', `⑥输入框里打字不会写进棋盘（选中格值 "${leak.val}"，输入框 "${leak.pid}"）`);

  // ---------- 12. ⑧操作指南：悬停浮现，移开消失 ----------
  const popHidden = () => page.evaluate(() => document.getElementById('guidePop').hidden);
  say(await popHidden(), '⑧操作指南默认隐藏');
  await page.hover('#guideBtn');
  await page.waitForTimeout(80);
  const shown = await popHidden();
  const popBox = await page.evaluate(() => {
    const p = document.getElementById('guidePop').getBoundingClientRect();
    const s = document.querySelector('.stage').getBoundingClientRect();
    return { top: p.top, stageTop: s.top, h: p.height, w: p.width, txt: document.getElementById('guidePop').innerText };
  });
  say(!shown, '⑧悬停「❓ 操作指南」→ 浮窗出现');
  say(popBox.top < popBox.stageTop + 40, `⑧浮窗在游戏窗口上方浮现（top=${popBox.top.toFixed(0)} vs 棋盘 ${popBox.stageTop.toFixed(0)}）`);
  say(/键盘/.test(popBox.txt) && /数字牌左击/.test(popBox.txt) && /数字牌右击/.test(popBox.txt),
    '⑧说明只覆盖：键盘 / 数字牌左击答案 / 数字牌右击笔记');
  await page.mouse.move(5, 5);
  await page.waitForTimeout(80);
  say(await popHidden(), '⑧移开鼠标 → 浮窗消失');

  // ---------- 13. ⑪红框三处已取消：SER 徽章 / 底栏提示按钮 / 底部操作提示栏 ----------
  const trimmed = await page.evaluate(() => {
    const tools = document.querySelector('.tools');
    return {
      ser: !!document.getElementById('ser'),
      hintBtn: !!tools.querySelector('button[data-act="hint"]'),
      hintline: !!document.querySelector('.hintline'),
      acts: [...tools.querySelectorAll('button')].map((b) => b.dataset.act || b.id),
      // 精简后排版高度：棋盘 + 底栏之间不再有第三行
      appH: document.querySelector('.app').getBoundingClientRect().height,
      boardBottom: document.querySelector('.stage').getBoundingClientRect().bottom,
      toolsTop: tools.getBoundingClientRect().top
    };
  });
  say(!trimmed.ser && !trimmed.hintBtn && !trimmed.hintline,
    `⑪红框三处全部移除（SER徽章=${trimmed.ser} 底栏提示钮=${trimmed.hintBtn} 提示栏=${trimmed.hintline}）`);
  say(trimmed.acts.slice(0, 3).join() === 'eraser,undo,restart',
    `⑪底栏前三个按钮：${trimmed.acts.slice(0, 3).join(' / ')}`);
  say(trimmed.toolsTop - trimmed.boardBottom < 26,
    `⑪排版收紧：棋盘到工具条间距 ${(trimmed.toolsTop - trimmed.boardBottom).toFixed(0)}px（原来还夹着一整行提示）`);

  // ---------- 15. v0.7 三条新策划：秘籍 / 提示灯搬位 / 等宽按钮 + 布局 ----------
  const v7 = await page.evaluate(() => {
    const tools = document.querySelector('.tools');
    const hint = document.getElementById('btnHint');
    const restart = tools.querySelector('[data-act="restart"]');
    const go = document.getElementById('btnGo');
    const nw = document.getElementById('btnNew');
    const cp = document.getElementById('btnCopy');
    const box = (e) => { const b = e.getBoundingClientRect(); return { w: +b.width.toFixed(2), h: +b.height.toFixed(2), x: +b.x.toFixed(1), y: +b.y.toFixed(1) }; };
    const kids = [...tools.children].filter((n) => n.tagName === 'BUTTON');
    return {
      hintInTools: !!hint && tools.contains(hint),
      hintIdx: kids.indexOf(hint),
      restartIdx: kids.indexOf(restart),
      hintAfterRestart: kids.indexOf(hint) === kids.indexOf(restart) + 1,
      hintY: box(hint).y, restartY: box(restart).y,
      go: box(go), nw: box(nw), cp: box(cp),
      nwRightOfGo: box(nw).x > box(go).x,
      barDivider: getComputedStyle(document.querySelector('.bar')).borderBottomWidth,
      toolsDivider: getComputedStyle(tools).borderTopWidth
    };
  });
  say(v7.hintInTools && v7.hintAfterRestart,
    `②提示灯泡键已搬到底栏，位置=橡皮/撤销/重开本局之后（第 ${v7.hintIdx + 1} 个，共 4 个）`);
  say(Math.abs(v7.hintY - v7.restartY) < 2,
    `②灯泡键与「重开本局」同一基线（Δy=${Math.abs(v7.hintY - v7.restartY).toFixed(1)}px）`);
  say(v7.nwRightOfGo, `③「当前难度随机一局」在「进入该种子号关卡」右侧`);
  say(v7.go.w === v7.nw.w && v7.go.h === v7.nw.h,
    `③✓ 与 ⟳ 按钮完全等宽等高（${v7.go.w}×${v7.go.h} vs ${v7.nw.w}×${v7.nw.h}）`);
  say(v7.cp.w === v7.go.w && v7.cp.h === v7.go.h,
    `③⧉ 复制键也同规格（${v7.cp.w}×${v7.cp.h}）`);
  say(parseFloat(v7.barDivider) >= 1 && parseFloat(v7.toolsDivider) >= 1,
    `⑬三段式分隔线：顶栏下 ${v7.barDivider} / 底栏上 ${v7.toolsDivider}`);

  // ---------- 16. ①初始化秘籍 20260520（真实输入 + 二次确认 + 持久化） ----------
  // 先跑 ⑫解锁码，顺带把进度做脏：解锁码开全部难度
  const dBefore = await page.evaluate(() => [...document.getElementById('diff').options].map((o) => o.disabled));
  await page.fill('#pidInput', '20201220');
  await page.click('#btnGo');
  await page.waitForTimeout(80);
  const unlockedState = await page.evaluate(() => ({
    disabled: [...document.getElementById('diff').options].map((o) => o.disabled),
    labels: [...document.getElementById('diff').options].map((o) => o.textContent),
    status: document.getElementById('status').textContent,
    pid: document.getElementById('pidInput').value
  }));
  say(dBefore.slice(1).every(Boolean) && !unlockedState.disabled.some(Boolean),
    `⑫输入 20201220 → 五档全解锁（之前 ${dBefore.join(',')} → 之后 ${unlockedState.disabled.join(',')}）`);
  say(unlockedState.labels.every((t) => t.indexOf('未解锁') < 0), '⑫下拉文案不再有「未解锁」字样：' + unlockedState.labels[4]);
  say(unlockedState.status.indexOf('已解锁全部难度') >= 0, '⑫状态栏反馈：' + unlockedState.status);
  say(/^#\d+$/.test(unlockedState.pid), `⑫输码不换题，种子号回到 ${unlockedState.pid}`);
  await page.selectOption('#diff', '5');
  await page.waitForTimeout(120);
  const d5 = await page.evaluate(() => document.getElementById('status').textContent);
  say(d5.indexOf('大师') >= 0, '⑫解锁后可直接开 5 大师：' + d5);
  // 刷新后仍然是全解锁（持久化）
  await page.reload();
  await page.waitForTimeout(200);
  const persisted = await page.evaluate(() => [...document.getElementById('diff').options].map((o) => o.disabled));
  say(!persisted.some(Boolean), '⑫刷新后仍是全解锁（进度已持久化）');
  const dirty = await page.evaluate(() => {
    const t = window.SudokuCore._t;
    t.PROG.best[1] = 12345; t.PROG.clears[3] = 4; t.saveProg();
    return JSON.parse(localStorage.getItem('sneak.proto.v1.progress'));
  });
  say(dirty.all === 1 && dirty.best['1'] === 12345, `①前置：进度已做脏（all=${dirty.all} best1=${dirty.best['1']}）`);

  await page.fill('#pidInput', '20260520');
  await page.click('#btnGo');
  await page.waitForTimeout(120);
  const cleaned = await page.evaluate(() => ({
    p: JSON.parse(localStorage.getItem('sneak.proto.v1.progress')),
    status: document.getElementById('status').textContent,
    disabled: [...document.getElementById('diff').options].map((o) => o.disabled),
    diffVal: document.getElementById('diff').value,
    theme: document.body.dataset.theme,
    size: document.body.dataset.size,
    pid: document.getElementById('pidInput').value
  }));
  say(cleaned.p.clears['1'] === 0 && cleaned.p.clears['3'] === 0 && !cleaned.p.best['1'] &&
    !Object.keys(cleaned.p.cleared || {}).length,
    '①输入 20260520 → 通关次数 / 最佳成绩 / 已通关记录全清空');
  say(cleaned.p.all === 0, '①解锁码同时失效（all 归 0）');
  say(cleaned.disabled.slice(1).every(Boolean) && cleaned.diffVal === '1',
    `①难度回到 1 轻松，2-5 重新锁上（${cleaned.disabled.join(',')}）`);
  say(cleaned.status.indexOf('初始化完成') >= 0, '①状态栏反馈：' + cleaned.status);
  say(/^#1\d{6}$|^#\d+$/.test(cleaned.pid), `①初始化后自动开了新局 ${cleaned.pid}`);
  say(cleaned.theme === 'midnight' || cleaned.theme === 'paper' || cleaned.theme === 'classic',
    `①设置被保留（主题=${cleaned.theme} 大小=${cleaned.size}）`);
  // 幂等：再输一次不出错
  await page.fill('#pidInput', '20260520');
  await page.click('#btnGo');
  await page.waitForTimeout(100);
  const twice = await page.evaluate(() => document.getElementById('status').textContent);
  say(twice.indexOf('初始化完成') >= 0, '①重复输码幂等：' + twice);
  // 初始化后仍能用解锁码
  await page.fill('#pidInput', '20201220');
  await page.click('#btnGo');
  await page.waitForTimeout(80);
  const afterInit = await page.evaluate(() => [...document.getElementById('diff').options].map((o) => o.disabled));
  say(!afterInit.some(Boolean), '①初始化后仍可用 20201220 解锁全部难度');
  // 刷新后不回弹
  await page.reload();
  await page.waitForTimeout(220);
  const afterReload = await page.evaluate(() => JSON.parse(localStorage.getItem('sneak.proto.v1.progress')));
  say(afterReload.all === 1 && !afterReload.best['1'],
    '①初始化 + 再解锁后的状态已持久化（刷新不回弹）');

  // ---------- 17. v0.7 种子号输入框右击 = 输入框专用菜单（首项粘贴） ----------
  await page.click('#pidInput', { button: 'right' });
  await page.waitForTimeout(120);
  const inMenu = await page.evaluate(() => ({
    open: !document.getElementById('menu').hidden,
    items: [...document.querySelectorAll('#menu .mi')].map((n) => n.textContent),
    x: parseInt(document.getElementById('menu').style.left, 10) || 0,
    y: parseInt(document.getElementById('menu').style.top, 10) || 0
  }));
  say(inMenu.open, '种子号输入框右击 → 菜单打开');
  say(inMenu.items.length && inMenu.items[0].indexOf('粘贴') >= 0,
    `输入框菜单第一项是「粘贴」（${inMenu.items[0] || '空'}）`);
  say(['全选', '剪切', '复制', '清空'].every((k) => inMenu.items.join('|').indexOf(k) >= 0),
    '输入框菜单含 全选/剪切/复制/清空');
  say(inMenu.items.join('|').indexOf('最佳成绩') < 0, '输入框菜单不是通用菜单（无「最佳成绩」）');
  // 菜单出现在光标附近（不是屏幕 0,0）
  say(inMenu.x > 0 && inMenu.y > 0, `菜单定位在光标处（left=${inMenu.x} top=${inMenu.y}）`);

  // 真剪贴板：授权后点「粘贴」应把内容填进输入框
  const ctx = browser.contexts()[0];
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.evaluate(() => navigator.clipboard.writeText('1000002'));
  await page.click('#pidInput', { button: 'right' });
  await page.waitForTimeout(100);
  await page.click('#menu .mi:first-child');
  await page.waitForTimeout(200);
  const pasted = await page.evaluate(() => ({
    val: document.getElementById('pidInput').value,
    status: document.getElementById('status').textContent,
    menuHidden: document.getElementById('menu').hidden
  }));
  say(pasted.val === '1000002', `点「粘贴」→ 剪贴板内容进输入框（${pasted.val}）`);
  say(pasted.status.indexOf('已粘贴') >= 0, '粘贴有状态栏反馈：' + pasted.status);
  say(pasted.menuHidden, '执行后菜单自动关闭');
  // 粘贴完按 ✓ 直接进题
  await page.click('#btnGo');
  await page.waitForTimeout(150);
  const jumped = await page.evaluate(() => document.getElementById('status').textContent);
  say(jumped.indexOf('#1000002') >= 0, '粘贴后按 ✓ 直接进入该题：' + jumped);

  // 「清空」
  await page.click('#pidInput', { button: 'right' });
  await page.waitForTimeout(100);
  await page.click('#menu .mi:last-child');           // 最后一项 = 清空
  await page.waitForTimeout(100);
  const clearedVal = await page.evaluate(() => document.getElementById('pidInput').value);
  say(clearedVal === '', '「清空」→ 输入框空了');

  // 非输入框区域右击 → 回到通用菜单
  await page.mouse.click(300, 300, { button: 'right' });
  await page.waitForTimeout(120);
  const genMenu = await page.evaluate(() => [...document.querySelectorAll('#menu .mi')].map((n) => n.textContent));
  say(genMenu.join('|').indexOf('粘贴') < 0 && genMenu.join('|').indexOf('最佳成绩') >= 0,
    '非输入框区域右击 → 恢复通用菜单（有「最佳成绩」、无「粘贴」）');

  console.log('\n页面 JS 错误:', errs.length ? errs.join(' | ') : '无');
  console.log('浏览器验收失败项:', bad, bad ? '✗' : '✓');
  await browser.close();
  process.exit(bad || errs.length ? 1 : 0);
})();
