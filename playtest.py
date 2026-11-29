# -*- coding: utf-8 -*-
"""playtest — 校园果实地图「以玩家身份自行复核」（仿 DoL-Lyra doltest 纪律）。

设计纪律（照搬二创游戏项目铁律第 4 步 + doltest）：
  1. 真浏览器加载真实页面、真实点击，验证四步闭环在浏览器里能走通（不是 API/桩模拟）。
  2. 报告强制写明「覆盖了什么 / 没测什么 / 证据级别」。
  3. 证据分级：headless(无头浏览器) ≠ real-client(真机，人手在手机上走) —— 不把无头通过说成真机通过。
  4. 不让用户当测试员：交付前我自己跑一遍，有问题我自己修。

用法：
  py -X utf8 playtest.py [URL]        默认测线上 Pages URL
  ⚠ Playwright 在沙箱内因命名管道被拒（WinError 5），需 danger-full-access 运行。
"""
from __future__ import annotations

import sys
import time
from dataclasses import dataclass, field
from typing import Callable

from playwright.sync_api import sync_playwright

DEFAULT_URL = "https://xd2233xd.github.io/campus-fruit-map/"
PHONE = {"width": 390, "height": 844}  # 常见手机视口


@dataclass
class Case:
    name: str
    check: Callable  # (page) -> (bool, str)  返回 通过? 与 说明
    reset_localstorage: bool = False


@dataclass
class Result:
    name: str
    ok: bool
    detail: str


def run_cases(url: str, viewport: dict, cases: list[Result | Case]):
    errs: list[str] = []
    results: list[Result] = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        ctx = browser.new_context(viewport=viewport, locale="zh-CN",
                                  user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errs.append(str(e)[:200]))
        t0 = time.time()
        resp = page.goto(url, wait_until="load", timeout=60000)
        load_sec = time.time() - t0
        http = resp.status if resp else -1
        page.wait_for_selector("#locations .loc", timeout=15000)

        results.append(Result("页面 HTTP 200 且点位渲染", http == 200, f"HTTP={http}, 加载 {load_sec:.1f}s"))

        for c in cases:
            if c.reset_localstorage:
                page.evaluate("() => localStorage.clear()")
                page.reload(wait_until="load")
                page.wait_for_selector("#locations .loc", timeout=15000)
            try:
                ok, detail = c.check(page)
            except Exception as ex:
                ok, detail = False, f"异常: {type(ex).__name__}: {ex}"[:200]
            results.append(Result(c.name, ok, detail))

        browser.close()
    return results, errs, http, load_sec


# ---------- 各用例：以玩家身份操作 ----------
def c_locations(page):
    n = page.locator("#locations .loc").count()
    text = page.locator("#stats").inner_text()
    return n == 8 and "帮到同学" in text, f"8 个点位={n}, 统计含'帮到同学'={'帮到同学' in text}"


def c_campus_filter(page):
    page.locator(".chip", has_text="东校区").first.click()
    page.wait_for_timeout(150)
    n = page.locator("#locations .loc").count()
    names = page.locator("#locations .loc h3").all_inner_texts()
    ok = 0 < n < 8
    return ok, f"筛'东校区'后 {n} 个点位: {names}"


def c_reviews(page):
    page.locator(".chip", has_text="全部").first.click()
    page.wait_for_timeout(100)
    page.locator("#locations .loc").first.click()
    page.wait_for_selector("#reviews-box .review", timeout=5000)
    badge = page.locator("#reviews-box .badge").first.inner_text()
    box = page.locator("#reviews-box").inner_text()
    ok = "志愿检测员" in badge and "以实际为准" in box
    return ok, f"评价徽章={badge!r}, 价格免责={'以实际为准' in box}"


def c_judge(page):
    page.locator(".tab[data-tab='judge']").click()
    page.locator("#photo").set_input_files({"name": "watermelon.jpg", "mimeType": "image/jpeg", "buffer": b"x"})
    page.locator("#judge-btn").click()
    page.wait_for_selector("#judge-result .label", timeout=5000)
    txt = page.locator("#judge-result").inner_text()
    return "不保熟" in txt, f"拍一拍结果含免责语={'不保熟' in txt}: {txt[:40]!r}"


def c_submit(page):
    page.locator(".tab[data-tab='submit']").click()
    page.locator("#f-location").select_option(index=0)
    page.locator("#f-variety").fill("测试麒麟瓜")
    page.locator("#f-price").fill("12元/盒")
    page.locator("#f-quality").select_option(index=1)  # 0 是中性占位
    page.locator("#f-score-stars button[data-v='4']").click()  # 星条打分
    page.locator("#f-author").fill("自测玩家")
    page.locator("#f-comment").fill("自测：帮后面的人标一句")
    page.locator("#review-form button[type=submit]").click()
    page.wait_for_timeout(200)
    # 审核台仅管理员可见：先切管理员身份，再进审核台
    page.locator(".id-btn[data-role='admin']").click()
    page.locator(".tab[data-tab='audit']").click()
    page.wait_for_selector("#pending-list .review", timeout=5000)
    pending = page.locator("#pending-list .review").count()
    return pending >= 1, f"提交后审核面板出现 {pending} 条待审"


def c_publish(page):
    before = page.locator("#pending-list .review").count()
    # 记住第一条待审的品种/作者，审核它应在对应点位公开列表出现
    first = page.locator("#pending-list .review").first
    variety = first.locator(".fields").inner_text()
    author = first.locator(".rh").inner_text()
    page.locator("[data-publish]").first.click()
    page.wait_for_timeout(200)
    after = page.locator("#pending-list .review").count()
    # 遍历点位，累计所有公开评价文本，验证被审核那条确实公开了
    page.locator(".tab[data-tab='map']").click()
    page.wait_for_timeout(100)
    locs = page.locator("#locations .loc")
    bodies = []
    for i in range(locs.count()):
        locs.nth(i).click()
        page.wait_for_timeout(80)
        if page.locator("#reviews-box").is_visible():
            bodies.append(page.locator("#reviews-list").inner_text())
    allbody = "\n".join(bodies)
    # 从 fields 里取品种关键词（第一个 ｜ 前的“品种 xxx”）
    key = variety.split("品种")[1].split("｜")[0].strip() if "品种" in variety else ""
    ok = after == before - 1 and (key in allbody if key else author.split("·")[0].strip() in allbody)
    return ok, f"审核 {before}→{after}, 被审条目公开={'是' if (key in allbody if key else author.split('·')[0].strip() in allbody) else '否'} (key={key!r})"


def c_nav_contact(page):
    nav = page.locator("#locations .loc .act").nth(0)
    contact = page.locator("#locations .loc .act").nth(1)
    href_nav = nav.get_attribute("href") or ""
    href_tel = contact.get_attribute("href") or ""
    ok = "amap" in href_nav and href_tel.startswith("tel:")
    return ok, f"导航={href_nav[:45]!r}, 联系={href_tel!r}"


def c_identity_gate(page):
    # 切回同学身份：审核台应被锁、显示门禁提示；切管理员应解锁
    page.locator(".id-btn[data-role='student']").click()
    page.wait_for_timeout(100)
    locked_cls = page.locator(".tab[data-tab='audit']").get_attribute("class") or ""
    gate_style = page.locator("#audit-gate").get_attribute("style") or ""
    page.locator(".id-btn[data-role='admin']").click()
    page.wait_for_timeout(100)
    unlocked_cls = page.locator(".tab[data-tab='audit']").get_attribute("class") or ""
    ok = "locked" in locked_cls and "none" not in gate_style and "locked" not in unlocked_cls
    return ok, f"同学身份锁={('locked' in locked_cls)}, 门禁display={gate_style!r}, 管理员解锁={'locked' not in unlocked_cls}"


def c_apply_flow(page):
    # 回到点位 tab 找申请入口 → 同学身份提交申请 → 切管理员 → 审核台审批
    page.locator(".tab[data-tab='map']").click()
    page.locator("#apply-open").click()
    page.wait_for_selector("#tab-apply", state="visible")
    page.locator("#ap-name").fill("自测同学-小王")
    page.locator("#ap-reason").fill("我常在南门买果切，愿意实测帮大家")
    page.locator("#apply-form button[type=submit]").click()
    page.wait_for_timeout(200)
    applied = "申请已提交" in page.locator("#apply-status").inner_text()
    # 切管理员
    page.locator(".id-btn[data-role='admin']").click()
    page.wait_for_timeout(100)
    admin_note = "管理员" in page.locator("#identity-note").inner_text()
    page.locator(".tab[data-tab='audit']").click()
    page.locator(".subtab[data-sub='apply']").click()
    page.wait_for_timeout(150)
    items = page.locator("#apply-list .apply-item").count()
    approve = page.locator("[data-apply-approve]").count()
    if approve:
        page.locator("[data-apply-approve]").first.click()
        page.wait_for_timeout(150)
    approved = page.locator("#apply-list").inner_text()
    ok = applied and admin_note and items >= 1 and "已通过" in approved
    return ok, f"申请提交={applied}, 管理员身份={admin_note}, 待审项={items}, 审批后含'已通过'={'已通过' in approved}"


def c_auto_promote(page):
    # 以新昵称连发 3 条（模拟普通同学），第 3 条应自动解锁检测员
    page.locator(".tab[data-tab='submit']").click()
    name = "自测升级同学"
    for i in range(3):
        page.locator("#f-location").select_option(index=0)
        page.locator("#f-variety").fill(f"测试瓜{i+1}")
        page.locator("#f-price").fill("10元/盒")
        page.locator("#f-quality").select_option(index=1)
        page.locator("#f-score-stars button[data-v='4']").click()
        page.locator("#f-author").fill(name)
        page.locator("#f-comment").fill(f"自动解锁测试第{i+1}条")
        page.locator("#review-form button[type=submit]").click()
        page.wait_for_timeout(150)
    okbox = page.locator("#review-form .submit-ok").inner_text()
    # 贡献进度也应该显示已解锁
    prog = page.locator("#progress-text").inner_text()
    ok = "自动解锁" in okbox and "已解锁" in prog
    return ok, f"第3条反馈含'自动解锁'={'自动解锁' in okbox}, 进度='{prog[:40]}'"


def c_layout(page):
    w = page.evaluate("() => document.documentElement.scrollWidth")
    vw = page.evaluate("() => window.innerWidth")
    tabs = page.locator(".tab").count()
    ok = w <= vw + 1 and tabs == 4
    return ok, f"390px 视口 scrollWidth={w} (viewport={vw}), nav tab 数={tabs}, 无横向溢出={w <= vw + 1}"


CASES = [
    Case("1. 看点位：8 点位+统计渲染", c_locations, reset_localstorage=True),
    Case("2. 校区筛选生效", c_campus_filter),
    Case("3. 点开点位看评价+徽章+价格免责", c_reviews),
    Case("4. 拍一拍：选图→演示判断+免责", c_judge),
    Case("5. 标一句：填三字段提交→进待审", c_submit),
    Case("6. 审核：通过并公开→公开列表可见", c_publish),
    Case("7. 导航/联系按钮唤起正确 URI", c_nav_contact),
    Case("8. 身份区分：同学看不到审核台", c_identity_gate),
    Case("9. 申请检测员→管理员审批闭环", c_apply_flow),
    Case("10. 连发3条自动解锁检测员", c_auto_promote),
    Case("11. 手机视口布局无横向溢出", c_layout),
]


def main():
    url = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_URL
    results, errs, http, load_sec = run_cases(url, PHONE, CASES)
    passed = sum(1 for r in results if r.ok)
    print(f"\n=== 校园果实地图 · 以玩家身份自行复核 [headless] ===")
    print(f"URL: {url}")
    print(f"视口: {PHONE['width']}x{PHONE['height']}（手机）, HTTP={http}, 加载 {load_sec:.1f}s")
    for r in results:
        print(f"  [{'PASS' if r.ok else 'FAIL'}] {r.name} — {r.detail}")
    if errs:
        print("  运行时 JS 报错:", errs[:3])
    ok = passed == len(results) and not errs
    print("\n覆盖: 真实浏览器加载线上 URL、8 点位渲染、校区筛选、评价详情与免责文案、拍一拍占位、三字段提交→待审→审核公开闭环、390px 手机视口布局")
    print("未覆盖: 真实手机/微信内置浏览器手势与兼容性、触屏点击、真实拍照上传、长期多用户并发数据一致性（localStorage 仅本机）")
    print("证据级别: headless（无头浏览器真实点击）≠ real-client（真机，需人工在手机上走一遍）；⚠ 勿当真机验证")
    print(f"RESULT: {'ALL PASS' if ok else 'FAILED'} ({passed}/{len(results)})")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
