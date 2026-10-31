/* ======================================================================
 * 成就（策划：docs/steam/achievements-design.md；联动：docs/steam/achievements-steam.md）
 *
 *  · ACH_DEFS：32 个成就。两种判定方式
 *      stat + goal   绑定统计字段，达到目标值即解锁（Steam 后台也做同样的绑定，显示进度条）
 *      on + test     某个事件发生时判一次（通关、解锁难度、带薪时长、撸猫……）
 *  · ACH_STATS：13 个统计字段，名字与 Steamworks 后台的 Stats 完全一致
 *  · 本地记录 PROG.ach = { API名: 解锁时间戳 }：离线、网页预览、没开 Steam 也照常解锁和展示
 *  · Steam 可用时：新解锁 → steam_unlock；统计变化 → steam_set_stat；一次事件只 steam_store 一次
 *  · 启动对账（Ach.boot）：两边成就取并集、统计取较大值，然后补报给 Steam
 *
 * 入口：Ach.event(类型, 数据)。类型：finish / unlock / combo / bossKey / edgeHide /
 *       paid / petCat / celebrate。名称与描述都是中文原文，显示时过 tr()。
 * ====================================================================== */
var ACH_DEFS = [
  /* A. 职场晋升 */
  { id: 'ACH_FIRST_CLEAR', icon: '🎉', name: '入职第一天', desc: '首次通关任意一局', stat: 'games_total', goal: 1 },
  { id: 'ACH_CLEAR_10', icon: '📄', name: '转正', desc: '累计通关 10 局', stat: 'games_total', goal: 10 },
  { id: 'ACH_CLEAR_50', icon: '📁', name: '骨干员工', desc: '累计通关 50 局', stat: 'games_total', goal: 50 },
  { id: 'ACH_CLEAR_200', icon: '🗄️', name: '部门元老', desc: '累计通关 200 局', stat: 'games_total', goal: 200 },
  { id: 'ACH_ALL_PUZZLES', icon: '🏢', name: '公司合伙人', desc: '题库里的每一道题都通关过',
    on: 'finish', test: function () { return achClearedCount(0) >= PUZZLES.length; } },
  { id: 'ACH_UNLOCK_D2', icon: '📈', name: '升职：休闲', desc: '解锁「休闲」难度', on: 'unlock', test: function (e) { return e.d >= 2; } },
  { id: 'ACH_UNLOCK_D3', icon: '📈', name: '升职：标准', desc: '解锁「标准」难度', on: 'unlock', test: function (e) { return e.d >= 3; } },
  { id: 'ACH_UNLOCK_D4', icon: '📈', name: '升职：专家', desc: '解锁「专家」难度', on: 'unlock', test: function (e) { return e.d >= 4; } },
  { id: 'ACH_UNLOCK_D5', icon: '📈', name: '升职：大师', desc: '解锁「大师」难度', on: 'unlock', test: function (e) { return e.d >= 5; } },
  { id: 'ACH_ALL_D5', icon: '🏆', name: '年度最佳员工', desc: '大师档的每一道题都通关过',
    on: 'finish', test: function () { return achClearedCount(5) >= achPuzzleCount(5); } },

  /* B. 工作能力 */
  { id: 'ACH_CLEAN_1', icon: '📝', name: '零差错汇报', desc: '一局不用提示通关', on: 'finish', test: function (e) { return e.hints === 0; } },
  { id: 'ACH_CLEAN_20', icon: '🥇', name: '质量标兵', desc: '累计 20 局不用提示通关', stat: 'clean_games', goal: 20 },
  { id: 'ACH_COMBO_20', icon: '⚡', name: '效率之星', desc: '一局里连续填对 20 格', stat: 'best_combo', goal: 20 },
  { id: 'ACH_PERFECT_RUN', icon: '💯', name: '一气呵成', desc: '不用提示、不填错任何一格通关',
    on: 'finish', test: function (e) { return e.hints === 0 && e.errors === 0; } },
  { id: 'ACH_NO_NOTES', icon: '🧠', name: '心算达人', desc: '标准档及以上，一条笔记都不记通关',
    on: 'finish', test: function (e) { return e.d >= 3 && !e.notesUsed; } },
  { id: 'ACH_SPEED_D1', icon: '⏱️', name: '准时交付', desc: '菜鸟档 3 分钟内通关', on: 'finish', test: function (e) { return e.d === 1 && e.ms <= 180000; } },
  { id: 'ACH_SPEED_D3', icon: '🚀', name: '提前完成 KPI', desc: '标准档 10 分钟内通关', on: 'finish', test: function (e) { return e.d === 3 && e.ms <= 600000; } },
  { id: 'ACH_SPEED_D5', icon: '🔥', name: '超额完成', desc: '大师档 25 分钟内通关', on: 'finish', test: function (e) { return e.d === 5 && e.ms <= 1500000; } },

  /* C. 摸鱼艺术 */
  { id: 'ACH_BOSS_FIRST', icon: '🫣', name: '反应神速', desc: '第一次按下老板键', stat: 'boss_key_count', goal: 1 },
  { id: 'ACH_BOSS_100', icon: '🙈', name: '老板一回头', desc: '累计按老板键 100 次', stat: 'boss_key_count', goal: 100, hidden: true },
  { id: 'ACH_EDGE_50', icon: '🧱', name: '贴墙走', desc: '躲边 50 次', stat: 'edge_hide_count', goal: 50 },
  { id: 'ACH_OFFICE_10', icon: '📊', name: 'Excel 高手', desc: '用办公皮肤通关 10 局', stat: 'office_games', goal: 10 },
  { id: 'ACH_STEALTH_CLEAR', icon: '👻', name: '隐身术', desc: '潜行透明度 20% 下通关一局',
    on: 'finish', test: function () { return CFG.hideMode === 'stealth' && (+CFG.stealthPct || 100) <= 20; } },
  { id: 'ACH_PAID_1H', icon: '💼', name: '带薪练习生', desc: '一周之内带薪满 1 小时', on: 'paid', test: function (e) { return e.weekMin >= 60; } },
  { id: 'ACH_PAID_10H', icon: '👑', name: '首席摸鱼官', desc: '一周之内带薪满 10 小时', on: 'paid', test: function (e) { return e.weekMin >= 600; }, hidden: true },
  { id: 'ACH_MONDAY', icon: '😩', name: '周一综合症', desc: '周一 9:00–10:00 之间通关', on: 'finish', test: function (e) { return e.day === 1 && e.hour === 9; } },
  { id: 'ACH_FRIDAY', icon: '🕔', name: '等下班', desc: '周五 17:00–18:00 之间通关', on: 'finish', test: function (e) { return e.day === 5 && e.hour === 17; } },
  { id: 'ACH_LUNCH', icon: '🍱', name: '午休不午睡', desc: '12:00–13:00 之间通关', on: 'finish', test: function (e) { return e.hour === 12; } },
  { id: 'ACH_OVERTIME', icon: '🌙', name: '加班也要摸', desc: '21:00 以后通关', on: 'finish', test: function (e) { return e.hour >= 21; }, hidden: true },

  /* D. 彩蛋 */
  { id: 'ACH_PET_CAT', icon: '🐱', name: '撸猫', desc: '连续点状态栏的小猫 10 次', on: 'petCat', test: function () { return true; }, hidden: true },
  { id: 'ACH_STREAK_7', icon: '📅', name: '全勤奖', desc: '连续 7 天每天至少通关一局', stat: 'streak_days', goal: 7, hidden: true },
  { id: 'ACH_TROPHY_CAT', icon: '🏅', name: '奖杯在手', desc: '通关后把庆祝画面完整看满 5 秒', on: 'celebrate', test: function () { return true; }, hidden: true }
];

/* 统计字段：Steam 名 → 本地取值 / 回写（回写只在 Steam 上的值更大时用，见 Ach.boot） */
var ACH_STATS = {
  games_total:     { get: function (s) { var n = 0; for (var d = 1; d <= 5; d++) n += s.games[d] | 0; return n; } },
  games_d1:        { get: function (s) { return s.games[1] | 0; }, set: function (s, v) { s.games[1] = v; } },
  games_d2:        { get: function (s) { return s.games[2] | 0; }, set: function (s, v) { s.games[2] = v; } },
  games_d3:        { get: function (s) { return s.games[3] | 0; }, set: function (s, v) { s.games[3] = v; } },
  games_d4:        { get: function (s) { return s.games[4] | 0; }, set: function (s, v) { s.games[4] = v; } },
  games_d5:        { get: function (s) { return s.games[5] | 0; }, set: function (s, v) { s.games[5] = v; } },
  clean_games:     { get: function (s) { return s.clean | 0; }, set: function (s, v) { s.clean = v; } },
  best_combo:      { get: function (s) { return s.bestCombo | 0; }, set: function (s, v) { s.bestCombo = v; } },
  boss_key_count:  { get: function (s) { return s.boss | 0; }, set: function (s, v) { s.boss = v; } },
  edge_hide_count: { get: function (s) { return s.edge | 0; }, set: function (s, v) { s.edge = v; } },
  office_games:    { get: function (s) { return s.office | 0; }, set: function (s, v) { s.office = v; } },
  paid_minutes:    { get: function (s) { return Math.floor((s.paidTotal || 0) / 60000); }, set: function (s, v) { s.paidTotal = v * 60000; } },
  streak_days:     { get: function (s) { return s.streak | 0; }, set: function (s, v) { s.streak = v; } }
};

function achPuzzleCount(d) {
  var n = 0;
  for (var i = 0; i < PUZZLES.length; i++) if (!d || PUZZLES[i].d === d) n++;
  return n;
}
function achClearedCount(d) {
  var n = 0;
  for (var i = 0; i < PUZZLES.length; i++) {
    var p = PUZZLES[i];
    if ((!d || p.d === d) && PROG.cleared[p.id]) n++;
  }
  return n;
}
function achDayId(t) {
  var d = new Date(t);
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

/* 连击变化（bumpCombo 每次填对都会调）：只在刷新历史最高时才算一次事件 */
function onComboChanged(n) {
  if (n > (PROG.stats.bestCombo | 0)) Ach.event('combo', { combo: n });
}

var Ach = (function () {
  var lastPaidMin = -1;

  function steamOn() { return Bridge.isDesktop && STEAM.available; }
  function ach() { if (!PROG.ach || typeof PROG.ach !== 'object') PROG.ach = {}; return PROG.ach; }
  function statVal(name) { return ACH_STATS[name].get(PROG.stats); }
  function has(id) { return !!ach()[id]; }

  /* 按事件更新本地统计；返回这次改动过的统计字段名 */
  function bumpStats(type, e) {
    var s = PROG.stats, changed = [];
    if (type === 'finish') {
      /* games / clean 由 finish() 自己记过了；这里只补成就专用的几项 */
      changed.push('games_total', 'games_d' + e.d);
      if (e.hints === 0) changed.push('clean_games');
      if (officeSkin()) { s.office = (s.office | 0) + 1; changed.push('office_games'); }
      var today = achDayId(e.now), yest = achDayId(e.now - 86400000);
      if (s.lastDay !== today) {
        s.streak = (s.lastDay === yest) ? (s.streak | 0) + 1 : 1;
        s.lastDay = today;
        changed.push('streak_days');
      }
    } else if (type === 'combo') {
      if (e.combo > (s.bestCombo | 0)) { s.bestCombo = e.combo; changed.push('best_combo'); }
    } else if (type === 'bossKey') {
      s.boss = (s.boss | 0) + 1; changed.push('boss_key_count');
    } else if (type === 'edgeHide') {
      s.edge = (s.edge | 0) + 1; changed.push('edge_hide_count');
    } else if (type === 'paid') {
      changed.push('paid_minutes');
    }
    return changed;
  }

  /* 逐条判定：stat 型看统计是否达标；事件型只在对应事件里判。返回新解锁的定义 */
  function check(type, e) {
    var fresh = [];
    for (var i = 0; i < ACH_DEFS.length; i++) {
      var a = ACH_DEFS[i];
      if (has(a.id)) continue;
      var ok = false;
      if (a.stat) ok = statVal(a.stat) >= a.goal;
      else if (a.on === type) { try { ok = !!a.test(e || {}); } catch (err) { ok = false; } }
      if (ok) { ach()[a.id] = Date.now(); fresh.push(a); }
    }
    return fresh;
  }

  function announce(list) {
    list.forEach(function (a) {
      showToast({ icon: a.icon, title: trf('成就解锁 · {name}', { name: tr(a.name) }), text: tr(a.desc) });
    });
    if (list.length) {
      setCatMood('happy');
      setTimeout(function () { setCatMood('idle'); }, 1600);
    }
  }

  /* 把新解锁的成就 + 变化的统计报给 Steam，最后提交一次（提交那一刻 Steam 才记账） */
  function pushSteam(ids, stats) {
    if (!steamOn() || (!ids.length && !stats.length)) return Promise.resolve();
    var jobs = [];
    ids.forEach(function (id) { jobs.push(Bridge.call('steam_unlock', { name: id })); });
    stats.forEach(function (n) { jobs.push(Bridge.call('steam_set_stat', { name: n, value: statVal(n) })); });
    return Promise.all(jobs.map(function (p) { return p.catch(function (err) { logUi('warn', 'steam: ' + err); }); }))
      .then(function () { return Bridge.call('steam_store').catch(function (err) { logUi('warn', 'steam_store: ' + err); }); });
  }

  function event(type, e) {
    e = e || {};
    if (type === 'finish') {
      var t = Date.now(), dt = new Date(t);
      e.now = t; e.day = dt.getDay(); e.hour = dt.getHours();
    }
    if (type === 'paid') {
      /* statTick 每 15 秒都会调：分钟数没变就什么都不做（避免频繁写盘 / 打 Steam） */
      if (e.weekMin === lastPaidMin) return;
      lastPaidMin = e.weekMin;
    }
    var stats = bumpStats(type, e);
    var fresh = check(type, e);
    if (stats.length || fresh.length) saveProg();
    announce(fresh);
    /* paid_minutes 变化频繁：只在整 10 分钟 / 有新成就时才报给 Steam */
    if (type === 'paid' && !fresh.length && e.weekMin % 10 !== 0) stats = [];
    pushSteam(fresh.map(function (a) { return a.id; }), stats);
  }

  /* ---- 启动对账：本地 ⇄ Steam ----
     成就：两边取并集（Steam 有本地没有 → 补进本地，不弹提示；本地有 Steam 没有 → 补报）。
     统计：两边取较大值（只增不减），Steam 更大就写回本地，本地更大就报给 Steam。
     最后按统计再判一遍 stat 型成就（换电脑后统计从 Steam 回来，可能刚好够了），静默补记。 */
  function reconcile() {
    if (!steamOn()) return Promise.resolve();
    var names = Object.keys(ACH_STATS);
    var statJobs = names.map(function (n) {
      return Bridge.call('steam_get_stat', { name: n }).then(function (v) { return { n: n, v: v }; }, function () { return { n: n, v: null }; });
    });
    var achJobs = ACH_DEFS.map(function (a) {
      return Bridge.call('steam_is_unlocked', { name: a.id }).then(function (v) { return { id: a.id, v: !!v }; }, function () { return { id: a.id, v: null }; });
    });
    return Promise.all([Promise.all(statJobs), Promise.all(achJobs)]).then(function (r) {
      var pushStats = [], pushIds = [], pulled = 0;
      r[0].forEach(function (x) {
        if (x.v === null || x.v === undefined) return;
        var local = statVal(x.n), sv = x.v | 0;
        /* 连续天数会断签变小：以本地为准，不拿 Steam 的旧大值盖回来 */
        if (x.n === 'streak_days') { if (sv !== local) pushStats.push(x.n); return; }
        if (sv > local && ACH_STATS[x.n].set) { ACH_STATS[x.n].set(PROG.stats, sv); pulled++; }
        else if (local > sv) pushStats.push(x.n);
      });
      r[1].forEach(function (x) {
        if (x.v === null) return;                      // Steam 后台没有这个成就（例如测试 AppID 480）
        if (x.v && !has(x.id)) { ach()[x.id] = Date.now(); pulled++; }
        else if (!x.v && has(x.id)) pushIds.push(x.id);
      });
      var silent = check('', {});                      // stat 型补判，不弹提示
      silent.forEach(function (a) { pushIds.push(a.id); });
      if (pulled || silent.length) saveProg();
      return pushSteam(pushIds, pushStats);
    });
  }

  /* 撸猫彩蛋：状态栏 / 顶栏的小猫连续点 10 下（两次间隔不超过 1.5 秒） */
  function bindPetCat() {
    var n = 0, last = 0;
    [el.statusCat, el.brandCat].forEach(function (c) {
      if (!c) return;
      c.style.cursor = 'pointer';
      c.addEventListener('click', function () {
        var t = Date.now();
        n = (t - last <= 1500) ? n + 1 : 1;
        last = t;
        setCatMood('happy');
        clearTimeout(S.catT);
        S.catT = setTimeout(function () { setCatMood('idle'); }, 700);
        if (n >= 10) { n = 0; event('petCat', {}); }
      });
    });
  }

  function boot() {
    bindPetCat();
    reconcile().catch(function (err) { logUi('warn', 'achievements reconcile: ' + err); });
  }

  /* ---- 「最佳成绩和成就」页里的成就区 ---- */
  function progressOf(a) {
    if (!a.stat || has(a.id)) return '';
    return Math.min(statVal(a.stat), a.goal) + '/' + a.goal;
  }
  function renderSection() {
    var got = 0, items = '';
    ACH_DEFS.forEach(function (a) {
      var ok = has(a.id);
      if (ok) got++;
      var secret = a.hidden && !ok;
      var title = secret ? tr('隐藏成就：解锁后可见') : (progressOf(a) ? trf('{desc}（{p}）', { desc: tr(a.desc), p: progressOf(a) }) : tr(a.desc));
      items += '<div class="ach' + (ok ? '' : ' locked') + '" title="' + title.replace(/"/g, '&quot;') + '">' +
        '<span class="ai">' + (secret ? '❔' : a.icon) + '</span>' +
        '<span class="an">' + (secret ? '???' : tr(a.name)) + '</span>' +
        (progressOf(a) && !secret ? '<span class="ap">' + progressOf(a) + '</span>' : '') +
        '</div>';
    });
    return '<div class="stat-sec">' + trf('成就 {n} / {total}', { n: got, total: ACH_DEFS.length }) + '</div>' +
      '<div class="achgrid">' + items + '</div>';
  }

  return {
    event: event,
    boot: boot,
    reconcile: reconcile,
    renderSection: renderSection,
    count: function () { var n = 0; ACH_DEFS.forEach(function (a) { if (has(a.id)) n++; }); return n; }
  };
})();
