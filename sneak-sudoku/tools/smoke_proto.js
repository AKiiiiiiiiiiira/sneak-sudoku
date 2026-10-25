// 单文件原型的离线自检：抽取 <script> 在 Node 沙箱里执行，校验内嵌题库与纯逻辑。
// 用法: node sneak-sudoku/tools/smoke_proto.js
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const HTML = path.join(ROOT, 'SneakSudoku_原型.html');

const html = fs.readFileSync(HTML, 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error('未找到 <script>'); process.exit(1); }

const ctx = { console, performance: { now: () => Date.now() }, setInterval, clearInterval };
vm.createContext(ctx);
try {
  vm.runInContext(m[1], ctx, { filename: 'sudoku-proto.js' });
} catch (e) {
  console.error('JS 执行失败:', e.message);
  process.exit(1);
}

const Core = ctx.SudokuCore;
if (!Core) { console.error('未导出 SudokuCore'); process.exit(1); }

// ---- 独立求解器：数解的个数，最多停在第 2 个（用于验唯一解）----
function countSolutions(grid, limit = 2) {
  const g = grid.slice();
  const rows = Array.from({ length: 9 }, () => 0);
  const cols = Array.from({ length: 9 }, () => 0);
  const boxs = Array.from({ length: 9 }, () => 0);
  for (let i = 0; i < 81; i++) {
    if (!g[i]) continue;
    const b = 1 << g[i], r = (i / 9) | 0, c = i % 9, bx = ((r / 3) | 0) * 3 + ((c / 3) | 0);
    rows[r] |= b; cols[c] |= b; boxs[bx] |= b;
  }
  let count = 0;
  function rec() {
    let best = -1, bestMask = 0x3FE, r, c;
    for (let i = 0; i < 81; i++) {
      if (g[i]) continue;
      const rr = (i / 9) | 0, cc = i % 9, bb = ((rr / 3) | 0) * 3 + ((cc / 3) | 0);
      const used = rows[rr] | cols[cc] | boxs[bb];
      const avail = ~used & 0x3FE;
      const cnt = popcount(avail);
      if (cnt === 0) return false;
      if (cnt < popcount(bestMask)) { best = i; bestMask = avail; if (cnt === 1) break; }
    }
    if (best < 0) { count++; return count >= limit; }
    const rr = (best / 9) | 0, cc = best % 9, bb = ((rr / 3) | 0) * 3 + ((cc / 3) | 0);
    let mask = bestMask;
    while (mask) {
      const bit = mask & -mask; mask ^= bit;
      const v = Math.log2(bit) | 0;
      g[best] = v; rows[rr] |= bit; cols[cc] |= bit; boxs[bb] |= bit;
      if (rec()) return true;
      g[best] = 0; rows[rr] ^= bit; cols[cc] ^= bit; boxs[bb] ^= bit;
    }
    return false;
  }
  rec();
  return count;
}
function popcount(x) { let n = 0; while (x) { x &= x - 1; n++; } return n; }

// ---- 逐题校验 ----
const P = Core.PUZZLES;
let fail = 0;
const byDiff = {};
for (const p of P) {
  const errs = [];
  if (p.p.length !== 81) errs.push('题面长度 ' + p.p.length);
  if (p.s.length !== 81) errs.push('解答长度 ' + p.s.length);
  const sol = Array.from(p.s, Number);
  if (!Core.isSolved(sol)) errs.push('解答不是合法完整解');
  const given = Array.from(p.p, (ch) => (ch === '0' ? 0 : Number(ch)));
  for (let i = 0; i < 81; i++) if (given[i] && given[i] !== sol[i]) errs.push('第 ' + i + ' 位与解答冲突');
  if (!errs.length) {
    const n = countSolutions(given, 2);
    if (n !== 1) errs.push('解的个数 = ' + n + '（应唯一）');
  }
  byDiff[p.d] = (byDiff[p.d] || 0) + 1;
  if (errs.length) { fail++; console.log('✗', p.id, errs.join('; ')); }
}

console.log('内嵌题数:', P.length, '| 各档:', JSON.stringify(byDiff));
console.log('失败:', fail, fail ? '✗' : '✓ 全部通过（唯一解 + 解答一致）');

// ---- 纯逻辑单元测试：状态机的等价实现（策划 v0.4：答案与笔记互斥）----
// 键盘：一下加笔记，再一下（该笔记已存在）变答案
const keyDigit = (v, m, n) => ((m & (1 << (n - 1))) ? [n, 0] : noteOp(v, m, n));
// 数字牌右击：笔记 toggle；加笔记会删掉原有答案
function noteOp(v, m, n) {
  const bit = 1 << (n - 1);
  return [0, (m & bit) ? (m & ~bit) : (m | bit)];
}
// 数字牌左击：同数字则删答案，否则写答案（清笔记）
const padAnswer = (v, m, n) => (v === n ? [0, 0] : [n, 0]);
// 橡皮
const erase = (v, m) => [0, 0];

const B3 = 1 << 2, B4 = 1 << 3, B5 = 1 << 4, B7 = 1 << 6, B9 = 1 << 8;   // 笔记位
const cases = [
  ['③键盘一下 → 加笔记', keyDigit(0, 0, 7), [0, B7]],
  ['③键盘再一下 → 变答案（清笔记）', keyDigit(0, B7, 7), [7, 0]],
  ['③多笔记共存', keyDigit(0, B3, 7), [0, B3 | B7]],
  ['③写答案清空旧笔记', keyDigit(0, B3 | B5, 3), [3, 0]],
  ['⑥有答案时加笔记 → 答案被删掉', keyDigit(5, 0, 7), [0, B7]],
  ['②数字牌右击 → 加笔记', noteOp(0, 0, 7), [0, B7]],
  ['②数字牌右击已有该笔记 → 删掉它', noteOp(0, B3 | B7, 7), [0, B3]],
  ['⑥有答案时右击 → 删答案并加笔记', noteOp(5, 0, 7), [0, B7]],
  ['②数字牌左击 → 写答案', padAnswer(0, 0, 7), [7, 0]],
  ['②数字牌左击同数字 → 删除答案', padAnswer(7, 0, 7), [0, 0]],
  ['②数字牌左击不同数字 → 换答案', padAnswer(5, 0, 7), [7, 0]],
  ['④橡皮清掉答案与笔记', erase(5, B3), [0, 0]],
  ['答案与笔记永远互斥', (() => { let s = [0, 0]; s = keyDigit(...s, 4); s = keyDigit(...s, 4); s = keyDigit(...s, 9); return s; })(), [0, B9]],
];
let unitFail = 0;
for (const [name, got, want] of cases) {
  const ok = got[0] === want[0] && got[1] === want[1];
  if (!ok) { unitFail++; console.log('✗', name, '得到', got, '期望', want); }
}
console.log('状态机用例:', cases.length, '失败:', unitFail, unitFail ? '✗' : '✓');

// ---- 底栏按钮：去掉「重做」，增加「重开本局」 ----
{
  const m2 = html.match(/<div class="tools">([\s\S]*?)<\/div>/);
  const t = m2 ? m2[1] : '';
  console.log((t.indexOf('data-act="redo"') < 0 ? '✓ ' : '✗ ') + '底栏已去掉「重做」按钮');
  console.log((t.indexOf('data-act="restart"') >= 0 ? '✓ ' : '✗ ') + '底栏已增加「重开本局」按钮');
  // v0.6⑪：红框三处全部取消 —— 底栏提示按钮 / SER 徽章 / 底部操作提示栏
  console.log((t.indexOf('data-act="hint"') < 0 ? '✓ ' : '✗ ') + '⑪底栏已去掉「💡 提示」按钮（提示只在顶栏灯泡与右键菜单）');
  console.log((/id="ser"/.test(html) ? '✗ ' : '✓ ') + '⑪顶栏已去掉 SER 徽章');
  console.log((/class="hintline"/.test(html) ? '✗ ' : '✓ ') + '⑪底部操作提示栏已移除');
  // v0.7②：提示灯泡键移到底栏，且排在「重开本局」右侧
  console.log((/id="btnHint"/.test(t) ? '✓ ' : '✗ ') + '②提示灯泡键已移到底栏');
  console.log(
    (t.indexOf('data-act="restart"') < t.indexOf('id="btnHint"') ? '✓ ' : '✗ ') +
    '②提示灯泡排在「重开本局」右边');
  // v0.7③：「当前难度随机一局」紧跟「进入该种子号关卡」，且同为 .step 等宽样式
  const idbox = (html.match(/<span class="idbox">([\s\S]*?)<\/span>/) || [, ''])[1];
  console.log(
    (/id="btnGo"[\s\S]*?id="btnNew"/.test(idbox) ? '✓ ' : '✗ ') +
    '③「随机一局」排在「进入该种子号关卡」右边');
  console.log(
    ((idbox.match(/class="btn step"/g) || []).length === 3 ? '✓ ' : '✗ ') +
    '③⧉ / ✓ / ⟳ 三个键同为 .step（等宽等高）');
  if (t.indexOf('data-act="redo"') >= 0 || t.indexOf('data-act="restart"') < 0 ||
      t.indexOf('data-act="hint"') >= 0 || /id="ser"/.test(html) || /class="hintline"/.test(html) ||
      !/id="btnHint"/.test(t) || t.indexOf('data-act="restart"') > t.indexOf('id="btnHint"') ||
      !/id="btnGo"[\s\S]*?id="btnNew"/.test(idbox) ||
      (idbox.match(/class="btn step"/g) || []).length !== 3) process.exitCode = 1;
}

// ---- 策划 v0.6 的静态约束 ----
{
  let bad6 = 0;
  const say6 = (ok, msg) => { console.log((ok ? '✓ ' : '✗ ') + msg); if (!ok) bad6++; };

  // ①提示键 = 3 盏灯
  const btn = html.match(/<button class="btn hintbtn" id="btnHint">([\s\S]*?)<\/button>/);
  const lamps = btn ? (btn[1].match(/<i class="lamp on">/g) || []).length : -1;
  say6(lamps === 3, '①提示键内含 ' + lamps + ' 盏灯（应为 3）');

  // ⑥种子号：可编辑框 + 复制键 + 确认键
  say6(/\sid="pidInput"/.test(html) && /<input[^>]*id="pidInput"/.test(html), '⑥种子号是可编辑输入框（#pidInput）');
  say6(/\sid="btnCopy"/.test(html), '⑥有复制键 #btnCopy');
  say6(/\sid="btnGo"/.test(html), '⑥有确认键 #btnGo');

  // ⑦难度窗口保留 5 档（靠 paintDiff 置灰，而不是删掉）
  const opts = (html.match(/<option value="(\d)"/g) || []).length;
  say6(opts === 5, '⑦难度下拉仍有 ' + opts + ' 档（未解锁靠 disabled 置灰）');

  // ⑧操作指南浮窗
  say6(/\sid="guideBtn"/.test(html) && /\sid="guidePop"/.test(html), '⑧有操作指南触发区与浮窗（#guideBtn / #guidePop）');

  // 旧的通关列表必须清干净（只留单人最佳）
  say6(html.indexOf('STORE_REC') < 0, '②旧的通关列表（STORE_REC）已删除，只留单人最佳');
  process.exitCode = process.exitCode || (bad6 ? 1 : 0);
}

// ---- HTML 里的 id 必须和 JS boot() 里 getElementById 的清单完全对齐 ----
// （曾经因为 HTML 写 btn-hint、JS 写 btnHint，导致 bind() 半途抛错、newGame 从未执行）
{
  const idsInHtml = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((x) => x[1]));
  const arr = m[1].match(/\['board',([\s\S]*?)\]\.forEach/);
  const wanted = ['board', ...arr[1].split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean)];
  const missing = wanted.filter((id) => !idsInHtml.has(id));
  console.log('ID 对齐检查: HTML 有', idsInHtml.size, '个 id，JS 需要', wanted.length, '个',
    missing.length ? '✗ 缺失 ' + missing.join(', ') : '✓');
  if (missing.length) process.exitCode = 1;
}


// ================== 第二阶段：用极简 DOM 桩真跑一遍 boot + 交互 ==================
async function stage2(code) {
  const mkEl = () => {
    const h = {};
    const node = {
      tagName: 'div', className: '', _text: '', _html: '', children: [], parentNode: null,
      dataset: {}, style: { setProperty() {} }, _q: {}, offsetWidth: 200, offsetHeight: 300,
      // textContent 要能把 innerHTML 里的标签剥掉，否则菜单项断言只能拿到空串
      get textContent() {
        if (this._html) return this._html.replace(/<[^>]*>/g, '');
        return this._text;
      },
      set textContent(v) { this._text = String(v); this._html = ''; },
      get innerHTML() { return this._html; },
      set innerHTML(v) { this._html = String(v); if (v === '') this.children = []; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      addEventListener(t, f) { (h[t] = h[t] || []).push(f); this._h = h; },
      dispatch(t, ev) { (h[t] || []).forEach((f) => f(ev || {})); },
      querySelector(sel) { return (this._q[sel] = this._q[sel] || mkEl()); },
      // 几何桩：尺寸恒为 0，于是 inPad() 判假、坐标兜底分支不会误命中
      getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; },
      closest() { return null; }, contains() { return false; }, animate: () => null, focus() {},
      removeChild() {}, classList: { add() {}, remove() {}, toggle() {} }, value: '',
      blur() {}, select() {}, options: [],
    };
    node._h = h;
    return node;
  };

  const store = new Map();
  let CLIP = "";            // 模拟系统剪贴板内容（可被粘贴菜单改写）
  const docHandlers = {};
  const doc = {
    readyState: 'complete', hidden: false, body: mkEl(), documentElement: mkEl(),
    createElement: () => mkEl(),
    getElementById: (id) => {
      const bag = (doc._id = doc._id || {});
      if (!bag[id]) {
        bag[id] = mkEl();
        // 难度下拉在真页面里有 5 个 <option>，桩里补上，好验证「未解锁置灰」
        if (id === 'diff') {
          bag[id].options = [1, 2, 3, 4, 5].map((v) => ({ value: String(v), textContent: '', disabled: false }));
        }
      }
      return bag[id];
    },
    querySelector: (sel) => (doc._q = doc._q || {})[sel] || (doc._q[sel] = mkEl()),
    addEventListener: (t, f) => { (docHandlers[t] = docHandlers[t] || []).push(f); },
    dispatch: (t, ev) => (docHandlers[t] || []).forEach((f) => f(ev || {})),
    execCommand: () => true,
  };
  const winH = {};
  const ctx = {
    console, Math, Date, JSON,
    performance: { now: () => Date.now() },
    setInterval: () => 0, clearInterval: () => {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => { store.delete(k); },
    },
    document: doc,
    navigator: {
      clipboard: {
        writeText: () => {},
        readText: () => Promise.resolve(CLIP),
      },
    },
    window: {
      addEventListener: (t, f) => { (winH[t] = winH[t] || []).push(f); },
      innerWidth: 1600, innerHeight: 900,
    },
  };
  ctx.window = Object.assign(ctx.window, ctx);
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'sudoku-proto.js' });

  const board = doc._id.board, pad = doc._id.pad;
  const say = (ok, msg) => { console.log((ok ? '✓ ' : '✗ ') + msg); return ok ? 0 : 1; };
  let bad = 0;

  bad += say(board.children.length === 81, '棋盘建了 ' + board.children.length + ' 个格子');
  bad += say(pad.children.length === 9, '数字盘建了 ' + pad.children.length + ' 个方格');

  // 初始化不能在半途抛错（boot 会把异常写进 status）
  const status = doc._id.status.textContent;
  bad += say(status.indexOf('初始化失败') < 0, 'boot 未抛异常（status: "' + status + '"）');

  const cells = board.children;
  const editable = [];
  for (let i = 0; i < 81; i++) if (cells[i].className.indexOf('given') < 0) editable.push(i);
  bad += say(editable.length > 20, '可编辑格 ' + editable.length + ' 个');

  const filledCount = () => cells.filter((c) => c.children[0].textContent !== '').length;
  bad += say(filledCount() >= 20, '开局就有题面：' + filledCount() + ' 个预设数字（不是空棋盘）');
  bad += say(pad.children.every((k) => k.className.indexOf('bad') < 0), '右侧 1-9 方格无红色状态');

  const key = (k, opt) => doc.dispatch('keydown', Object.assign({ key: k, preventDefault() {} }, opt || {}));
  const click = (i) => board.dispatch('mousedown', {
    button: 0, preventDefault() {}, target: { closest: (s) => (s === '.cell' ? cells[i] : null) },
  });

  const i0 = editable[0];
  click(i0);
  bad += say(cells[i0].className.indexOf('sel') >= 0, '单击选中：class 带 sel');

  const txt = () => cells[i0].children[0].textContent;
  const notesOn = () => cells[i0].children[1].children.filter((n) => n.className.indexOf('on') >= 0).length;

  // ③键盘：一下加笔记
  key('5');
  bad += say(txt() === '' && notesOn() === 1, '③键盘一下 → 加笔记（值 "' + txt() + '"，笔记 ' + notesOn() + ' 个）');
  // ③键盘：再一下变答案，并且清空笔记
  key('5');
  bad += say(txt() === '5' && notesOn() === 0, '③键盘再一下 → 变答案且清空笔记（实际 "' + txt() + '"）');
  // ⑥有答案时加笔记 → 答案被删掉
  key('7');
  bad += say(txt() === '' && notesOn() === 1, '⑥有答案时加笔记 → 答案被删除（值 "' + txt() + '"）');
  key('z', { ctrlKey: true });
  bad += say(txt() === '5', 'Ctrl+Z → 回退到答案态');
  key('y', { ctrlKey: true });
  bad += say(txt() === '' && notesOn() === 1, 'Ctrl+Y → 重做到笔记态');

  // ④Delete / Backspace = 橡皮
  key('Delete');
  bad += say(notesOn() === 0 && txt() === '', '④Delete → 橡皮清干净');
  key('1'); key('1');                         // 造一个答案 1
  bad += say(txt() === '1', '键盘两下 → 答案 1（实际 "' + txt() + '"）');
  key('Backspace');
  bad += say(txt() === '', '④Backspace → 橡皮清掉答案');

  // ②数字牌右击 = 笔记（contextmenu 命中 .key）
  const k7 = pad.children[6];
  doc.dispatch('contextmenu', { preventDefault() {}, clientX: 10, clientY: 10, target: { closest: (s) => (s === '.key' ? k7 : null) } });
  bad += say(notesOn() === 1, '②数字牌右击 → 写入笔记');
  // ②再右击一次 → 删掉这条笔记
  doc.dispatch('contextmenu', { preventDefault() {}, clientX: 10, clientY: 10, target: { closest: (s) => (s === '.key' ? k7 : null) } });
  bad += say(notesOn() === 0, '②数字牌右击已有笔记 → 删除该笔记');

  // ②数字牌左击 = 答案；同数字再左击 = 删除答案
  pad.dispatch('mousedown', { button: 0, preventDefault() {}, target: { closest: (s) => (s === '.key' ? k7 : null) } });
  bad += say(txt() === '7' && notesOn() === 0, '②数字牌左击 → 写答案 7（实际 "' + txt() + '"）');
  pad.dispatch('mousedown', { button: 0, preventDefault() {}, target: { closest: (s) => (s === '.key' ? k7 : null) } });
  bad += say(txt() === '', '②数字牌左击同数字 → 删除答案');

  // 方向键移动
  const before = cells.findIndex((c) => c.className.indexOf('sel') >= 0);
  key('ArrowRight');
  const after = cells.findIndex((c) => c.className.indexOf('sel') >= 0);
  bad += say(after === before + 1, '方向键右移一格');

  // 提示
  doc._id.btnHint.dispatch('click', { target: { closest: () => null } });
  const hinted = cells.filter((c) => c.className.indexOf('hinted') >= 0).length;
  bad += say(hinted === 1, '提示按钮 → 填入一个带 hinted 标记的数字');

  // 菜单：非数字牌区域右击
  doc.dispatch('contextmenu', { preventDefault() {}, clientX: 10, clientY: 10, target: { closest: () => null } });
  bad += say(doc._id.menu.hidden === false, '其它区域右击 → 菜单打开');

  // 「新局」按钮：换一局后要有题面，并且键盘仍能正常写入（回归 bug ②③④）
  doc._id.btnNew.dispatch('click', { target: { closest: () => null } });
  bad += say(filledCount() >= 20, '点击「新局」后有题面（' + filledCount() + ' 个预设数字）');
  let iNew = -1;
  for (let i = 0; i < 81; i++) if (cells[i].className.indexOf('given') < 0) { iNew = i; break; }
  click(iNew);
  key('4'); key('4');
  bad += say(cells[iNew].children[0].textContent === '4', '换局后键盘仍能写入答案');
  // ⑤笔记模式已彻底删除：Space 不再触发任何模式，也不会有 body[data-pencil]
  key(' ');
  bad += say(doc.body.dataset.pencil === undefined, '⑤已删除笔记模式（无 body[data-pencil]）');

  // ①重开本局：还是同一题，且只剩预设数字
  const givens = cells.filter((c) => c.className.indexOf('given') >= 0).length;
  const pidBefore = doc._id.pidInput.value;
  click(iNew); key('9'); key('9');                       // 先写点东西进去
  const dirty = filledCount() > givens;
  doc.querySelector('.tools').dispatch('click', { target: { closest: () => ({ dataset: { act: 'restart' } }) } });
  bad += say(dirty && filledCount() === givens, '①重开本局 → 清空所有填写（剩 ' + filledCount() + ' = 预设 ' + givens + '）');
  bad += say(doc._id.pidInput.value === pidBefore, '①重开本局 → 仍是同一题 ' + pidBefore);

  // ---- 策划调整三条：①不可填淡显 ②悬停 1-9 突出同数字 ③右侧剩余计数 ----
  const val = (i) => cells[i].children[0].textContent;
  const cnt = (n) => cells.filter((c) => c.children[0].textContent === String(n)).length;
  const keyState = (n) => pad.children[n - 1].className;
  const counts = doc._id.counts;
  const kcText = (n) => counts.children[n - 1].textContent;   // 形如 "×3"

  const peersOf = (i) => {
    const set = new Set(), r = (i / 9) | 0, c = i % 9, br = ((r / 3) | 0) * 3, bc = ((c / 3) | 0) * 3;
    for (let k = 0; k < 9; k++) { if (k !== c) set.add(r * 9 + k); if (k !== r) set.add(k * 9 + c); }
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) { const j = (br + a) * 9 + bc + b; if (j !== i) set.add(j); }
    return [...set];
  };

  const iFree = cells.findIndex((c, i) => c.className.indexOf('given') < 0 && val(i) === '');
  click(iFree);
  const wantDim = new Set();
  peersOf(iFree).forEach((j) => { if (val(j)) wantDim.add(val(j)); });
  // 已经填满 9 个的数字走的是 done（×0 划线）而不是 dim，两边要分别对待
  for (let n = 1; n <= 9; n++) if (cnt(n) >= 9) wantDim.delete(String(n));
  let dims = [];
  for (let n = 1; n <= 9; n++) if (keyState(n).indexOf('dim') >= 0) dims.push(String(n));
  bad += say(dims.length === wantDim.size && dims.every((d) => wantDim.has(d)),
    '①选中后不可填数字淡显：淡显 ' + JSON.stringify(dims) + '，行列宫占用 ' + JSON.stringify([...wantDim]));

  // 未选中时不应有淡显
  key('Escape');
  bad += say([1, 2, 3, 4, 5, 6, 7, 8, 9].every((n) => keyState(n).indexOf('dim') < 0),
    '①取消选中后不再淡显');

  // ③剩余计数 = 9 - 已填答案，且不计笔记（现在是外侧一列的 "×N"）
  let countOk = true, noteuntouched = -1;
  for (let n = 1; n <= 9; n++) if (kcText(n) !== '×' + (9 - cnt(n))) { countOk = false; noteuntouched = n; }
  bad += say(countOk, '③外侧剩余计数 = ×(9 − 已填答案)' + (countOk ? '' : '（数字 ' + noteuntouched + ' 不符：' + kcText(noteuntouched) + '）'));

  const kcBefore = kcText(3);
  doc.dispatch('contextmenu', {
    preventDefault() {}, clientX: 10, clientY: 10,
    target: { closest: (s) => (s === '.key' ? pad.children[2] : null) },
  });
  click(iFree);
  bad += say(kcText(3) === kcBefore, '③写笔记不消耗剩余计数（数字 3 仍为 ' + kcBefore + '）');

  // ②悬停数字牌 → 棋盘同数字突出（答案格 + 含该数的笔记格）
  click(iFree);
  doc.dispatch('contextmenu', {                       // 先在选中格里记一个笔记 7
    preventDefault() {}, clientX: 10, clientY: 10,
    target: { closest: (s) => (s === '.key' ? pad.children[6] : null) },
  });
  pad.dispatch('mousemove', { target: { closest: (s) => (s === '.key' ? pad.children[6] : null) } });
  const matched = cells.filter((c) => c.className.indexOf('match') >= 0).length;
  bad += say(matched === cnt(7), '②悬停数字 7 → 棋盘 ' + matched + ' 个格突出（实际有 ' + cnt(7) + ' 个 7）');
  const hitNotes = cells[iFree].children[1].children[6].className;
  bad += say(hitNotes.indexOf('hit') >= 0, '②含该数的笔记小字同步高亮');
  pad.dispatch('mousemove', { target: { closest: () => null } });
  bad += say(cells.filter((c) => c.className.indexOf('match') >= 0).length === 0, '②移开后取消突出');

  // BUG 回归：数字牌 9 个键，逐个右击都必须写进笔记（不能变成弹菜单）
  let padBad = [];
  for (let n = 1; n <= 9; n++) {
    const iFree2 = cells.findIndex((c, i) => c.className.indexOf('given') < 0 && val(i) === '');
    click(iFree2);
    doc.dispatch('contextmenu', {
      preventDefault() {}, clientX: 10, clientY: 10,
      target: { closest: (s) => (s === '.key' ? pad.children[n - 1] : null) },
    });
    const n2 = cells[iFree2].children[1].children[n - 1].className.indexOf('on') >= 0;
    const menu = doc._id.menu.hidden === false;
    if (!n2 || menu) padBad.push(n + (menu ? '(弹菜单)' : '(无笔记)'));
    doc._id.menu.hidden = true;
    key('Delete');
  }
  bad += say(padBad.length === 0, 'BUG 回归：数字牌 1-9 逐个右击都能写笔记' +
    (padBad.length ? '，失败：' + padBad.join(' ') : '（9/9 全过）'));

  // ================== 策划 v0.6：提示上限 / 解锁 / 已通关排除 / 种子号 ==================
  const T = ctx.SudokuCore._t;
  const S = T.S, PROG = T.PROG;
  const pidNow = () => doc._id.pidInput.value.replace(/[^0-9]/g, '');
  const hintedCount = () => cells.filter((c) => c.className.indexOf('hinted') >= 0).length;

  // ①提示每局最多 3 次
  T.newGame(1);
  const h0 = hintedCount();
  for (let k = 0; k < 3; k++) doc._id.btnHint.dispatch('click', { target: { closest: () => null } });
  bad += say(hintedCount() === h0 + 3, '①连点 3 次提示 → 填了 3 格（' + hintedCount() + '）');
  doc._id.btnHint.dispatch('click', { target: { closest: () => null } });
  bad += say(hintedCount() === h0 + 3 && doc._id.status.textContent.indexOf('提示已用完') >= 0,
    '①第 4 次提示被拒：' + doc._id.status.textContent);

  // 提示填入的格子锁定：橡皮删不掉、不能改成答案、不能记笔记、也不能撤销
  {
    const hi = cells.findIndex((c) => c.className.indexOf('hinted') >= 0);
    const hVal = cells[hi].children[0].textContent;
    const hNotes = cells[hi].children[1].children.filter((n) => n.className.indexOf('on') >= 0).length;
    click(hi);
    key('Delete');
    bad += say(cells[hi].children[0].textContent === hVal && cells[hi].children[1].children.filter((n) => n.className.indexOf('on') >= 0).length === hNotes,
      '锁定格：Delete 橡皮擦不掉（仍为 "' + cells[hi].children[0].textContent + '"）');
    key('Backspace');
    bad += say(cells[hi].children[0].textContent === hVal, '锁定格：Backspace 也擦不掉');
    key(String((+hVal % 9) + 1)); key(String((+hVal % 9) + 1));
    bad += say(cells[hi].children[0].textContent === hVal, '锁定格：键盘两下也改不成别的答案');
    key('7');
    bad += say(cells[hi].children[0].textContent === hVal && cells[hi].children[1].children.filter((n) => n.className.indexOf('on') >= 0).length === hNotes,
      '锁定格：记不进笔记');
    doc._id.pad.dispatch('mousedown', { button: 0, preventDefault() {}, target: { closest: (s) => (s === '.key' ? pad.children[0] : null) } });
    doc._id.pad.dispatch('mousedown', { button: 0, preventDefault() {}, target: { closest: (s) => (s === '.key' ? pad.children[0] : null) } });
    bad += say(cells[hi].children[0].textContent === hVal, '锁定格：数字牌左击也改不掉');
    doc.dispatch('contextmenu', { preventDefault() {}, clientX: 10, clientY: 10, target: { closest: (s) => (s === '.key' ? pad.children[0] : null) } });
    bad += say(cells[hi].children[1].children.filter((n) => n.className.indexOf('on') >= 0).length === hNotes,
      '锁定格：数字牌右击也记不进笔记');
    key('z', { ctrlKey: true });
    bad += say(cells[hi].children[0].textContent === hVal && doc._id.status.textContent.indexOf('锁定') >= 0,
      '锁定格：Ctrl+Z 也撤不掉提示（' + doc._id.status.textContent + '）');
  }

  // ③解锁：1 档常开，2-5 需要前一档满 10 次
  bad += say(T.unlocked(1) && !T.unlocked(2) && !T.unlocked(5), '③初始只解锁 1 轻松，2-5 未解锁');
  bad += say(T.needMore(2) === T.UNLOCK_AT, '③2 档还差 ' + T.needMore(2) + ' 局（应为 ' + T.UNLOCK_AT + '）');
  const diffOpts = doc._id.diff.options;
  bad += say(!diffOpts[0].disabled && diffOpts.slice(1).every((o) => o.disabled),
    '⑦难度下拉：1 可点，2-5 置灰（disabled）');
  bad += say(T.unlocked(2) === false, '③未解锁时 newGame(2) 会被拒绝');
  T.newGame(2);
  bad += say(doc._id.status.textContent.indexOf('尚未解锁') >= 0,
    '③选未解锁难度 → 状态栏提示：' + doc._id.status.textContent);

  // ⑥种子号：跳转 / 复制 / 越档被拒
  const d1 = T.byDifficulty(1)[0], d3 = T.byDifficulty(3)[0];
  doc._id.pidInput.value = '#' + d1.id;
  T.gotoPid();
  bad += say(+pidNow() === +d1.id, '⑥✓ 确认键进入种子号 #' + d1.id + '（当前 ' + pidNow() + '）');
  doc._id.btnCopy.dispatch('click', {});
  bad += say(doc._id.status.textContent.indexOf('#' + d1.id) >= 0, '⑥⧉ 复制键：' + doc._id.status.textContent);
  doc._id.pidInput.value = '#' + d3.id;
  T.gotoPid();
  bad += say(+pidNow() === +d1.id && doc._id.status.textContent.indexOf('尚未解锁') >= 0,
    '⑥未解锁档的种子号被拒，仍停在 #' + pidNow());
  doc._id.pidInput.value = '#9999999';
  T.gotoPid();
  bad += say(doc._id.status.textContent.indexOf('题库里没有') >= 0, '⑥不存在的种子号 → 提示：' + doc._id.status.textContent);

  // ④⑨已通关的关卡：随机不会再抽到，但种子号可以手动打开
  doc._id.pidInput.value = '#' + d1.id;
  T.gotoPid();
  const id = +d1.id;
  for (let i = 0; i < 81; i++) S.val[i] = S.sol[i];      // 直接摆成终盘
  S.acc = 60000;                                         // 桩里没真跑计时，补一个耗时
  T.finish();
  bad += say(T.isCleared(id), '④通关后 #' + id + ' 被标记为已通关');
  bad += say(PROG.clears[1] === 1 && PROG.best[1] > 0, '②只记录单人最佳：1 档最佳 = ' + PROG.best[1] + 'ms，通关 ' + PROG.clears[1] + ' 次');
  const pool = T.poolOf(1);
  bad += say(pool.length === T.byDifficulty(1).length - 1 && !pool.some((p) => +p.id === id),
    '④⑨已通关的 #' + id + ' 已从随机池剔除（剩 ' + pool.length + ' 题）');
  let drew = [];
  for (let k = 0; k < 40; k++) { T.newGame(1); drew.push(+pidNow()); }
  bad += say(drew.every((x) => x !== id), '④⑨连开 40 局都没再抽到 #' + id);
  doc._id.pidInput.value = '#' + id;
  T.gotoPid();
  bad += say(+pidNow() === id, '⑨已通关的 #' + id + ' 仍可用种子号手动打开');

  // ③通关 10 次 → 解锁下一档
  PROG.clears[1] = T.UNLOCK_AT;
  bad += say(T.unlocked(2), '③1 档通关 10 次 → 2 休闲解锁');
  T.paintDiff();
  bad += say(!doc._id.diff.options[1].disabled, '⑦解锁后难度 2 不再置灰');

  // ⑨本档全部通关 → 随机不再开任何一局，只指引用种子号
  const keepPid = pidNow();
  T.byDifficulty(1).forEach((p) => { PROG.cleared[p.id] = 1; });
  T.newGame(1);
  bad += say(doc._id.status.textContent.indexOf('已全部通关') >= 0 && pidNow() === keepPid,
    '⑨本档全通关 → 随机拒绝：' + doc._id.status.textContent);
  doc._id.pidInput.value = '#' + keepPid;
  T.gotoPid();
  bad += say(+pidNow() === +keepPid, '⑨全通关档里种子号仍能直达 #' + keepPid);

  // ⑫解锁码：种子栏输入 20201220 → 全部难度解锁（留在当前局，不换题）
  T.PROG.all = 0; T.PROG.clears = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  T.paintDiff();
  bad += say(!T.unlocked(3) && doc._id.diff.options[2].disabled, '⑫前置：未输码时 3 标准仍锁着');
  const keepPid2 = pidNow();
  doc._id.pidInput.value = '20201220';
  T.gotoPid();
  bad += say(T.PROG.all === 1 && [1, 2, 3, 4, 5].every((d) => T.unlocked(d)),
    '⑫种子栏输入 20201220 → 五个难度全解锁');
  bad += say(doc._id.diff.options.every((o) => !o.disabled), '⑫难度下拉五档全部可点');
  bad += say(pidNow() === keepPid2, '⑫输码不换题，仍停在 #' + pidNow());
  bad += say(doc._id.status.textContent.indexOf('已解锁全部难度') >= 0, '⑫状态栏反馈：' + doc._id.status.textContent);
  T.newGame(5);
  bad += say(T.S.puz.d === 5, '⑫解锁后可直接开 5 大师（当前 ' + T.S.puz.d + ' 档 #' + pidNow() + '）');
  T.saveProg();

  // ①初始化秘籍：种子栏输入 20260520 → 游戏初始化（输入即执行）
  T.PROG.best[1] = 12345; T.PROG.clears[1] = 7; T.PROG.diff = 3;
  T.S.puz && (T.PROG.cleared[T.S.puz.id] = 1);
  T.saveProg();
  doc._id.pidInput.value = '20260520';
  T.gotoPid();
  bad += say(T.PROG.clears[1] === 0 && !T.PROG.best[1] && !Object.keys(T.PROG.cleared).length,
    '①种子栏输入 20260520 → 通关次数 / 最佳成绩 / 已通关记录全清空');
  bad += say(T.PROG.all === 0 && T.PROG.diff === 1, '①解锁码失效、难度回到 1 轻松');
  bad += say(!T.unlocked(2) && doc._id.diff.options[1].disabled, '①初始化后 2 休闲重新锁上');
  bad += say(T.S.puz && T.S.puz.d === 1, '①初始化后自动开了 1 轻松的新局');
  bad += say(doc._id.status.textContent.indexOf('初始化完成') >= 0, '①状态栏反馈：' + doc._id.status.textContent);
  // 设置必须保留
  bad += say(typeof T.S.puz.ser === 'number', '①题目数据完好（设置与题库未被破坏）');
  // 幂等：再输一次不会出错
  doc._id.pidInput.value = '20260520';
  T.gotoPid();
  bad += say(T.PROG.diff === 1 && doc._id.status.textContent.indexOf('初始化完成') >= 0,
    '①重复输码幂等（不会出错、不会叠加副作用）');
  // 两个秘籍互不干扰
  doc._id.pidInput.value = '20201220';
  T.gotoPid();
  bad += say(T.PROG.all === 1 && T.unlocked(5), '①初始化后仍可用 20201220 解锁全部难度');

  // v0.7：种子号输入框右击 = 输入框专用菜单，首项「粘贴」
  const menuText = () => [...doc._id.menu.children].map((c) => c.textContent);
  doc._id.pidInput.value = '#1000001';
  doc.dispatch('contextmenu', { preventDefault() {}, clientX: 10, clientY: 10, target: doc._id.pidInput });
  bad += say(doc._id.menu.hidden === false, '种子号输入框右击 → 菜单打开');
  const mtxt = menuText();
  bad += say(mtxt.length > 0 && mtxt[0].indexOf('粘贴') >= 0,
    '输入框菜单第一项就是「粘贴」（实际：' + (mtxt[0] || '空') + '）');
  bad += say(mtxt.join('|').indexOf('全选') >= 0 && mtxt.join('|').indexOf('剪切') >= 0 &&
    mtxt.join('|').indexOf('复制') >= 0 && mtxt.join('|').indexOf('清空') >= 0,
    '输入框菜单含 粘贴/全选/剪切/复制/清空：' + mtxt.join(' / '));
  // 点「粘贴」→ 剪贴板内容进输入框（clipboard.readText 是 Promise，等它落地）
  CLIP = '1000003';
  const pasteItem = doc._id.menu.children[0];
  pasteItem.dispatch('click', { target: { closest: () => null } });
  await Promise.resolve(); await Promise.resolve();
  await new Promise((r) => setImmediate(r));
  bad += say(doc._id.pidInput.value === '1000003',
    '点「粘贴」→ 剪贴板内容填入输入框（' + doc._id.pidInput.value + '）');
  bad += say(doc._id.menu.hidden === true, '执行后菜单自动关闭');
  bad += say(doc._id.status.textContent.indexOf('已粘贴') >= 0, '粘贴有状态栏反馈：' + doc._id.status.textContent);
  // 粘贴完直接按 ✓ 能进题
  T.gotoPid();
  bad += say(+pidNow() === 1000003, '粘贴后按 ✓ 直接进入 #' + pidNow());
  // 「清空」
  doc._id.pidInput.value = '#1000001';
  doc.dispatch('contextmenu', { preventDefault() {}, clientX: 10, clientY: 10, target: doc._id.pidInput });
  const clearItem = doc._id.menu.children[doc._id.menu.children.length - 1];
  clearItem.dispatch('click', { target: { closest: () => null } });
  bad += say(doc._id.pidInput.value === '', '「清空」→ 输入框空了');
  // 通用菜单仍然只认它自己那套（不含粘贴）
  doc.dispatch('contextmenu', { preventDefault() {}, clientX: 10, clientY: 10, target: { closest: () => null } });
  bad += say(menuText().join('|').indexOf('粘贴') < 0, '非输入框区域右击 → 仍是通用菜单（无「粘贴」项）');
  bad += say(menuText().join('|').indexOf('最佳成绩') >= 0, '通用菜单仍含「🏆 最佳成绩」');

  console.log('DOM 交互用例失败数:', bad, bad ? '✗' : '✓');
  return bad;
}

(async () => {
  const stage2Fail = await stage2(m[1]);
  process.exit(fail || unitFail || stage2Fail ? 1 : 0);
})();
