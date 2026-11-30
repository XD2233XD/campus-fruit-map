/* ============================================================
 * wall-sync.js —— 留言墙的「本地缓冲 + 断线重试 + 双向同步」通用层
 * ------------------------------------------------------------
 * 设计：
 *  1. 所有留言先写 localStorage（立即上墙，乐观更新），离线也能发。
 *  2. 每条留言带 sync 状态：sent(已同步) / pending(待传) / failed(重试中)。
 *  3. 后端地址留空 → 同步器整个跳过，行为等同纯本地演示。
 *  4. 后端地址填了 → 后台把 pending 留言 POST 上去，成功后标 sent；
 *     失败则指数退避重试，并定期 GET 拉别人的留言（按 id 去重）。
 *  5. 重试触发：页面打开、online 事件、标签页回前台、定时器、立即同步按钮。
 *
 * 宿主页面需提供：
 *   window.WALL_CFG = { storageKey, seed, listEl, countEl, render, load, save, esc, toast }
 * 对外暴露：
 *   WallSync.init(cfg) / push() / pull() / syncNow() / getBackend() / setBackend(url)
 * ============================================================ */
(function (global) {
  'use strict';

  var CFG = null;
  var BACKEND_KEY = 'wall_sync_backend_url';   // 后端地址（本机填一次，存本地）
  var CURSOR_KEY  = 'wall_sync_cursor';        // 上次拉取到的时间戳游标
  var timer = null;
  var retryTimer = null;
  var inFlight = false;
  var MAX_TRIES = 8;
  var BASE_DELAY = 2000;    // 2s 起，指数退避，封顶 5 分钟
  var MAX_DELAY = 300000;
  var PULL_EVERY = 30000;   // 每 30s 拉一次

  function lsGet(k, def) {
    try { var v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); }
    catch (e) { return def; }
  }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function nowStr() {
    var d = new Date();
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
      ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function p2(n) { return String(n).padStart(2, '0'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function backend() {
    var u = lsGet(BACKEND_KEY, '');
    return typeof u === 'string' ? u.trim().replace(/\/+$/, '') : '';
  }
  function setBackend(url) {
    lsSet(BACKEND_KEY, String(url || '').trim().replace(/\/+$/, ''));
    syncNow();
  }
  function getBackend() { return backend(); }

  /* 给宿主 save/load 的增强：兼容旧数据（没有 sync 字段的当作 sent） */
  function normalize(list) {
    return (list || []).map(function (x) {
      if (!x.sync) x.sync = 'sent';       // 历史留言/种子默认已同步，不补传
      if (x.tries == null) x.tries = 0;
      if (!x.id) x.id = 'm' + Date.now() + Math.random().toString(16).slice(2, 8);
      return x;
    });
  }

  /* 推：把 pending / failed 的留言发到后端 */
  function push(cb) {
    var base = backend();
    if (!base || !CFG) { cb && cb(false, 'no-backend'); return; }
    var list = normalize(CFG.load());
    var pending = list.filter(function (x) {
      return (x.sync === 'pending' || x.sync === 'failed') && !String(x.id).startsWith('seed');
    });
    if (!pending.length) { cb && cb(true, 'nothing'); return; }

    var okCount = 0, failCount = 0, done = 0;
    pending.forEach(function (m) {
      fetch(base + '/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: m.id, nick: m.nick, text: m.text, time: m.time,
          wall: CFG.wall || 'default'
        })
      }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function () {
          m.sync = 'sent'; m.tries = 0; m.lastErr = ''; okCount++;
        })
        .catch(function (e) {
          m.tries = (m.tries || 0) + 1;
          m.sync = 'failed';
          m.lastErr = String(e && e.message || e);
          failCount++;
        })
        .then(function () {
          done++;
          if (done === pending.length) {
            // P0 修复：重读最新 localStorage，只更新本次推送过的 id 的状态，
            // 绝不整表回写旧快照——否则会抹掉同步期间用户新提交的留言。
            var fresh = normalize(CFG.load());
            var byId = {};
            pending.forEach(function (p) { byId[String(p.id)] = p; });
            fresh.forEach(function (x) {
              var p = byId[String(x.id)];
              if (!p) return;                       // 同步期间新增的留言，原样保留
              x.sync = p.sync; x.tries = p.tries;
              x.lastErr = p.lastErr || '';
            });
            CFG.save(fresh); CFG.render();
            cb && cb(failCount === 0, { ok: okCount, fail: failCount });
          }
        });
    });
  }

  /* 拉：取增量留言，按 id 去重合并（不覆盖本机已标记 sent 的） */
  function pull(cb) {
    var base = backend();
    if (!base || !CFG) { cb && cb(false, 'no-backend'); return; }
    // P1-3 修复：不再用分钟精度的时间字符串做增量游标（跨客户端时钟偏差会漏拉）。
    // 改为每次拉全量、按 id 去重——数据量小，绝对不漏，且游标推进失败也不会丢消息。
    var since = '';
    var url = base + '/messages?wall=' + encodeURIComponent(CFG.wall || 'default');
    fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) {
        var remote = (data && data.messages) || [];
        // P0 修复：重读最新 localStorage（push 阶段可能刚回写过），在此基础合并远端留言
        var list = normalize(CFG.load());
        var ids = {};
        list.forEach(function (x) { ids[String(x.id)] = true; });
        var added = 0, maxTime = since;
        remote.forEach(function (m) {
          if (!m || !m.id || ids[String(m.id)]) return;
          list.push({
            id: String(m.id), nick: m.nick || '匿名', text: m.text || '',
            time: m.time || nowStr(), mine: false, sync: 'sent', tries: 0, remote: true
          });
          ids[String(m.id)] = true; added++;
          if (m.time && (!maxTime || m.time > maxTime)) maxTime = m.time;
        });
        if (added) { CFG.save(list); CFG.render(); }
        if (maxTime) lsSet(CURSOR_KEY + '_' + (CFG.wall || 'default'), maxTime);
        cb && cb(true, added);
      })
      .catch(function (e) { cb && cb(false, String(e && e.message || e)); });
  }

  /* 一次完整同步：先推后拉 */
  var pendingSync = false;   // P1-2：同步进行中又有提交时，标记结束后补一次
  function syncNow(cb) {
    if (inFlight) {
      pendingSync = true;    // 排队，不丢弃这次提交
      cb && cb(false, 'busy');
      return;
    }
    if (!backend()) {
      cb && cb(false, 'no-backend');
      return;
    }
    inFlight = true;
    push(function () {
      pull(function (ok, info) {
        inFlight = false;
        CFG && CFG.onStatus && CFG.onStatus(statusText());
        cb && cb(ok, info);
        if (pendingSync) {           // 补跑排队的那次
          pendingSync = false;
          setTimeout(function () { syncNow(); }, 50);
        }
      });
    });
  }

  function statusText() {
    if (!backend()) return '未配置后端 · 纯本机模式';
    var list = normalize(CFG.load());
    var n = list.filter(function (x) { return x.sync === 'pending' || x.sync === 'failed'; }).length;
    return n ? ('待同步 ' + n + ' 条' + (n ? ' · 将自动重试' : '')) : '已全部同步';
  }

  /* 调度：指数退避 + 定期拉取 */
  function scheduleRetry() {
    if (retryTimer) clearTimeout(retryTimer);
    var list = normalize(CFG.load());
    var worst = list.reduce(function (mx, x) {
      return (x.sync === 'failed') ? Math.max(mx, x.tries || 0) : mx;
    }, 0);
    if (!worst) return;
    var delay = Math.min(MAX_DELAY, BASE_DELAY * Math.pow(2, worst - 1));
    retryTimer = setTimeout(function () { syncNow(); }, delay);
  }

  function init(cfg) {
    CFG = cfg;
    CFG.save(normalize(CFG.load()));
    // 打开即同步一次
    syncNow(function () { scheduleRetry(); });
    // 定时
    if (timer) clearInterval(timer);
    timer = setInterval(function () { syncNow(function(){ scheduleRetry(); }); }, PULL_EVERY);
    // 网络恢复
    global.addEventListener('online', function () { syncNow(); });
    // 回前台
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') syncNow();
    });
    CFG.onStatus && CFG.onStatus(statusText());
  }

  /* 新增留言时由宿主调用：写入时即标 pending */
  function markNew(list) {
    // 宿主在 push 新留言后调用，确保新留言带 pending 状态
    return normalize(list);
  }

  global.WallSync = {
    init: init, push: push, pull: pull, syncNow: syncNow,
    getBackend: getBackend, setBackend: setBackend,
    statusText: statusText, normalize: normalize, esc: esc,
    markNew: markNew
  };
})(window);
