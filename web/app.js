/* 校园果实地图 前端逻辑：原生 JS，零依赖 */
const $ = (s) => document.querySelector(s);
const api = (url, opts) => fetch(url, opts).then(r => r.json());

let allLocations = [];
let campusFilter = '全部';

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

// ---- tab 切换 ----
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    $('#tab-' + btn.dataset.tab).classList.add('active');
    if (btn.dataset.tab === 'audit') loadPending();
  });
});

// ---- 统计 ----
async function loadStats() {
  const d = await api('/api/stats');
  $('#stats').innerHTML = `
    <div class="stat"><div class="n">${d.published}</div><div class="l">公开评价</div></div>
    <div class="stat"><div class="n">${d.volunteer}</div><div class="l">志愿检测</div></div>
    <div class="stat"><div class="n">${d.helped}</div><div class="l">帮到同学</div></div>`;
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
      <div class="meta">${l.review_count} 条评价 ${l.avg_score ? `<span class="rate">★ ${l.avg_score}</span>` : ''}</div>
    </div>`).join('');
  document.querySelectorAll('.loc').forEach(el => {
    el.addEventListener('click', () => loadReviews(el.dataset.id));
  });
  // 填评价表单的下拉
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
      <div class="fields"><b>品种</b> ${r.variety} ｜ <b>价格</b> ${r.price || '未提供'}（用户上报，以实际为准） ｜ <b>质量</b> ${r.quality}</div>
      <div class="comment">${r.comment}</div>
    </div>`).join('') : '<p class="muted">还没有公开评价，来标第一条吧。</p>';
  $('#reviews-box').style.display = 'block';
  $('#reviews-box').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---- 拍一拍（占位） ----
let photoName = '';
$('#photo').addEventListener('change', e => { photoName = e.target.files[0]?.name || ''; });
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
  const payload = {
    location_id: $('#f-location').value,
    kind: $('#f-kind').value,
    variety: $('#f-variety').value.trim(),
    price: $('#f-price').value.trim(),
    quality: $('#f-quality').value,
    score: $('#f-score').value,
    author: $('#f-author').value.trim(),
    comment: $('#f-comment').value.trim()
  };
  const d = await api('/api/reviews', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  if (d.ok) { toast('已提交，审核通过后公开 ✅'); e.target.reset(); loadStats(); }
  else toast('提交失败：' + (d.error || '未知错误'));
});

// ---- 审核面板 ----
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

loadStats();
loadLocations();
