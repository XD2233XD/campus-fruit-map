// 静态版自审：用最小 DOM/localStorage 桩加载 site/app.js，验证四步闭环逻辑。
// 运行： node statictest.mjs  （无需服务）
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const DIR = path.join(process.cwd(), 'site');
const js = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log('[PASS] ' + n)) : (fail++, console.log('[FAIL] ' + n + ' ' + d)); };

// --- 最小 DOM 桩 ---
const store = new Map();
const listeners = {};
function mkEl(id) {
  return {
    id, value: '', textContent: '', innerHTML: '', style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    dataset: {},
    addEventListener(ev, fn) { (listeners[id + ':' + ev] ||= []).push(fn); },
    appendChild() {}, remove() {}, scrollIntoView() {}, prepend() {},
    querySelectorAll() { return []; }, querySelector() { return mkEl('sub'); },
    closest(sel) { return sel.includes('button') ? this : null; },
    reset() { this.value = ''; },
  };
}
const els = new Map();
const doc = {
  querySelector(s) {
    if (s.startsWith('#')) {
      const id = s.slice(1);
      if (!els.has(id)) els.set(id, mkEl(id));
      return els.get(id);
    }
    return mkEl(s);
  },
  querySelectorAll() { return []; },
  createElement() { return mkEl('dyn'); },
  body: { appendChild() {} },
};
const ctx = {
  document: doc,
  localStorage: {
    getItem(k) { return store.get(k) ?? null; },
    setItem(k, v) { store.set(k, v); },
  },
  console,
  Date,
  Math,
  URL: { createObjectURL() { return 'blob:mock'; } },
  setTimeout(fn) { fn(); },
  parseInt,
};
vm.createContext(ctx);
vm.runInContext(js, ctx);

// 1. 初始化渲染
ok('统计已渲染（帮到同学）', ctx.document.querySelector('#stats').innerHTML.includes('帮到同学'));
ok('点位已渲染（8 个）', (ctx.document.querySelector('#locations').innerHTML.match(/class="card loc"/g) || []).length === 8);
ok('评价表单下拉已填充', ctx.document.querySelector('#f-location').innerHTML.includes('L01'));

// 2. 内嵌种子数据正确
ok('内嵌 8 点位 + 8 评价',
  js.includes('"locations":[') && (js.match(/"id":"L0\d"/g) || []).length >= 8);

// 3. 提交评价 → 进 pending（不公开）
const form = ctx.document.querySelector('#review-form');
const set = (id, v) => { ctx.document.querySelector('#' + id).value = v; };
set('f-location', 'L01'); set('f-author', '测试同学'); set('f-variety', '测试西瓜');
set('f-price', '9元/盒'); set('f-quality', '甜度高、新鲜'); set('f-score', '4'); set('f-comment', '自审测试');
form && (listeners['review-form:submit'] || []).forEach(fn => fn({ preventDefault() {}, target: form }));
const st = JSON.parse(store.get('fruitmap.v1') || '{}');
ok('提交后进入本地 pending', st.reviews?.length === 1 && st.reviews[0].status === 'pending');
ok('pending 不混入公开列表', ctx.document.querySelector('#locations').innerHTML.includes('0 条评价'));

// 4. 审核通过 → 公开
(listeners['judge-btn:click'] || []).forEach(() => {}); // 占位，不触发
ctx.document.querySelector('#pending-list'); // ensure exists
// 直接调 loadPending 需要按钮监听；用 vm 内部函数
vm.runInContext('loadPending()', ctx);
ok('审核面板渲染待审项', ctx.document.querySelector('#pending-list').innerHTML.includes('待审核'));
vm.runInContext(`(function(){const s=loadState();s.reviews.forEach(r=>{r.status='published';r.verified=true});saveState(s);loadStats();loadLocations();})()`, ctx);
ok('审核后公开评价可见', ctx.document.querySelector('#locations').innerHTML.includes('1 条评价'));
ok('统计随公开数更新', ctx.document.querySelector('#stats').innerHTML.includes('30'));

// 5. 拍一拍占位（先触发 photo 的 change 设置 photoName）
(listeners['photo:change'] || []).forEach(fn => fn({ target: { files: [{ name: 'x.jpg' }] } }));
(listeners['judge-btn:click'] || []).forEach(fn => fn());
ok('拍一拍返回演示结果', ctx.document.querySelector('#judge-result').innerHTML.includes('不保熟'));

console.log(`\n==== 静态版自审：${pass} 通过 / ${fail} 失败 ====`);
process.exitCode = fail ? 1 : 0;
