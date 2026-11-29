# -*- coding: utf-8 -*-
"""生成手机视口各 tab 截图，供以用户身份做 UX 走查。
用法： py -X utf8 shots.py [URL]   默认线上 Pages
输出： shots/*.png
"""
from __future__ import annotations
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "https://xd2233xd.github.io/campus-fruit-map/"
OUT = Path(__file__).resolve().parent / "shots"
OUT.mkdir(exist_ok=True)
PHONE = {"width": 390, "height": 844}

with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True)
    ctx = b.new_context(viewport=PHONE, locale="zh-CN",
                        device_scale_factor=2,
                        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148")
    pg = ctx.new_page()
    pg.goto(URL, wait_until="load", timeout=60000)
    pg.wait_for_selector("#locations .loc", timeout=15000)
    pg.evaluate("() => localStorage.clear()")
    pg.reload(wait_until="load")
    pg.wait_for_selector("#locations .loc", timeout=15000)

    shots = [
        ("01-点位首页", "map"),
        ("02-拍一拍", "judge"),
        ("03-标一句", "submit"),
        ("04-审核", "audit"),
    ]
    for name, tab in shots:
        pg.locator(f".tab[data-tab='{tab}']").click()
        pg.wait_for_timeout(250)
        pg.screenshot(path=str(OUT / f"{name}.png"), full_page=True)
        print("saved", name)

    # 评价详情展开态
    pg.locator(".tab[data-tab='map']").click()
    pg.locator("#locations .loc").first.click()
    pg.wait_for_selector("#reviews-box .review", timeout=5000)
    pg.screenshot(path=str(OUT / "05-评价详情.png"), full_page=True)
    print("saved 05-评价详情")

    # 拍一拍出结果态
    pg.locator(".tab[data-tab='judge']").click()
    pg.locator("#photo").set_input_files({"name": "watermelon.jpg", "mimeType": "image/jpeg", "buffer": b"x"})
    pg.locator("#judge-btn").click()
    pg.wait_for_selector("#judge-result .label", timeout=5000)
    pg.screenshot(path=str(OUT / "06-拍一拍结果.png"), full_page=True)
    print("saved 06-拍一拍结果")
    b.close()
print("DONE ->", OUT)
