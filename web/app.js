/* 校园果实地图 前端逻辑：原生 JS，零依赖（动态版，走后端 API） */
const $ = (s) => document.querySelector(s);
const api = (url, opts) => fetch(url, opts).then(r => r.json());

let allLocations = [];
let campusFilter = '全部';
let role = 'student'; // student | volunteer | admin（演示身份切换）

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

// ---- 身份切换（演示态） ----
const ROLE_NOTES = {
  student: '同学视角：可评价、可申请成为检测员；审核台不开放。',
  volunteer: '志愿检测员视角：你的评价带「已核验」徽章并直接公开；审核台不开放。',
  admin: '管理员视角：可进入审核台审批评价与检测员申请。',
};
function setRole(r) {
  role = r;
  document.querySelectorAll('.id-btn').forEach(b => b.classList.toggle('active', b.dataset.role === r));
  $('#identity-note').textContent = ROLE_NOTES[r];
  const auditTab = document.querySelector('.tab[data-tab="audit"]');
  auditTab.classList.toggle('locked', r !== 'admin');
  $('#audit-gate').style.display = r === 'admin' ? 'none' : 'block';
  $('#audit-body').style.display = r === 'admin' ? 'block' : 'none';
  if (r === 'admin') { loadPending(); loadApplications(); }
}
document.querySelectorAll('.id-btn').forEach(b => {
  b.addEventListener('click', () => setRole(b.dataset.role));
});

// ---- tab 切换（通用激活函数，供 nav tab 与页面内按钮共用） ----
function activateTab(name, btn) {
  document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  if (btn) btn.classList.add('active');
  const panel = $('#tab-' + name);
  if (panel) panel.classList.add('active');
  if (name === 'audit') {
    if (role !== 'admin') { toast('审核台仅管理员可见，请在顶部切换身份'); return; }
    loadPending(); loadApplications();
  }
  if (name === 'apply') fillApplyLocation();
  if (name === 'chat') loadChat();
}
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => activateTab(btn.dataset.tab, btn));
});

// ---- 审核台子 tab ----
document.querySelectorAll('.subtab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.subtab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    $('#sub-reviews').style.display = btn.dataset.sub === 'reviews' ? 'block' : 'none';
    $('#sub-apply').style.display = btn.dataset.sub === 'apply' ? 'block' : 'none';
  });
});

// ---- 统计 ----
async function loadStats() {
  const d = await api('/api/stats');
  $('#stats').innerHTML = `
    <div class="stat"><div class="n">${d.published}</div><div class="l">条公开评价</div></div>
    <div class="stat"><div class="n">${d.volunteer}</div><div class="l">位志愿检测员</div></div>
    <div class="stat"><div class="n">${d.helped}</div><div class="l">次帮到同学</div></div>`;
}

// ---- 导航/联系 URI（不做地图 SDK，按店名唤起地图 App 或网页） ----
function navUrl(loc) {
  const q = encodeURIComponent(loc.name + ' ' + loc.campus);
  // 高德网页 URI：手机端会尝试唤起高德 App，否则打开网页版
  return 'https://uri.amap.com/search?keyword=' + q + '&city=济南';
}

// ---- 点位 ----
async function loadLocations() {
  const d = await api('/api/locations');
  allLocations = d.locations;
  const campuses = ['全部', ...new Set(allLocations.map(l => l.campus))];
  $('#campus-filter').innerHTML = campuses.map(c =>
    `<button class="chip ${c === campusFilter ? 'on' : ''}" data-campus="${c}">${c}</button>`).join('');
  document.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => { campusFilter = chip.dataset.campus; loadLocations(); });
  });
  const list = allLocations.filter(l => campusFilter === '全部' || l.campus === campusFilter);
  $('#locations').innerHTML = list.map(l => `
    <div class="card loc" data-id="${l.id}">
      <h3>${l.name}</h3>
      <div class="meta">${l.campus} · ${l.spot} · ${l.kind === 'cut' ? '果切' : '整果'}</div>
      <div class="meta">${l.note}</div>
      <div class="meta">${l.review_count} 条评价 ${l.avg_score ? `<span class="rate">评分 ${l.avg_score.toFixed(1)}</span>` : ''}<span class="more">查看评价 ›</span></div>
      <div class="actions">
        <a class="act" href="${navUrl(l)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">📍 导航</a>
        <a class="act" href="tel:${(l.contact || '').replace(/[^0-9-]/g, '')}" onclick="event.stopPropagation()">📞 联系</a>
      </div>
    </div>`).join('');
  document.querySelectorAll('.loc').forEach(el => {
    el.addEventListener('click', () => loadReviews(el.dataset.id));
  });
  $('#f-location').innerHTML = allLocations.map(l =>
    `<option value="${l.id}">${l.name}</option>`).join('');
}

// ---- 评价列表 ----
async function loadReviews(lid) {
  const d = await api('/api/reviews?location_id=' + encodeURIComponent(lid));
  const loc = allLocations.find(l => l.id === lid);
  $('#reviews-title').textContent = (loc ? loc.name : '') + ' · 公开评价';
  $('#reviews-list').innerHTML = d.reviews.length ? d.reviews.map(r => `
    <div class="review">
      <div class="rh">
        <span class="badge ${r.role === 'volunteer' ? 'vol' : 'com'}">${r.role === 'volunteer' ? '✅ 志愿检测员·已核验' : '社区反馈·已公开'}</span>
        ${r.author} · ${r.created_at}
      </div>
      <div class="stars">${'★'.repeat(r.score)}${'☆'.repeat(5 - r.score)}</div>
      <div class="fields"><b>品种</b> ${r.variety} ｜ <b>价格</b> ${r.price || '未提供'} ｜ <b>质量</b> ${r.quality}</div>
      <span class="hint">价格为用户上报，以实际为准 · 上报于 ${r.created_at || ''}</span>
      <div class="comment">${r.comment}</div>
    </div>`).join('') : '<p class="muted">还没有公开评价，来标第一条吧。</p>';
  $('#reviews-box').style.display = 'block';
  $('#reviews-box').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---- 拍一拍（占位） ----
let photoName = '';
$('#photo').addEventListener('change', e => {
  const f = e.target.files[0];
  photoName = f?.name || '';
  $('#photo-name').textContent = photoName || '未选择照片';
  const img = $('#photo-preview');
  if (f) { img.src = URL.createObjectURL(f); img.hidden = false; }
  else { img.hidden = true; }
});
$('#judge-btn').addEventListener('click', async () => {
  if (!photoName) return toast('请先选一张照片');
  const d = await api('/api/judge', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filename: photoName })
  });
  $('#judge-result').style.display = 'block';
  $('#judge-result').innerHTML = `<div class="label">${d.label}</div><div class="note">${d.note}</div>`;
});

// ---- 提交评价 ----
$('#review-form').addEventListener('submit', async e => {
  e.preventDefault();
  const required = ['f-location','f-author','f-variety','f-price','f-quality','f-score','f-comment'];
  const missing = required.filter(id => !$('#' + id).value.trim());
  if (missing.length) return toast('请填完所有字段（含评分）');
  const score = parseInt($('#f-score').value, 10);
  if (!(score >= 1 && score <= 5)) return toast('评分必须是 1-5');
  const payload = {
    location_id: $('#f-location').value,
    kind: $('#f-kind').value,
    variety: $('#f-variety').value.trim(),
    price: $('#f-price').value.trim(),
    quality: $('#f-quality').value,
    score: score,
    author: $('#f-author').value.trim(),
    comment: $('#f-comment').value.trim(),
    as_volunteer: role === 'volunteer', // 演示：检测员身份提交直接核验
  };
  const d = await api('/api/reviews', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  if (d.ok) {
    $('#review-form').querySelectorAll('.submit-ok').forEach(x => x.remove());
    const box = document.createElement('div');
    box.className = 'submit-ok';
    if (d.unlocked) {
      box.innerHTML = '<b>🎉 恭喜！已自动解锁志愿检测员身份</b><p>你已贡献 ' + d.contribution + ' 条评价。从现在起你的评价直接核验公开、带「已核验」徽章——谢谢你在帮后面的人 🙌</p>';
    } else if (role === 'volunteer' || d.status === 'published') {
      box.innerHTML = '<b>✅ 已核验并公开</b><p>你的检测员评价已直接公开并带「已核验」徽章，帮后面同学少踩一个坑 🙌</p>';
    } else {
      const left = Math.max(0, (d.threshold || 3) - (d.contribution || 0));
      box.innerHTML = '<b>✅ 已收到，审核通过后会公开</b><p>谢谢你！这条评价会留在地图上，帮后面同学少踩一个坑。再发 <b>' + left + ' 条</b>即可自动解锁志愿检测员身份 ✨</p>';
    }
    $('#review-form').prepend(box);
    // 保留称呼，方便连续贡献与查看解锁进度；清空其它字段
    $('#f-location').selectedIndex = 0;
    $('#f-variety').value = ''; $('#f-price').value = ''; $('#f-comment').value = '';
    $('#f-quality').selectedIndex = 0;
    $('#photo-name').textContent = '未选择照片';
    $('#f-score').value = '';
    $('#score-hint').textContent = '点星星打分，5 分最好';
    document.querySelectorAll('#f-score-stars button').forEach(b => b.classList.remove('on'));
    loadStats();
    updateProgress();
  } else toast('提交失败：' + (d.error || '未知错误'));
});

// 贡献进度可视化（按称呼查后端）
async function updateProgress() {
  const name = $('#f-author').value.trim();
  const txt = $('#progress-text');
  const fill = $('#progress-fill');
  if (!name) { txt.textContent = '填上称呼，看看你离解锁还差几步'; fill.style.width = '0%'; return; }
  const d = await api('/api/contribution?author=' + encodeURIComponent(name));
  const n = Math.min(d.contribution, d.threshold);
  fill.style.width = (n / d.threshold * 100) + '%';
  txt.textContent = d.promoted
    ? '🎉 已解锁志愿检测员！你的评价将直接核验公开'
    : '已贡献 ' + n + ' / ' + d.threshold + ' 条 · 再发 ' + (d.threshold - n) + ' 条自动解锁';
}
$('#f-author').addEventListener('input', () => { clearTimeout(window._progTimer); window._progTimer = setTimeout(updateProgress, 200); });

// 星条打分（44px 触控区）
const SCORE_WORDS = { 1: '差', 2: '较差', 3: '一般', 4: '不错', 5: '很好' };
$('#f-score-stars').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  const v = +b.dataset.v;
  $('#f-score').value = v;
  e.currentTarget.querySelectorAll('button').forEach(c => c.classList.toggle('on', +c.dataset.v <= v));
  $('#score-hint').textContent = v + ' 分 · ' + SCORE_WORDS[v];
});

// ---- 申请检测员 ----
function fillApplyLocation() {
  $('#ap-location').innerHTML = allLocations.map(l =>
    `<option value="${l.id}">${l.name}</option>`).join('');
}
$('#apply-open').addEventListener('click', () => activateTab('apply', null));
$('#apply-form').addEventListener('submit', async e => {
  e.preventDefault();
  const payload = {
    name: $('#ap-name').value.trim(),
    location_id: $('#ap-location').value,
    reason: $('#ap-reason').value.trim(),
  };
  const d = await api('/api/apply', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  if (d.ok) {
    const box = $('#apply-status');
    box.style.display = 'block';
    box.innerHTML = '<b>✅ 申请已提交</b><p>已进入管理员审批队列。可切换为「管理员」身份，在审核台 →「检测员申请」查看并审批。</p>';
    e.target.reset();
  } else toast('提交失败：' + (d.error || '未知错误'));
});

// ---- 审核台：评价 ----
async function loadPending() {
  const d = await api('/api/pending');
  $('#pending-list').innerHTML = d.reviews.length ? d.reviews.map(r => `
    <div class="review">
      <div class="rh"><span class="badge pending">待审核</span> ${r.author} · ${r.created_at}</div>
      <div class="fields"><b>点位</b> ${(allLocations.find(l => l.id === r.location_id) || {}).name || r.location_id} ｜ <b>品种</b> ${r.variety} ｜ <b>价格</b> ${r.price || '未提供'} ｜ <b>质量</b> ${r.quality}</div>
      <div class="comment">${r.comment}</div>
      <button class="small" data-publish="${r.id}">通过并公开</button>
    </div>`).join('') : '<p class="muted">没有待审核内容 👍</p>';
  document.querySelectorAll('[data-publish]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const d = await api('/api/reviews/publish', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: btn.dataset.publish })
      });
      if (d.ok) { toast('已公开'); loadPending(); loadStats(); loadLocations(); }
      else toast('操作失败');
    });
  });
}

// ---- 审核台：检测员申请 ----
async function loadApplications() {
  const d = await api('/api/applications');
  $('#apply-list').innerHTML = d.applications.length ? d.applications.map(a => `
    <div class="apply-item">
      <div class="who">${a.name} · ${a.status === 'pending' ? '⏳ 待审批' : a.status === 'approved' ? '✅ 已通过' : '❌ 已驳回'}</div>
      <div class="why">常去：${(allLocations.find(l => l.id === a.location_id) || {}).name || a.location_id}<br>理由：${a.reason}</div>
      ${a.status === 'pending' ? `<div class="btns">
        <button class="small" data-apply-approve="${a.id}">通过晋升</button>
        <button class="small warn" data-apply-reject="${a.id}">驳回</button>
      </div>` : ''}
    </div>`).join('') : '<p class="muted">暂无申请 👍</p>';
  document.querySelectorAll('[data-apply-approve]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await api('/api/applications/review', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: btn.dataset.applyApprove, decision: 'approved' }) });
      toast('已通过，晋升为志愿检测员'); loadApplications(); loadStats();
    });
  });
  document.querySelectorAll('[data-apply-reject]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await api('/api/applications/review', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: btn.dataset.applyReject, decision: 'rejected' }) });
      toast('已驳回'); loadApplications();
    });
  });
}

$('#audit-become').addEventListener('click', () => setRole('admin'));

loadStats();
loadLocations();
setRole('student');

/* ---------- 留言墙（纯本地演示，localStorage，不上传、不接后端） ---------- */
const CHAT_KEY = 'fruitmap_chat_v1';
/* 初始示例：取自齐鲁工大在校生论坛真实水果帖（昵称与时间保留原样） */
const CHAT_SEED = [
  {nick:'壮观的发带', text:'给大家避雷一下汇果，他家的东西基本都不够称的，同学们买了之后尽量称一下', time:'2026-11-17 17:35'},
  {nick:'神秘同学2099322638', text:'二教楼下水果摊糖葫芦好吃吗是刺客吗', time:'2026-11-18 19:02'},
  {nick:'神秘同学488136574', text:'烟台苹果 1.5r一个', time:'2026-11-11 12:59'},
  {nick:'我不想', text:'可以不要在图书馆吃酸奶水果捞吗，我找了半天什么东西馊了。', time:'2026-11-16 01:11'},
  {nick:'风去', text:'2号楼中间卖水果的太舒服了，不到一块钱一根的香蕉，还可以上晚自习顺路买', time:'2026-11-22 17:58'},
  {nick:'强健的大碗', text:'夜市现在有苹果糖吗', time:'2026-11-15 19:01'}
];
function _chatLoad(){
  try{ const s=JSON.parse(localStorage.getItem(CHAT_KEY)); if(s&&Array.isArray(s.list)) return s.list; }catch(e){}
  const list=CHAT_SEED.map((x,i)=>({id:'seed'+i,nick:x.nick,text:x.text,time:x.time,mine:false}));
  _chatSave(list); return list;
}
function _chatSave(list){ try{ localStorage.setItem(CHAT_KEY,JSON.stringify({list:list})); }catch(e){} }
function _chatNow(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');}
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function loadChat(){
  const el=$('#chat-list'); if(!el) return;
  const list=_chatLoad();
  const cnt=$('#chat-count'); if(cnt) cnt.textContent='共 '+list.length+' 条留言';
  el.innerHTML=list.slice().reverse().map(x=>`
    <div class="card" style="padding:14px 18px;border-left:3px solid ${x.mine?'#1f7a46':'#e3e8e4'}">
      <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-bottom:6px">
        <span style="width:26px;height:26px;border-radius:50%;background:#1f7a46;color:#fff;display:grid;place-items:center;font-size:12px;font-weight:700;flex:0 0 auto">${esc(String(x.nick||'?').slice(0,1))}</span>
        <b style="color:#1f7a46;font-size:13.5px">${esc(x.nick)}</b>
        ${x.mine?'<span style="font-size:10.5px;font-weight:700;color:#1f7a46;background:#e6f5ec;padding:1px 8px;border-radius:20px">本机</span>':''}
        <time style="margin-left:auto;font-size:11.5px;color:#889">${esc(x.time)}</time>
      </div>
      <p style="font-size:13.5px;line-height:1.7;color:#1d2b24;word-break:break-word">${esc(x.text)}</p>
    </div>`).join('');
}
function submitChat(e){
  e.preventDefault();
  const n=$('#chat-nick'), t=$('#chat-text');
  const nick=(n.value||'').trim(), text=(t.value||'').trim();
  if(!nick||!text){ toast('请填写称呼和留言'); return; }
  const list=_chatLoad();
  list.push({id:'c'+Date.now()+Math.random().toString(16).slice(2,6),nick:nick,text:text,
             time:_chatNow(),mine:true,sync:'pending',tries:0});
  _chatSave(list); t.value=''; loadChat();
  if(window.WallSync) WallSync.syncNow();
  toast(window.WallSync&&window.WallSync.getBackend()?'已贴上留言墙，正在后台同步…':'已贴上留言墙（仅保存在本机）');
}
function clearChat(){ try{localStorage.removeItem(CHAT_KEY);}catch(e){} loadChat(); toast('已重置为初始示例留言'); }
function toggleChatCfg(){
  const box=$('#chat-cfg-box'); if(!box) return;
  const show=box.style.display==='none'; box.style.display=show?'block':'none';
  if(show) $('#chat-backend-url').value=WallSync.getBackend();
}
function saveChatBackend(){
  const u=$('#chat-backend-url').value;
  WallSync.setBackend(u); toast(u?'已保存后端地址，正在同步…':'已回到纯本机模式');
}
loadChat();
if(window.WallSync){
  WallSync.init({
    wall:'fruitmap', storageKey:CHAT_KEY,
    load:_chatLoad, save:_chatSave, esc:esc, render:loadChat, toast:toast,
    onStatus:function(s){const el=$('#chat-sync-status');if(el)el.textContent=s;}
  });
}
