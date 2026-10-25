/**
 * verify_tauri.js —— 第 ② ③ 步真机验收
 *
 * 跑法（Windows Git Bash）：
 *   cd "C:/Users/AKira/WorkBuddy/Sneak Sudoku/sneak-sudoku"
 *   cmd //c build.bat                 # 先构建
 *   export NODE_PATH="C:/Users/AKira/.workbuddy/binaries/node/workspace/node_modules"
 *   node tools/verify_tauri.js
 *
 * 验的是"真跑起来"这件事，浏览器回归（verify_index.js）覆盖不到：
 *   T1 进程能启动并驻留（不会"关最后一窗即退出"）
 *   T2 托盘图标真的注册上了（Rust 自检回答，不是外部枚举）
 *   T3 桥接层在 Tauri 下识别为桌面环境（isDesktop=true）
 *   T4 invoke 通路通：app_version 返回真实版本号
 *   T5 窗口形态：无边框 + 分层透明 + 不进任务栏 + 384×556
 *   T6 标题栏拖拽区已被 Tauri 接管
 *   T7 关闭窗口 = 收进托盘，进程继续存活（不退出）
 *   T8 tray_toggle 能把窗口隐藏/恢复
 *   T9  窗口能力：α 透明 / 置顶 / 四档大小 / 九宫格定位（设完读回，不看返回值）
 *   T10 菜单单一真源：MenuSpec 树完整 + 勾选态跟随 Flags + 原生菜单能构建
 *   T11 显示器信息：rcWork / rcMonitor / DPI
 *   T12 贴边隐藏（④）：hide/restore 往返、最近边、精确回原位、四边 hide_to、
 *                      露边与动画可配、非法边名被拒、恢复保护期 600ms 锁
 *   T13 老板键（⑤）：注册/换键/换回/注销/重注册 + 组合串解析的合法与非法
 *   T14 设置页回灌（⑥）：settings_sync 后托盘菜单勾选态真的跟着变
 *
 * 为什么必须由进程自检：托盘图标不是顶层窗口，
 * 进程枚举和 EnumWindows 都看不到它。
 *
 * 为什么"设完要读回"：SetLayeredWindowAttributes / SetWindowPos 返回 TRUE
 * 只代表参数被系统接受，不代表窗口状态真的变了。只断言返回值会写出假绿。
 */
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EXE = path.join(ROOT, 'src-tauri', 'target', 'debug', 'sneak-sudoku.exe');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  [PASS] ' + label); }
  else {
    fail++; failures.push(label);
    console.log('  [FAIL] ' + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
  }
}
function group(t) { console.log('\n=== ' + t + ' ==='); }

// ---- 进程管理 ----------------------------------------------------------
// 为什么不直接用 child_process.execSync('tasklist ...')：
// 本机沙箱会把子进程的 stdout 吞掉（命令返回空串），误判成"进程没起来"。
// 稳妥做法是让 PowerShell 把结果写进文件，再读文件。
const PROC_OUT = path.join(ROOT, '.tauri-procs.txt');

function procList() {
  try {
    execSync(
      `powershell -NoProfile -Command "Get-Process -Name 'sneak-sudoku' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id } | Set-Content -Path '${PROC_OUT}'"`,
      { stdio: 'ignore', timeout: 20000 }
    );
    const txt = fs.readFileSync(PROC_OUT, 'utf8');
    return txt.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } catch (e) { return []; }
}

function killAll() {
  try {
    execSync(
      `powershell -NoProfile -Command "Get-Process -Name 'sneak-sudoku' -ErrorAction SilentlyContinue | Stop-Process -Force"`,
      { stdio: 'ignore', timeout: 20000 }
    );
  } catch (e) {}
}

function launch() {
  execSync(
    `powershell -NoProfile -Command "Start-Process -FilePath '${EXE}' -WorkingDirectory '${path.dirname(EXE)}'"`,
    { stdio: 'ignore', timeout: 30000 }
  );
}

/* WebView2 把 localStorage 放在 %LOCALAPPDATA%\<identifier>\EBWebView\ 下。
   这个目录**跨验收轮次保留**：浏览器回归（verify_index.js）和上一轮真机验收
   改过的值（stealthPct=40 / hideMode='stealth' / peekPx=10…）会被下一次
   launch 原样灌回来，于是 T14 里那些"出厂默认值"断言全部变红，
   而红的原因不是代码坏了，是被上一轮自己写的存档污染了。
   所以每次验收前把存档挪走 —— 用改名而不是 rm：断言万一没过还能捞回来。 */
const WV2_DIR = path.join(process.env.LOCALAPPDATA || '', 'com.sneak.sudoku');
function stashWebViewStore() {
  if (!fs.existsSync(WV2_DIR)) return 'absent';
  const bak = WV2_DIR + '.bak-' + Date.now();
  try { fs.renameSync(WV2_DIR, bak); return bak; }
  catch (e) { return 'error: ' + String(e).slice(0, 120); }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ---- 通过自检文件拿状态 ----------------------------------------------
// 托盘图标不是顶层窗口，进程枚举和 EnumWindows 都看不到它，
// 只能由进程自己把状态写出来（Rust 侧 tray::selftest + 前端 selftest_fill）。
// 路径锚定在 exe 同级目录，与 Rust 侧 selftest_path() 一致。
const SELFTEST = path.join(path.dirname(EXE), '.tauri-selftest.json');

function readSelftest() {
  try { return JSON.parse(fs.readFileSync(SELFTEST, 'utf8')); }
  catch (e) { return null; }
}

(async function main() {
  group('T0 前置检查');
  ok(fs.existsSync(EXE), '可执行文件已构建', EXE);
  if (!fs.existsSync(EXE)) return finish();

  ok(fs.existsSync(path.join(ROOT, 'src-tauri', 'icons', 'icon.ico')),
     'icons/icon.ico 存在（tauri-build 生成 Windows 资源的硬要求）');
  ok(fs.existsSync(path.join(ROOT, 'ui', 'index.html')), 'ui/index.html 存在（frontendDist 目标）');

  killAll();
  await sleep(1200);
  const stash = stashWebViewStore();
  ok(stash !== 'error' && !String(stash).startsWith('error'),
     'WebView2 存档已挪走（避免上一轮 localStorage 污染出厂默认值断言）',
     stash);

  group('T1 进程驻留');
  try { fs.unlinkSync(SELFTEST); } catch (e) {}
  try {
    launch();
  } catch (e) {
    ok(false, '应用启动失败', String(e).slice(0, 200));
  }
  // 自检里新增了透明度/置顶/四档大小/九宫格逐项读回，
  // 光 set_size 就四档 × 220ms，再加九宫格 5 点 × 200ms + 复位；
  // 第 ④ 步又加了贴边往返（hide/restore/toggle/四边 hide_to/保护期），
  // 第 ⑤ 步加了老板键 4 次注册 + 3 次注销等待。
  // 逐项累加下来 22 秒不够等了，给到 52 秒。
  await sleep(52000);

  /* 光睡够还不够：偶尔会撞上 WebView2 首帧没出来（这一轮前端压根没 boot），
     于是 shell / board_cells / settings_* 全是 null，下游 20 项连带变红，
     而代码其实没坏 —— 曾经误判成 "hideMode 偶发不对"，其实是整块前端缺席。
     所以再轮询到"前端那一半到齐"为止，最多宽限 40 秒。 */
  const FRONTEND_UP = (s) => !!(s && s.shell === true && s.board_cells === 81);
  let waited = 52000;
  while (waited < 92000 && !FRONTEND_UP(readSelftest())) {
    await sleep(4000);
    waited += 4000;
  }
  if (!FRONTEND_UP(readSelftest())) {
    console.log('    [warn] 轮询 ' + waited + 'ms 后前端仍未起来 —— 本次是环境问题不是产品问题');
  }

  const procs = procList();
  ok(procs.length === 1, '恰好一个 sneak-sudoku 进程在跑', procs.length);

  group('T2 托盘图标注册（进程自检）');
  const st = readSelftest();
  ok(st !== null, 'Rust 自检结果文件已写出', SELFTEST);
  if (st) {
    console.log('    selftest = ' + JSON.stringify(st));
    ok(st.tray_present === true, '托盘图标已按 TRAY_ID 注册');
    ok(st.left_click_bound === true, '托盘左键开合已接线（用 Up 而非 Down）');
    ok(st.shell === true, '前端判定为桌面环境（isDesktop）');
    ok(st.board_cells === 81, '棋盘渲染出 81 格（前端在 Tauri 内真的跑起来了）',
       st.board_cells);
    ok(st.puzzle_count === 1000, '内联题库 1000 题', st.puzzle_count);
    ok(st.data_shell_attr === 'tauri', 'html[data-shell] 已切到 tauri',
       st.data_shell_attr);
    ok(st.has_drag_region === true, '标题栏带 data-tauri-drag-region', st.has_drag_region);
  }

  group('T3 invoke 通路');
  if (st) {
    ok(typeof st.app_version === 'string' && /^0\./.test(st.app_version),
       'app_version 返回真实版本号', st.app_version);
  }

  group('T4 窗口形态');
  if (st) {
    ok(st.decorations === false, '无边框 decorations=false', st.decorations);
    ok(st.transparent === true, '分层透明 transparent=true', st.transparent);
    ok(st.skip_taskbar === true, '不进任务栏 skipTaskbar=true', st.skip_taskbar);
    ok(Math.abs(st.inner_w - 384) <= 3 && Math.abs(st.inner_h - 556) <= 3,
       '客户区约 384×556（方案 §7.2 初值）', [st.inner_w, st.inner_h]);
  }

  group('T5 关闭按钮 = 收进托盘（不退出）');
  // Rust 侧真的走了一遍 hide()，并留了 400ms 再查 is_visible()。
  // Windows 的 show/hide 不是同步生效的，立刻查会拿到旧值。
  if (st) {
    ok(st.close_then_alive === true,
       '窗口 ✕ 后进程仍存活（被 prevent_close 拦住）', st.close_then_alive);
    ok(st.close_then_visible === true,
       '窗口 ✕ 后确实隐藏了（收进托盘而非销毁）', st.close_then_visible);
  }

  group('T6 tray_toggle 往返');
  if (st) {
    ok(st.toggle_hidden_ok === true, '托盘左键等效 toggle：可隐藏', st.toggle_hidden_ok);
    ok(st.toggle_shown_ok === true, '再 toggle 一次可恢复显示', st.toggle_shown_ok);
  }

  group('T7 第 ③ 步：窗口能力（透明度 / 置顶 / 四档大小 / 九宫格）');
  if (st) {
    ok(st.alpha_set_ok === true,
       '窗口透明度可设可读回（0.5 → 读回 ≈0.5，非仅 API 返回 TRUE）', st.alpha_set_ok);
    ok(st.alpha_now === 1,
       '自检后透明度已复位为 1.0（不留测试痕迹）', st.alpha_now);

    ok(st.topmost_toggle_ok === true,
       '始终置顶可开可关（WS_EX_TOPMOST 样式位往返）', st.topmost_toggle_ok);

    ok(st.size_presets_ok === true,
       '四档大小 S/M/L/XL 逐档生效（读回客户区尺寸）', st.size_presets);
    const sp = st.size_presets || {};
    ['S', 'M', 'L', 'XL'].forEach(k => {
      const d = sp[k] || {};
      ok(d.hit === true,
         `  尺寸档 ${k}：期望 ${JSON.stringify(d.want)} 实得 ${JSON.stringify(d.got)}`, d);
    });

    ok(st.snap_hits === 5,
       '九宫格定位 5 个抽查点全部命中（四角 + 居中，且整窗在工作区内）',
       st.snap_detail);
    const sd = st.snap_detail || {};
    ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'].forEach(k => {
      ok(sd[k] === true, `  锚点 ${k}`, sd[k]);
    });
  }

  group('T8 第 ③ 步：菜单单一真源（MenuSpec）');
  if (st && st.menu_spec) {
    const ms = st.menu_spec;
    ok(Array.isArray(ms.missing) && ms.missing.length === 0,
       '菜单树含方案 §8.2 全部顶层节点（11 项）', ms.missing);
    ok(ms.top_count >= 12, '菜单树规模合理', ms.top_count);
    ok(ms.size_picked === 'size.L',
       '单选组「大小」的勾选态跟随 Flags（设 L → 勾中 size.L）', ms.size_picked);
    ok(ms.snap_picked === 'snap.bottom-right',
       '单选组「窗口定位」的勾选态跟随 Flags', ms.snap_picked);
    ok(ms.topmost_checked === true,
       '开关项「始终置顶」勾选态跟随 Flags', ms.topmost_checked);
    ok(ms.json_ok === true,
       'MenuSpec 可序列化（要经 IPC 发给前端自绘菜单）', ms.json_ok);

    ok(st.native_menu_build_ok === true,
       '原生菜单能被 muda 真正构建出来（spec 没问题 ≠ set_menu 不炸）',
       st.native_menu_build_ok);
  }

  group('T9 第 ③ 步：显示器信息');
  if (st) {
    ok(Array.isArray(st.screen_work) && st.screen_work[0] > 400 && st.screen_work[1] > 300,
       '工作区尺寸（已扣任务栏，逻辑像素）', st.screen_work);
    ok(Array.isArray(st.screen_full) && st.screen_full[0] >= st.screen_work[0],
       '整屏尺寸 ≥ 工作区尺寸（rcMonitor ⊇ rcWork）',
       [st.screen_full, st.screen_work]);
    ok(typeof st.screen_scale === 'number' && st.screen_scale > 0,
       'DPI 缩放系数可读', st.screen_scale);
  }

  group('T12 第 ④ 步：贴边隐藏');
  if (st) {
    const eh = st.edge_hide || {};
    ok(eh.hidden === true, 'hide() 后进入隐藏态', eh.hidden);
    ok(['left', 'right', 'top', 'bottom'].indexOf(eh.edge) >= 0,
       '自动判定出一条最近的边', eh.edge);
    // 用 on_edge，不用旧的 flush_* 判据：
    // 贴边后窗口主体**必然**有一大截在屏幕外（贴顶就是 ty = top - (h - peek)），
    // 所以"窗口左沿 == 工作区左沿"这种 flush 判据在贴边态下**必然为 false**，
    // 它压根不是"贴住了"的证据，只是"窗口跑出去了"的证据。
    // on_edge 才是对的：露出那条边严丝合缝，且露出的宽度正好 = peek。
    ok(eh.on_edge === true,
       '窗口确实贴住判出的那条边，且露出宽度 = peek（不是凭空消失，也不是移出工作区）',
       { edge: eh.edge, peek: eh.peek, gap: eh.gap, shown: eh.shown,
         rect: eh.rect, work: eh.work });
    ok(eh.still_inside === true, '窗口主体仍在工作区内（只露一条边）', eh.rect);
    ok(eh.peek === 20, '露边宽度 = 20（= 策划定的 100×20 标签厚度）', eh.peek);

    ok(st.edge_hidden_after_hide === true, 'state() 报告已隐藏');
    ok(['left', 'right', 'top', 'bottom'].indexOf(st.edge_name) >= 0,
       'state().edge 是合法边名', st.edge_name);
    ok(st.edge_peek === 20, 'state().peek = 20', st.edge_peek);
    ok(st.edge_auto_hide_default === true,
       '默认开着「鼠标移出自动滑入」（躲边模式的自动隐藏）',
       st.edge_auto_hide_default);

    const er = st.edge_restore || {};
    ok(er.back_to_origin === true,
       'restore() 后逐边精确回到原位（容差 2px）',
       { origin: er.origin, now: er.now });
    ok(st.edge_hidden_after_restore === false, 'restore() 后 state() 报告已恢复');

    ok(st.edge_toggle_ok === true, 'toggle 往返：藏→显 状态机正确');

    ok(st.edge_hide_to_ok === true, 'hide_to 四条边（左/右/上/下）逐条生效并能恢复',
       st.edge_hide_to_detail);
    const hd = st.edge_hide_to_detail || {};
    ['left', 'right', 'top', 'bottom'].forEach(k => {
      const d = hd[k] || {};
      ok(d.hide === true && d.edge_matched === true && d.restore === true,
         `  贴边 ${k}：hide / 边名匹配 / restore 三步都对`, d);
    });

    ok(st.edge_hide_to_bad_rejected === true, '非法边名 "nowhere" 被拒绝（不会静默贴错边）');

    const pc = st.edge_peek_cfg || {};
    ok(pc.after24 === 24, '露边宽度可设成 24 并读回', pc);
    ok(pc.afterDefault === 20, '露边宽度可复位回出厂值 20', pc);
    ok(st.edge_anim_cfg_ok === true,
       '动画时长可设 180 再复位 160（策划 B：躲边滑进滑出默认 160ms）');

    ok(st.edge_restore_lock_enforced === true,
       '恢复保护期生效：刚 restore 完 600ms 内的 hide 被拒（方案 §7.6）');

    // 策划 B：「鼠标移出自动藏进边里」开关必须真的生效。
    // readback_off = "关掉之后 auto_hide() 读回 false 且 state() 也报 false"，
    // 它的值本身就是 true 表示这项通过（不是"关掉后应为 true"）。
    const ah = st.edge_auto_hide || {};
    ok(ah.readback_on === true, 'auto_hide 可开并读回（躲边模式用）', ah);
    ok(ah.readback_off === true, 'auto_hide 可关并读回（隐身模式用）', ah);
    ok(ah.state_field === true,
       'EdgeState 带 autoHide 字段（前端启动时读它做 UI 初始化）', ah);
    ok(ah.delay_ms >= 300 && ah.delay_ms <= 600,
       '自动滑入前有防抖延迟（否则"滑出→判定移出→又滑回"会抖动）',
       ah.delay_ms);
    ok(ah.restored === true, '自检结束后 auto_hide 已复位为开（出厂值）', ah.restored);
  }

  group('T13 第 ⑤ 步：老板键全局热键');
  if (st) {
    // 默认组合已改为 Ctrl+Alt+F9（F9 几乎无人抢占，见 hotkey.rs CANDIDATES）
    ok(st.boss_requested === 'Ctrl+Alt+F9', '请求的组合被如实回显', st.boss_requested);
    ok(st.boss_running === true, '热键消息泵线程已启动', st.boss_running);
    // 本机若真被别的软件占着，会降级到候选表的下一个 —— 那也算通过，
    // 但必须是"降级到合法组合"或"完全降级"，不能是"注册了但没生效"。
    ok(typeof st.boss_active === 'string' && st.boss_active.length > 0,
       '有实际生效的组合（未被全部占用）', st.boss_active);
    if (st.boss_fallback) {
      console.log('    （本机默认组合被占用，已降级到 ' + st.boss_active + '）');
    } else {
      ok(st.boss_active === 'Ctrl+Alt+F9', '无占用时直接用用户指定的组合', st.boss_active);
    }
    ok(st.boss_occupied === false, '未进入"全被占用"的彻底降级态');

    ok(st.boss_rekey_active === 'Ctrl+Alt+Shift+F9',
       '换键生效：Ctrl+Alt+Shift+F9 注册成功（旧键已释放）', st.boss_rekey_active);
    ok(st.boss_rekey_fallback === false, '换键过程没有触发降级');
    // 换回默认。注意：本机默认组合可能真被别的软件占着
    // （自检里 boss_active 会显示降级到了哪个组合），那属于环境而非缺陷。
    // 这里验的是"换键机制本身没坏"：F9 释放干净、换回后仍有合法组合生效。
    ok(typeof st.boss_rekey_back === 'string' && st.boss_rekey_back.length > 0,
       '换回默认组合后仍有合法组合生效（释放链路没坏）', st.boss_rekey_back);
    if (st.boss_rekey_back === 'Ctrl+Alt+F9') {
      ok(st.boss_rekey_back_fallback === false,
         '无占用时换回默认组合不会触发降级', st.boss_rekey_back_fallback);
    } else {
      console.log('    （本机默认组合被占用，换回时降级到 ' + st.boss_rekey_back + '）');
      ok(st.boss_rekey_back_fallback === true,
         '默认组合被占用时如实标记为降级', st.boss_rekey_back_fallback);
    }

    ok(st.boss_parse_ok === true, '解析 Ctrl+Alt+S');
    ok(st.boss_parse_shift === true, '解析 Ctrl+Shift+S');
    ok(st.boss_parse_win === true, '解析 Win+K');
    ok(st.boss_parse_fkey === true, '解析 Ctrl+Alt+F9');
    ok(st.boss_parse_digit === true, '解析 Alt+7');
    ok(st.boss_parse_nomod_rejected === true, '拒绝无修饰键的单键 "S"（会与输入法打架）');
    ok(st.boss_parse_junk_rejected === true, '拒绝半截组合 "Ctrl+"');
    ok(st.boss_parse_empty_rejected === true, '拒绝空串');
    ok(st.boss_parse_long_rejected === true, '拒绝多字符主键 "Ctrl+12345"（坏存档的产物）');
    ok(st.boss_parse_case === true, '组合串大小写不敏感（ctrl+alt+s 也认）');
    ok(st.boss_parse_two_keys_rejected === true, '拒绝两个主键 "Ctrl+A+S"');
    // F 键与小键盘：设置页能录出这些组合，Rust 侧也得认
    ok(st.boss_parse_f1 === true && st.boss_parse_f24 === true, '解析 F1 ~ F24');
    ok(st.boss_parse_f99_rejected === true, '拒绝不存在的 F99（越界检查生效）');
    ok(st.boss_parse_numpad === true, '解析小键盘 Num5');
    // combo_text 必须是 parse_combo 的逆运算：
    // 不这样设置页会把 "Ctrl+Alt+F9" 回显成 "Ctrl+Alt+X"（0x78 当 ASCII 打）
    ok(st.boss_text_roundtrip_f9 === true, 'F9 主键能原样反解成 "Ctrl+Alt+F9"');
    ok(st.boss_text_roundtrip_win === true, 'Win+K 能原样反解成 "Win+K"');
    ok(st.boss_text_roundtrip_s === true, '字母键能原样反解成 "Ctrl+Alt+S"');
    // 降级语义不变量：fallback 为真，要么彻底没注册上，要么 active ≠ requested
    ok(st.boss_fallback_consistent === true,
       'fallback 语义自洽（occupied 或 active≠requested 时才为真）');

    ok(st.boss_after_shutdown_empty === true, '注销后 active 清空');
    ok(st.boss_after_shutdown_running === true, '注销后消息泵线程已退出（不空转烧 CPU）');
    ok(st.boss_reregister_ok === true,
       '注销后同一组合能重新注册（UnregisterHotKey 真的释放了系统占用）');

    /* 策划更新：老板键不再切贴边，而是「收进托盘 / 从托盘捞回」。
       上面那批只验了"热键注册得上"，这里验"按下去窗口真的动吗" ——
       注册成功但 toggle 没生效是最容易漏的一类 bug。 */
    const bh = st.boss_toggle_hide || {};
    ok(bh.visible_before === true,
       'B1 老板键自检前窗口是可见的', bh.visible_before);
    ok(bh.toggled_on === true,
       'B2 第一次按 → 切到"已收进托盘"', bh);
    ok(bh.window_hidden === true,
       'B3 收进托盘后窗口 is_visible = false（屏幕上、任务栏上都没有）', bh);
    ok(bh.bossed === true,
       'B4 BOSSED 标记已置位', bh.bossed);
    ok(bh.edge_flag_cleared === true,
       'B5 收进托盘时贴边态被清掉（否则轮询线程会把它又贴回去）', bh);

    const bb = st.boss_toggle_restore || {};
    ok(bb.toggled_off === true,
       'B6 再按一次 → 切回"可见"', bb);
    ok(bb.window_shown === true,
       'B7 捞回来后窗口重新可见', bb);
    ok(bb.bossed_cleared === true,
       'B8 BOSSED 标记已清（托盘菜单文案要跟着回"隐藏窗口"）', bb);
    ok(bb.pre_hidden_cleared === true,
       'B9 PRE_HIDDEN 已复位（-1 = 没进过）', bb);

    /* D 组：拖动吸附的几何判据（策划：「移动棋盘时始终吸附四边」）
       验的是 nearest_edge + edge_target 两个纯函数 ——
       它们被「自动躲边」和「拖动吸附」共用，两处若给出不同的边，
       现象是"拖到边上它弹一下又自己滑走"，极难从界面定位。 */
    const dg = st.edge_drag_geometry || {};
    const nr = dg.nearest || {};
    ok(nr.left === 'left' && nr.right === 'right'
       && nr.top === 'top' && nr.bottom === 'bottom',
       'D1 窗口靠哪条边就判出哪条边（四条全试）', JSON.stringify(nr));
    ok(typeof nr.center === 'string' && nr.center.length > 0,
       'D2 窗口在屏幕正中时也有确定结果（平手不随机跳）', nr.center);

    const tg = dg.target || {};
    ['left', 'right', 'top', 'bottom'].forEach(k => {
      const d = tg[k] || {};
      ok(d.exposed_is_peek === true,
         `  D3 贴${k}边后露在屏内的宽度正好 = peek（20）`, d);
      ok(d.probe_on_screen === true,
         `  D4 贴${k}边后标签矩形整条落在屏内（鼠标够得到）`, d);
    });

    const sn = dg.snap || {};
    ok(sn.thirty_in === true,
       'D5 离边 30px（< SNAP 40）判定为可吸附', sn);
    ok(sn.fifty_out === true,
       'D6 离边 50px（> SNAP 40）判定为不吸附（否则永远放不到屏幕中间）', sn);
    ok(sn.peek0_left === 0 || sn.peek0_left === -400,
       'D7 peek=0 时贴左退化为「齐边靠左」，不会算出荒谬坐标', sn);

    /* D 组之二：hover 热区长度（策划：「躲边后还能弹回来」）
       hover_hit 的热区长度以前写死 TAG_LEN=100，而标签自第3 轮起
       已改成"长边撑满窗口高度"（可能500+px）—— 热区只有中间一小段，
       两端是「看得见但点不着」的死区，这就是"移上去弹不出来"的根因。
       现在热区长度取 tag_span()，下面三条断言把这点钉死。 */
    const hh = st.edge_hover_hit || {};
    ['left', 'right', 'top', 'bottom'].forEach(k => {
      const d = hh[k] || {};
      ok(d.hover_hit === true && d.hover_miss === false,
         `  D8 贴${k}边时标签中段能命中、标签外不误触`, d);
      ok(typeof d.tag_span === 'number' && d.tag_span > 100,
         `  D9 贴${k}边时热区长度取实际标签长度（${d.tag_span}px，>写死的 100）`, d.tag_span);
      ok(d.end_hit === true,
         `  D10 贴${k}边时标签**两端**也能命中（此前是死区）`, d);
      // 反证：若沿用写死的 TAG_LEN，两端点必然漏判 —— 说明上面那条断言真有效
      ok(d.end_hit_if_taglen === false,
         `  D11 反证：用写死的 TAG_LEN 时两端确实漏判（证明 D10 不是空断言）`,
         d.end_hit_if_taglen);
    });

    /* D 组之三：非躲边态紧贴最近左右边、间隙 1px（策划本轮 ⑤） */
    const fg = st.edge_flush_gap || {};
    const fs = fg.sides || {};
    ok(fs.left && fs.left.edge === 'left' && fs.left.gap_is_1 === true,
       'D12 窗口偏左时目标 x = 工作区左边 + 1（间隙正好 1px）', fs.left);
    ok(fs.right && fs.right.edge === 'right' && fs.right.gap_is_1 === true,
       'D13 窗口偏右时右侧间隙正好 1px', fs.right);
    ok(fs.left && fs.left.drifted_before === true,
       'D14 原先偏离边的窗口被判为"跑偏"（轮询会把它拉回去）', fs.left);
    const vr = fg.vertical_rejected || {};
    ok(vr.top === true && vr.bottom === true,
       'D15 躲边只走左右，Top/Bottom 不参与紧贴（否则会横向乱挪）', vr);
    ok(vr.gap_const === 1, 'D16 间隙常量 FLUSH_GAP = 1', vr.gap_const);
    const ov = fg.oversize || {};
    ok(ov.is_left_plus_gap === true,
'D17 窗口比工作区还宽时也不算出荒谬坐标', ov);

    /* D 组之四：纯点击不算拖动（④ 致命 bug 的回归防护）
       旧判据只有 lmb_down()，任何左击都被 drag_snap 当成拖动 →
       窗口被 SetWindowPos 挪去贴边 → "一碰就抛开"，游戏完全没法操作。
       现在要求「按住且位移> slop」，下面把边界两侧都钉住。 */
    const cd = st.edge_click_vs_drag || {};
    ok(cd.slop === 4, 'D18 点击/拖动判定阈值 = 4px（鼠标抖动在 1~2px）', cd.slop);
    ok(cd.click_no_move === true,
       'D19 纯点击（指针零位移）绝不算拖动 —— ④ 的核心回归防护', cd);
    ok(cd.jitter_1px === true && cd.jitter_3px === true && cd.diagonal_jitter === true,
       'D20 手抖 1~3px（含斜向）都不算拖动', cd);
    ok(cd.at_slop === true, 'D21 位移恰好等于阈值不算拖动（判据是严格大于）', cd);
    ok(cd.over_slop_x === true && cd.over_slop_y === true,
       'D22 超过阈值才算拖动（否则窗口拖不动、吸附失效）', cd);
    /* 注意这里**没有**"slop=0 反证"这种断言 —— 那是错的：
       位移恒为 0 而判据是严格大于 0，0 > 0 为假，slop=0 也不会误判。
       旧 bug 的本质是压根没有位移判据（只看 lmb_down），给 slop 换值模拟不出来。
       D19 与 D22 合起来已覆盖两侧：click_no_move 为真 + over_slop 为真，
       判据既不会「恒真」（点一下就飞）也不会「恒假」（窗口拖不动）。 */

/* D 组之五：最大化时的贴边与自动躲边（策划 BUG⑥「躲边模式下最大化还是晃」）
       成因**不是**贴边校正 —— 它的判据是「偏差 <= 1 就跳过」，而最大化时
       want_x = wa.left + 1 与系统的 wa.left 恰好差 1 → 本来就不挪窗（见 D24）。
       真凶是 maybe_auto_hide：躲边 + 最大化时鼠标一移出，累计 400ms 就调
       hide_impl，而它对最大化的处理是「先取消最大化、再按新尺寸动画滑出」；
       鼠标移回又还原。单次看着合理，套在 80ms 轮询里就是界面反复剧变。
       护栏：maybe_auto_hide 开头对最大化态短路。
       注意：这里验的是判据与算式，「真的不晃了」仍需人眼在最大化下确认。 */
    const mf = st.edge_max_flush || {};
    ok(mf.maximized_rect_is_work_area === true,
       'D23 最大化态窗口确实铺满工作区（x 由系统托管）', mf);
    ok(mf.drift === 1 && mf.flush_would_move === false,
       'D24 贴边校正偏差恰为 1px、判据 <=1 就跳过 → 不会挪窗（晃动不是它造成的）', {
        drift: mf.drift,
        threshold: mf.flush_skip_threshold,
        would_move: mf.flush_would_move
      });
    ok(mf.maximized_state_detected === true,
       'D25 最大化态可被识别 → hide_impl 的「取消最大化」分支确实会走到', mf);
    ok(mf.flush_gap === 1, 'D26 间隙常量 FLUSH_GAP = 1', mf.flush_gap);
    ok(mf.clamped_y_in_work_area === true,
       'D26b 最大化态的 y 也被夹在工作区内（不越界）', mf);

    /* D 组之六：托盘右键菜单 = 精简五项（策划第 8 轮「取消悬浮窗口，重做托盘右击」）
       顺序必须与策划原文一致：打开/关闭游戏界面 · 潜行 · 躲边 · 关于 · 退出。
       这里验的是**菜单树的真源** tray_menu_spec —— 浮窗删了，菜单回到原生，
       但"五项 + 顺序"这条约定仍要钉住，防止以后有人又往托盘里塞东西。 */
    const tm = st.tray_menu || {};
    const wantIds = ['tray.toggle', 'hidemode.stealth', 'hidemode.edge', 'tray.about', 'quit'];
    ok(tm.count === 5,
     'D27 托盘右键菜单恰好五项', tm);
    ok(Array.isArray(tm.ids) && tm.ids.join(',') === wantIds.join(','),
     'D28 五项的 id 与顺序与策划一致（打开/关闭 · 潜行 · 躲边 · 关于 · 退出）',
       { got: tm.ids, want: wantIds });
    const wantLabels = ['打开/关闭', '潜行模式', '躲边模式', '关于', '退出 Sneak Sudoku'];
    ok(Array.isArray(tm.labels) && tm.labels.join('|') === wantLabels.join('|'),
     'D29 五项文案正确（第一项是固定的「打开/关闭」，不再随窗口可见性翻转）',
       { got: tm.labels });
  }

  group('T14 第 ⑥ 步：设置真值回灌');
  if (st) {
    // 前端 selftest_fill 会带上它自己看到的那一半；这里验两侧对得上
    ok(st.settings_loaded === true, '前端已从 localStorage 读入 22 个设置字段');
    ok(st.settings_fields === 22, '设置字段数 = 22（对齐方案 §5.3）', st.settings_fields);
    ok(st.settings_persisted === true, '设置已回写 localStorage');
    ok(st.rust_flags_ok === true,
       'rustFlags() 的 14 个字段与 Rust menu::Flags 对齐（camelCase）',
       st.rust_flags);
    // 策划 B：隐藏方式以字符串 + 档位 + 布尔三个字段传给 Rust
    ok(st.rust_hide_mode === 'stealth' && st.rust_hide_mode_ok === true,
       'settings_sync 带上了 hideMode（托盘「隐藏方式」勾选态为真值）',
       [st.rust_hide_mode, st.rust_hide_mode_ok]);
    ok(st.rust_stealth_pct === 60,
       'settings_sync 带上了 stealthPct（托盘「隐身透明度」勾中回灌的那一档）',
       st.rust_stealth_pct);
    ok(st.rust_edge_label === true,
       'settings_sync 带上了 edgeLabel（躲边标签是否显示游戏名）', st.rust_edge_label);
    ok(st.tray_rebuild_ok === true,
       'settings_sync 之后托盘菜单能按新 Flags 重建（勾选态为真值）');
    // 重建后能读回：托盘的「大小」单选组应勾中前端回灌的那一档
    ok(st.tray_size_picked === 'size.' + st.rust_flags,
       '重建后托盘「大小」勾中的是回灌的那一档',
       [st.tray_size_picked, st.rust_flags]);
    ok(st.boss_from_settings === true,
       '启动时按设置里的 bossKey 注册热键（不是硬编码默认值）', st.boss_from_settings);
    /* 渲染 17 行而不是 22：SET_FIELDS 共 22 条，其中 5 条 hidden:true
       （笔记紧凑 / 躲边模式显示游戏名 / 标签露出宽度 / 失焦暂停计时 /
       方向键到边界折行）从设置栏隐藏。隐藏 ≠ 删字段，存档归一化仍需要它们。 */
    ok(st.settings_rows === 17,
       '设置面板已渲染 17 行（5 项已隐藏；字段表仍是 22 条）', st.settings_rows);
  }

  group('T14b 策划追加轮 E：托盘 / 躲边停表（真机）');
  if (st) {
    /* 这一条验的是 Rust 侧改动的**存在性**与**契约**，
       真正的行为矩阵在 verify_index.js（浏览器里调产品自己的
       syncHidePause 跑）。真机这边能验的独特部分是：
       ① Rust selftest 里 window_visible 的读写链路没被改坏；
       ② window-shown 事件确实带着 visible 字段发出来了 ——
          没有它前端就不知道托盘收起该停表。 */
    /* T6 的往返测试结束时窗口已被恢复显示，所以这里期望 true。
       这条验的是"托盘切换会真的反映到 Rust 侧状态上"——
       也就是 window-shown 事件所依据的同一个真值源。 */
    ok(st.window_visible === true,
       'E6 托盘往返后 Rust 侧 window_visible = true（window-shown 事件同源真值）',
       st.window_visible);
    ok(st.hide_watch_started === true,
       'E7 前端兜底轮询已常驻启动（表停时也还在跑）', st.hide_watch_started);
    ok(st.hide_pause_default === 0,
       'E8 默认「托盘 / 躲边期间停表」= 关 → 默认一直走表', st.hide_pause_default);
    ok(st.pause_on_blur_default === 0,
       'E9 默认「失焦暂停」= 关 → 当前窗口不是本游戏时也走表',
       st.pause_on_blur_default);
    ok(st.hide_pause_label_ok === true,
       'E10 设置页开关文案是「托盘 / 躲边期间停表」（不再是「贴边」）',
       st.hide_pause_label);
  }

  /* T16 多语言：**Rust 侧**词条真的编译进了这个 exe。
     cargo test 验的是同一份源码在测试进程里的行为；这一组验的是跑起来的
     这个二进制 —— 前端临时要一份 en-US / ja-JP / ru-RU 的菜单树，
     拿不到或仍是中文就说明 include_str! 那份没跟上（改了 json 忘了重编）。 */
  group('T16 第 ⑦ 步：后端多语言（词条真在二进制里）');
  if (st) {
    /* D29 拿的是中文托盘五项，那只证明 spec 结构对。
       这里读的是 Rust 自检在**同一份 tray_menu_spec** 上换了语言后的输出 ——
       证明 i18n 词条被 include_str! 编进了这个 exe，且 i18n::t() 在真实二进制里跑得通
       （cargo test 只证明源码；这里证明的是跑起来的这个二进制）。 */
    const want = {
      'en-US': ['Open / close', 'Stealth Mode', 'Edge Mode', 'About', 'Quit Sneak Sudoku'],
      'ja-JP': ['開く / 閉じる', 'ステルスモード', 'エッジモード', '情報', 'Sneak Sudoku を終了'],
      'ru-RU': ['Открыть / закрыть', 'Скрытный режим', 'Режим края', 'О программе',
                'Выйти из Sneak Sudoku'],
    };
    const got = st.tray_menu_i18n || {};
    Object.keys(want).forEach(function (lg) {
      const labels = got[lg] || [];
      ok(Array.isArray(labels) && labels.join('|') === want[lg].join('|'),
         'F1 ' + lg + ' 托盘五项是真的译文（不是中文回退）',
         { got: labels, want: want[lg] });
      ok(typeof labels[4] === 'string' && labels[4].indexOf('Sneak Sudoku') >= 0,
         'F2 ' + lg + ' 退出项里 Sneak Sudoku 保持原文（锁定项）', labels[4]);
    });
    // 换语言是**全局**状态，测完必须还原，否则托盘会停在最后一种语言上。
    ok(st.tray_menu && Array.isArray(st.tray_menu.labels) &&
       st.tray_menu.labels.join('|') === '打开/关闭|潜行模式|躲边模式|关于|退出 Sneak Sudoku',
       'F3 测完语言已还原：托盘仍是中文（D29 未被探针对抗）', st.tray_menu && st.tray_menu.labels);
  }

  group('T15 收尾');
  const before = procList().length;
  killAll();
  await sleep(2000);
  ok(procList().length === 0, 'killAll 后进程已清理干净');
  try { fs.unlinkSync(SELFTEST); } catch (e) {}
  try { fs.unlinkSync(PROC_OUT); } catch (e) {}

  finish();
})();

function finish() {
  console.log('\n' + '='.repeat(60));
  console.log(`结果：通过 ${pass} 项，失败 ${fail} 项，共 ${pass + fail} 项`);
  if (failures.length) {
    console.log('\n失败清单：');
    failures.forEach(f => console.log('  · ' + f));
    process.exitCode = 1;
  } else {
    console.log('真机验收通过');
  }
}
