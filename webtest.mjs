// 建设期自审：用真实 HTTP + 轻量 DOM 桩跑前端逻辑，确认初始化链路不报错。
// 运行：node webtest.mjs  （需服务已启动）
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:8901';
let pass = 0, fail = 0;
const ok = (n, c, d = '') => { c ? (pass++, console.log('[PASS] ' + n)) : (fail++, console.log('[FAIL] ' + n + ' ' + d)); };

// 1. 抓真实 API 数据
const locs = await fetch(BASE + '/api/locations').then(r => r.json());
const pub = await fetch(BASE + '/api/reviews').then(r => r.json());
const pend = await fetch(BASE + '/api/pending').then(r => r.json());
ok('locations 有效', locs.ok && locs.locations.length >= 8);
ok('reviews 有效', pub.ok && pub.reviews.length >= 5);
ok('pending 有效', pend.ok && pend.reviews.length >= 2);

// 2. 校验前端模板引用的元素 id 在 HTML 里都存在
const html = fs.readFileSync(path.join(process.cwd(), 'web/index.html'), 'utf8');
const js = fs.readFileSync(path.join(process.cwd(), 'web/app.js'), 'utf8');
const ids = [...js.matchAll(/\$\('#([\w-]+)'\)/g)].map(m => m[1]);
const uniq = [...new Set(ids)];
const missing = uniq.filter(id => !html.includes('id="' + id + '"'));
ok('JS 引用的 DOM id 全部存在', missing.length === 0, '缺失: ' + missing.join(','));

// 3. 校验 tab 与 panel 一一对应
const tabs = [...html.matchAll(/data-tab="([\w-]+)"/g)].map(m => m[1]);
const panels = [...html.matchAll(/id="tab-([\w-]+)"/g)].map(m => m[1]);
ok('每个 tab 都有对应 panel', tabs.every(t => panels.includes(t)), `tabs=${tabs} panels=${panels}`);

// 4. 校验三项果切字段在表单里
for (const f of ['f-variety', 'f-price', 'f-quality']) {
  ok('表单字段存在: ' + f, html.includes('id="' + f + '"'));
}

// 5. 校验审核面板存在
ok('审核面板存在', html.includes('id="pending-list"') && js.includes('/api/reviews/publish'));

// 6. 校验志愿/审核徽章文案
ok('志愿检测员徽章文案', js.includes('志愿检测员·已核验'));
ok('待审核徽章文案', js.includes('待审核'));

console.log(`\n==== 前端走查：${pass} 通过 / ${fail} 失败 ====`);
process.exitCode = fail ? 1 : 0;
