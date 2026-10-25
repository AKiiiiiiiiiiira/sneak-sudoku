const { chromium } = require('playwright-core');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const server = http.createServer((q, s) => {
  let p = q.url.split('?')[0]; if (p === '/') p = '/ui/index.html';
  fs.readFile(path.join(ROOT, p), (e, d) => {
    if (e) { s.writeHead(404); s.end(); return; }
    s.writeHead(200, { 'Content-Type': 'text/html' }); s.end(d);
  });
});
const PORT = 8784;
(async () => {
  await new Promise(r => server.listen(PORT, r));
  const b = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    args: ['--no-sandbox', '--disable-gpu']
  });
  const errs = [];
  for (const [n, w, h] of [['M', 384, 528], ['L', 448, 616], ['BIG', 900, 760]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    p.on('pageerror', e => errs.push(String(e)));
    await p.addInitScript(() => {
      try { localStorage.setItem('sneak.settings.v1', JSON.stringify({ cfg: { theme: 'sheet' } })); } catch (e) {}
    });
    await p.goto('http://127.0.0.1:' + PORT + '/ui/index.html', { waitUntil: 'networkidle' });
    await p.waitForSelector('#board .cell', { timeout: 8000 });
    await p.waitForTimeout(400);
    const r = await p.evaluate(() => {
      const g = s => document.querySelector(s).getBoundingClientRect();
      const cs = s => getComputedStyle(document.querySelector(s));
      const st = g('.stage'), bar = g('.bar'), foot = g('.foot'), fr2 = g('.footrow2');
      return {
        theme: document.body.dataset.theme,
        stage: [Math.round(st.x), Math.round(st.right), Math.round(st.top), Math.round(st.bottom)],
        barBottom: Math.round(bar.bottom), footTop: Math.round(foot.top),
        flushTop: Math.abs(st.top - bar.bottom) < 0.6, flushBottom: Math.abs(st.bottom - foot.top) < 0.6,
        shadow: cs('.stage').boxShadow,
        fr2bg: cs('.footrow2').backgroundColor, footBg: cs('.foot').backgroundColor,
        cells: document.querySelectorAll('#board .cell').length,
        board: [Math.round(g('#board').x), Math.round(g('#board').right)],
        win: innerWidth
      };
    });
    console.log(`[${n} ${w}] theme=${r.theme}`);
    console.log(`   stage x=${r.stage[0]}..${r.stage[1]} 上=${r.stage[2]}(bar底${r.barBottom}) 下=${r.stage[3]}(foot顶${r.footTop}) 贴顶=${r.flushTop} 贴底=${r.flushBottom}`);
    console.log(`   boxShadow=${r.shadow}`);
    console.log(`   底2=${r.fr2bg} .foot=${r.footBg} | 棋盘 ${r.board[0]}..${r.board[1]} 格数${r.cells}`);
    await p.close();
  }
  // screenshot
  const p = await b.newPage({ viewport: { width: 900, height: 760 } });
  await p.addInitScript(() => { try { localStorage.setItem('sneak.settings.v1', JSON.stringify({ cfg: { theme: 'sheet' } })); } catch (e) {} });
  await p.goto('http://127.0.0.1:' + PORT + '/ui/index.html', { waitUntil: 'networkidle' });
  await p.waitForSelector('#board .cell'); await p.waitForTimeout(500);
  await p.screenshot({ path: 'tools/sheet_bands.png' });
  await b.close(); server.close();
  console.log('pageerrors:', errs.length ? errs : 'none');
})().catch(e => { console.error(e); process.exit(1); });
