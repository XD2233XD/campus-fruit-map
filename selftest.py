# -*- coding: utf-8 -*-
"""
建设期自审脚本：代替主人对核心功能做端到端把关。
跑法：服务启动后执行 `py -X utf8 selftest.py`
断言全部基于真实 HTTP 回执前缀，不用自然语言判断。
只读演示数据，测试提交的评价会写进 runtime.json（可删）。
"""
from __future__ import annotations

import json
import urllib.request
import urllib.error
import urllib.parse

BASE = "http://127.0.0.1:8901"
PASS = 0
FAIL = 0


def get(path):
    with urllib.request.urlopen(BASE + path, timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


def post(path, data):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(data, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


def check(name, cond, detail=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"[PASS] {name}")
    else:
        FAIL += 1
        print(f"[FAIL] {name} {detail}")


def main():
    # 1. 健康
    d = get("/api/health")
    check("health 返回 ok", d.get("ok") is True and d.get("service") == "fruit-map")

    # 2. 点位列表非空 + 字段齐全
    d = get("/api/locations")
    locs = d.get("locations", [])
    check("点位列表非空", len(locs) >= 8, f"实际 {len(locs)}")
    check("点位带评分聚合", all("review_count" in l and "avg_score" in l for l in locs))

    # 3. 公开评价：志愿检测员可见、pending 普通反馈不可见
    d = get("/api/reviews")
    pub = d.get("reviews", [])
    check("公开评价非空", len(pub) >= 5, f"实际 {len(pub)}")
    check("志愿检测员评价公开", any(r["role"] == "volunteer" for r in pub))
    check("pending 不混入公开", all(r.get("status") != "pending" for r in pub))
    check("公开评价有三字段", all(all(k in r for k in ("variety", "price", "quality")) for r in pub))

    # 4. pending 队列
    d = get("/api/pending")
    pend = d.get("reviews", [])
    check("pending 队列非空", len(pend) >= 2, f"实际 {len(pend)}")
    check("pending 均为待审", all(r["status"] == "pending" for r in pend))

    # 5. stats 数字自洽
    d = get("/api/stats")
    check("stats published 一致", d["published"] == len(pub), f"{d['published']} vs {len(pub)}")
    check("stats helped 合理", d["helped"] >= 23)

    # 6. AI judge 占位不调 API
    d = post("/api/judge", {"filename": "test.jpg"})
    check("judge 占位模式", d.get("ok") and d.get("mode") == "demo", str(d))
    check("judge 有免责说明", "不保熟" in d.get("note", ""))

    # 7. 提交缺字段被拒
    try:
        post("/api/reviews", {"location_id": "L01"})
        check("缺字段被拒", False, "竟然通过了")
    except urllib.error.HTTPError as e:
        body = json.loads(e.read().decode("utf-8"))
        check("缺字段被拒", e.code == 400 and body.get("ok") is False)

    # 8. 提交合法评价 → pending
    payload = {
        "location_id": "L01", "kind": "cut", "variety": "测试西瓜", "price": "9元/盒",
        "quality": "甜度高、新鲜", "score": 4, "author": "自审-测试员",
        "comment": "这是一条自动化测试评价，验收后可删除。",
    }
    d = post("/api/reviews", payload)
    rid = d.get("id")
    check("提交成功返回 id", d.get("ok") and bool(rid), str(d))
    check("新评价状态 pending", d.get("status") == "pending")

    # 9. 新 pending 不立即公开
    pub2 = get("/api/reviews")["reviews"]
    check("新评价未直接公开", all(r["id"] != rid for r in pub2))

    # 10. 审核通过后公开
    d = post("/api/reviews/publish", {"id": rid})
    check("审核发布成功", d.get("ok") and d.get("status") == "published", str(d))
    pub3 = get("/api/reviews")["reviews"]
    check("审核后可见", any(r["id"] == rid for r in pub3))

    # 11. 无效点位被拒
    bad = dict(payload, location_id="NOPE")
    try:
        post("/api/reviews", bad)
        check("无效点位被拒", False, "竟然通过了")
    except urllib.error.HTTPError as e:
        check("无效点位被拒", e.code == 400)

    # 12. 检测员身份提交 → 直接核验公开
    vol_payload = dict(payload, as_volunteer=True, author="自审-检测员")
    d = post("/api/reviews", vol_payload)
    vid = d.get("id")
    check("检测员提交直接公开", d.get("status") == "published" and bool(vid), str(d))
    pub4 = get("/api/reviews")["reviews"]
    vr = next((r for r in pub4 if r["id"] == vid), None)
    check("检测员评价带核验徽章字段", bool(vr and vr.get("role") == "volunteer" and vr.get("verified") is True))

    # 13. 申请成为检测员 → pending
    apply_payload = {"name": "自审-申请人", "location_id": "L01", "reason": "自审测试申请"}
    d = post("/api/apply", apply_payload)
    aid = d.get("id")
    check("申请提交成功", d.get("ok") and d.get("status") == "pending" and bool(aid), str(d))
    apps = get("/api/applications")["applications"]
    check("申请进入列表", any(a["id"] == aid for a in apps))

    # 14. 审批通过 → status 变更
    d = post("/api/applications/review", {"id": aid, "decision": "approved"})
    check("审批通过", d.get("ok") and d.get("status") == "approved", str(d))
    apps2 = get("/api/applications")["applications"]
    a2 = next((a for a in apps2 if a["id"] == aid), None)
    check("申请状态已更新", bool(a2 and a2["status"] == "approved"))

    # 15. 申请缺字段被拒
    try:
        post("/api/apply", {"name": "只有名字"})
        check("申请缺字段被拒", False, "竟然通过了")
    except urllib.error.HTTPError as e:
        check("申请缺字段被拒", e.code == 400)

    # 16. 自动解锁：同一 author 连发 3 条 → 第 3 条自动晋升
    auto_name = "自审-自动升级"
    for i in range(3):
        auto_payload = {
            "location_id": "L01", "kind": "cut", "variety": f"自动升级瓜{i+1}", "price": "9元/盒",
            "quality": "甜度高、新鲜", "score": 4, "author": auto_name,
            "comment": f"自动解锁测试第{i+1}条",
        }
        d = post("/api/reviews", auto_payload)
    check("第3条自动解锁", d.get("unlocked") is True and d.get("contribution") == 3, str(d))
    check("解锁后评价直接公开", d.get("status") == "published")
    pub5 = get("/api/reviews")["reviews"]
    autos = [r for r in pub5 if r["author"] == auto_name]
    check("解锁后3条均公开且带徽章", len(autos) == 3 and all(r["role"] == "volunteer" and r["verified"] for r in autos))
    # 进度查询端点
    cp = get("/api/contribution?author=" + urllib.parse.quote(auto_name))
    check("贡献进度查询", cp["contribution"] == 3 and cp["promoted"] is True, str(cp))

    print(f"\n==== 结果：{PASS} 通过 / {FAIL} 失败 ====")
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main())
