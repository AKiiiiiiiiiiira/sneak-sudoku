/* ======================================================================
 * 排行榜（设计见 docs/steam/leaderboard.md）
 *
 *  · 上传：通关时 零提示 + 用时不低于门槛 + 非开发版 →
 *      每题榜 p_<题号>（升序 / 毫秒）+ 难度榜 best_d<档>（升序 / 毫秒），只保留最好成绩
 *  · 每周带薪榜 paid_<本周一日期>（降序 / 分钟数）：带薪分钟数涨了就覆盖上传，5 分钟节流
 *  · 离线补传：Steam 不可用 / 上传失败 → PROG.lbQueue（最多 50 条），启动时与每次通关后补传
 *  · 计时器悬停浮窗：本题全球前 10 + 我的名次（60 秒缓存，免得每次悬停都打 Steam）
 *  · 摸鱼统计页：本周好友带薪排行
 *
 * Rust 命令 lb_upload / lb_fetch 立即返回，结果走事件 lb-uploaded / lb-entries，
 * 用请求号 req 对上是哪一次调用；10 秒没回来按失败处理。
 * 每条成绩附带 details = [提示次数, 填错次数, 难度, 是否记过笔记]。
 * ====================================================================== */
var LB_MIN_MS = { 1: 20000, 2: 40000, 3: 60000, 4: 90000, 5: 120000 };   // 低于这个用时不上传
var LB_QUEUE_MAX = 50;
var LB_PAID_THROTTLE_MS = 5 * 60000;

var LB = (function () {
  var seq = 0, waiters = {}, listening = false;
  var cache = {};                     // board → { at, top, me }
  var paidSent = { week: '', min: -1, at: 0 };

  function steamOn() { return Bridge.isDesktop && STEAM.available; }

  function onResult(p) {
    if (!p || !p.req) return;
    var w = waiters[p.req];
    if (w) { delete waiters[p.req]; w(p); }
  }
  function listen() {
    if (listening) return;
    listening = true;
    Bridge.on('lb-uploaded', onResult);
    Bridge.on('lb-entries', onResult);
  }
  /* 调一个排行榜命令，等它的事件回来。永远 resolve：失败时 { ok:false, error } */
  function call(cmd, args) {
    return new Promise(function (resolve) {
      if (!steamOn()) { resolve({ ok: false, error: 'offline' }); return; }
      listen();
      var r = cmd + ':' + (++seq) + ':' + Date.now();
      args.req = r;
      var t = setTimeout(function () {
        if (waiters[r]) { delete waiters[r]; resolve({ ok: false, error: 'timeout' }); }
      }, 10000);
      waiters[r] = function (p) { clearTimeout(t); resolve(p); };
      Bridge.call(cmd, args).catch(function (e) {
        if (waiters[r]) { delete waiters[r]; clearTimeout(t); resolve({ ok: false, error: String(e) }); }
      });
    });
  }

  function timeSpec(board) { return { board: board, ascending: true, timeDisplay: true }; }
  function paidSpec(week) { return { board: 'paid_' + week, ascending: false, timeDisplay: false }; }

  /* ---- 补传队列 ---- */
  function queue() {
    if (!Array.isArray(PROG.lbQueue)) PROG.lbQueue = [];
    return PROG.lbQueue;
  }
  function enqueue(item) {
    var q = queue();
    /* 覆盖型（每周带薪）只留最新一条：旧的分钟数补传上去也会被新的覆盖 */
    if (item.keepBest === false) {
      for (var i = q.length - 1; i >= 0; i--) if (q[i].spec.board === item.spec.board) q.splice(i, 1);
    }
    q.push(item);
    while (q.length > LB_QUEUE_MAX) q.shift();
    saveProg();
  }
  function uploadOnce(item) {
    return call('lb_upload', {
      spec: item.spec, score: item.score, details: item.details || [], keepBest: item.keepBest !== false
    });
  }
  function send(item) {
    return uploadOnce(item).then(function (p) {
      if (!p.ok) { enqueue(item); return p; }
      delete cache[item.spec.board];               // 下次悬停重新拉，看到自己的新名次
      if (item.spec.board.indexOf('p_') === 0 && p.changed && p.rankNew > 0) {
        setStatus(trf('🏆 本题全球第 {n} 名', { n: p.rankNew }));
      }
      return p;
    });
  }
  var flushing = false;
  function flush() {
    if (flushing || !steamOn()) return;
    var q = queue();
    if (!q.length) return;
    flushing = true;
    var items = q.splice(0, q.length);
    saveProg();
    var i = 0;
    (function next() {
      if (i >= items.length) { flushing = false; return; }
      var it = items[i++];
      uploadOnce(it).then(function (p) {
        if (!p.ok) {
          /* 还是失败：剩下的原样放回队列，下次再试（不在这里死循环） */
          var rest = items.slice(i - 1);
          for (var k = 0; k < rest.length; k++) queue().push(rest[k]);
          while (queue().length > LB_QUEUE_MAX) queue().shift();
          saveProg();
          flushing = false;
          return;
        }
        next();
      });
    })();
  }

  /* ---- 通关上传 ---- */
  function eligible(e) {
    return !BUILD.dev && e.hints === 0 && e.ms >= (LB_MIN_MS[e.d] || 20000);
  }
  function onFinish(e) {
    if (!eligible(e)) return;
    var details = [e.hints | 0, e.errors | 0, e.d | 0, e.notesUsed ? 1 : 0];
    send({ spec: timeSpec('p_' + e.id), score: Math.round(e.ms), details: details, keepBest: true });
    send({ spec: timeSpec('best_d' + e.d), score: Math.round(e.ms), details: details, keepBest: true });
    flush();
  }

  /* ---- 每周带薪榜：statTick 每次采样都会调，这里自己节流 ---- */
  function onPaidTick(week, paidMin) {
    if (BUILD.dev || !week || paidMin <= 0) return;
    var now = Date.now();
    if (paidSent.week === week && (paidMin <= paidSent.min || now - paidSent.at < LB_PAID_THROTTLE_MS)) return;
    paidSent = { week: week, min: paidMin, at: now };
    send({ spec: paidSpec(week), score: paidMin, details: [], keepBest: false });
  }

  /* ---- 计时器悬停浮窗：本题全球前 10 + 我的名次 ---- */
  function rowsHtml(top, me) {
    var h = '', i;
    if (!top.length) {
      h += '<div class="lbrow lbempty"><span class="lbname">' + tr('还没有人上榜，来当第一个') + '</span></div>';
    }
    for (i = 0; i < top.length && i < 10; i++) {
      var e = top[i];
      h += '<div class="lbrow' + (e.me ? ' lbme' : '') + '">' +
        '<span class="lbrank">' + e.rank + '</span>' +
        '<span class="lbtime">' + fmt(e.score) + '</span>' +
        '<span class="lbname">' + escHtml(e.name || '—') + '</span></div>';
    }
    h += '<div class="lbsep"></div>';
    h += '<div class="lbrow lbme">' +
      '<span class="lbrank">' + (me ? me.rank : '—') + '</span>' +
      '<span class="lbtime">' + (me ? fmt(me.score) : '—') + '</span>' +
      '<span class="lbname">' + tr('（你）') + '</span></div>';
    return h;
  }
  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /* fillLeaderboard() 先画占位，再调这里：拿到数据后只替换 .lbrows 那一块 */
  function fillPopup(id) {
    if (!steamOn() || !id || id === '—' || !el.lbPop) return;
    var board = 'p_' + id;
    var paint = function (c) {
      var box = el.lbPop.querySelector('.lbrows');
      if (!box || el.lbPop.dataset.board !== board) return;   // 浮窗已经换题 / 关掉
      box.innerHTML = rowsHtml(c.top, c.me);
      positionLbPop();
    };
    var c = cache[board];
    if (c && Date.now() - c.at < 60000) { paint(c); return; }
    var spec = timeSpec(board);
    Promise.all([
      call('lb_fetch', { spec: spec, range: 'global', start: 1, end: 10 }),
      call('lb_fetch', { spec: spec, range: 'around', start: 0, end: 0 })
    ]).then(function (r) {
      if (!r[0].ok) return;                        // 失败就保留占位（本机最好成绩）
      var mine = r[1].ok ? (r[1].entries || []).filter(function (e) { return e.me; })[0] : null;
      var nc = { at: Date.now(), top: r[0].entries || [], me: mine || null };
      cache[board] = nc;
      paint(nc);
    });
  }

  /* ---- 摸鱼统计页：本周好友带薪排行 ---- */
  function fillFriendsPaid(box) {
    if (!box) return;
    if (!steamOn()) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="note">' + tr('正在读取好友排行…') + '</div>';
    call('lb_fetch', { spec: paidSpec(weekId(new Date())), range: 'friends', start: 0, end: 0 }).then(function (p) {
      if (!box.isConnected) return;
      var list = (p.ok && p.entries) || [];
      if (!list.length) { box.innerHTML = '<div class="note">' + tr('好友本周还没有带薪记录') + '</div>'; return; }
      box.innerHTML = list.slice(0, 10).map(function (e, i) {
        return '<div class="row' + (e.me ? ' lbme' : '') + '"><span>' + (i + 1) + '. ' + escHtml(e.name || '—') +
          '</span><span>' + fmtDur(e.score * 60000) + '</span></div>';
      }).join('');
    });
  }

  return {
    onFinish: onFinish,
    onPaidTick: onPaidTick,
    fillPopup: fillPopup,
    fillFriendsPaid: fillFriendsPaid,
    flush: flush,
    queueSize: function () { return queue().length; }
  };
})();
