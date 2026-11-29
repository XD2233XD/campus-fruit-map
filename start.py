# -*- coding: utf-8 -*-
"""
校园果实地图 — 本地服务（纯标准库，零依赖）
启动： py -X utf8 start.py
浏览器： http://127.0.0.1:8901

数据：data/seed.json 为种子数据（只读）；用户提交的评价写入 data/runtime.json。
AI 判品质：vision.enabled=false 时 /api/judge 返回占位结果，不调用任何 API。
"""
from __future__ import annotations

import json
import sys
import threading
import uuid
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, unquote

ROOT = Path(__file__).resolve().parent
SEED_PATH = ROOT / "data" / "seed.json"
RUNTIME_PATH = ROOT / "data" / "runtime.json"
CONFIG_PATH = ROOT / "config.json"
WEB_DIR = ROOT / "web"

_lock = threading.Lock()
_config = {}
_seed = {}
_runtime = {}


def load_all():
    global _config, _seed, _runtime
    if CONFIG_PATH.exists():
        _config = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    else:
        _config = json.loads((ROOT / "config.example.json").read_text(encoding="utf-8"))
    _seed = json.loads(SEED_PATH.read_text(encoding="utf-8"))
    if RUNTIME_PATH.exists():
        _runtime = json.loads(RUNTIME_PATH.read_text(encoding="utf-8"))
    else:
        _runtime = {"reviews": [], "judge_log": [], "applications": []}
    _runtime.setdefault("applications", [])


def save_runtime():
    RUNTIME_PATH.parent.mkdir(parents=True, exist_ok=True)
    RUNTIME_PATH.write_text(
        json.dumps(_runtime, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def all_reviews():
    return _seed.get("reviews", []) + _runtime.get("reviews", [])


def find_review(rid):
    for r in all_reviews():
        if r.get("id") == rid:
            return r
    return None


def is_volunteer(r):
    return r.get("role") == "volunteer" and r.get("verified") is True


def visible_reviews(location_id=None):
    """公开可见：published，或志愿检测员已核验的；pending 普通反馈不公开。"""
    out = []
    for r in all_reviews():
        if location_id and r.get("location_id") != location_id:
            continue
        if r.get("status") == "published" or is_volunteer(r):
            out.append(r)
    return out


def pending_reviews():
    return [r for r in all_reviews() if r.get("status") == "pending"]


class Handler(BaseHTTPRequestHandler):
    server_version = "FruitMap/0.1"

    def log_message(self, fmt, *args):
        # 静默访问日志，避免刷屏；出错仍会打印
        pass

    # ---------- helpers ----------
    def _send(self, code, obj, content_type="application/json; charset=utf-8"):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, rel):
        p = (WEB_DIR / rel).resolve()
        if not str(p).startswith(str(WEB_DIR.resolve())) or not p.is_file():
            self._send(404, {"ok": False, "error": "not found"})
            return
        ct = {".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
              ".css": "text/css; charset=utf-8"}.get(p.suffix, "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(p.stat().st_size))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(p.read_bytes())

    def _body(self):
        try:
            n = int(self.headers.get("Content-Length", 0))
            return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}
        except Exception:
            return {}

    # ---------- routes ----------
    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            return self._send_file("index.html")
        if path == "/app.js":
            return self._send_file("app.js")
        if path == "/style.css":
            return self._send_file("style.css")

        if path == "/api/health":
            return self._send(200, {"ok": True, "service": "fruit-map", "ts": datetime.now().isoformat()})

        if path == "/api/locations":
            locs = _seed.get("locations", [])
            enriched = []
            for loc in locs:
                vis = visible_reviews(loc["id"])
                enriched.append({
                    **loc,
                    "review_count": len(vis),
                    "avg_score": round(sum(r.get("score", 0) for r in vis) / len(vis), 1) if vis else None,
                })
            return self._send(200, {"ok": True, "locations": enriched})

        if path == "/api/reviews":
            lid = urlparse(self.path).query
            params = {}
            for kv in lid.split("&"):
                if "=" in kv:
                    k, v = kv.split("=", 1)
                    params[k] = v
            lid = params.get("location_id")
            return self._send(200, {"ok": True, "reviews": visible_reviews(lid)})

        if path == "/api/pending":
            return self._send(200, {"ok": True, "reviews": pending_reviews()})

        if path == "/api/applications":
            return self._send(200, {"ok": True, "applications": _runtime.get("applications", [])})

        if path == "/api/contribution":
            params = {}
            for kv in urlparse(self.path).query.split("&"):
                if "=" in kv:
                    k, v = kv.split("=", 1)
                    params[k] = unquote(v)
            author = params.get("author", "")
            n = sum(1 for r in _runtime.get("reviews", []) if r.get("author") == author)
            promoted = author in _runtime.get("promoted", [])
            return self._send(200, {"ok": True, "author": author, "contribution": n,
                                    "threshold": 3, "promoted": promoted})

        if path == "/api/stats":
            pub = visible_reviews()
            return self._send(200, {
                "ok": True,
                "published": len(pub),
                "volunteer": sum(1 for r in pub if is_volunteer(r)),
                "pending": len(pending_reviews()),
                "helped": 23 + len(pub),  # 种子基准 + 实际公开数
            })

        return self._send(404, {"ok": False, "error": "unknown route"})

    def do_POST(self):
        path = urlparse(self.path).path
        body = self._body()

        if path == "/api/reviews":
            required = ["location_id", "author", "kind", "variety", "price", "quality", "score", "comment"]
            missing = [k for k in required if k not in body or body[k] == ""]
            if missing:
                return self._send(400, {"ok": False, "error": "缺少字段", "missing": missing})
            try:
                score = int(body["score"])
                if not 1 <= score <= 5:
                    raise ValueError
            except (ValueError, TypeError):
                return self._send(400, {"ok": False, "error": "score 必须是 1-5"})
            if not any(l["id"] == body["location_id"] for l in _seed.get("locations", [])):
                return self._send(400, {"ok": False, "error": "location_id 不存在"})
            # 自动解锁：同一 author 累计提交达到阈值即晋升为志愿检测员
            author = body["author"]
            AUTO_PROMOTE_AT = 3
            with _lock:
                user_reviews = [r for r in _runtime.get("reviews", []) if r.get("author") == author]
                promoted_before = author in _runtime.get("promoted", [])
                contribution = len(user_reviews) + 1  # 本次提交计入
                just_unlocked = (not promoted_before and contribution >= AUTO_PROMOTE_AT)
                promoted = promoted_before or just_unlocked
                as_volunteer = body.get("as_volunteer") is True or promoted
                if just_unlocked:
                    _runtime.setdefault("promoted", []).append(author)
                    # 解锁前该作者已公开的评价补标检测员徽章
                    for r in _runtime.get("reviews", []):
                        if r.get("author") == author:
                            r["role"] = "volunteer"
                            r["verified"] = True
                            r["status"] = "published"
                rec = {
                    "id": "U" + uuid.uuid4().hex[:8],
                    "location_id": body["location_id"],
                    "author": author,
                    "role": "volunteer" if as_volunteer else "community",
                    "kind": body["kind"],
                    "variety": body["variety"],
                    "price": body["price"],
                    "quality": body["quality"],
                    "score": score,
                    "comment": body["comment"],
                    "status": "published" if as_volunteer else "pending",
                    "created_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                    "verified": as_volunteer,
                }
                _runtime.setdefault("reviews", []).append(rec)
                save_runtime()
            return self._send(200, {"ok": True, "id": rec["id"], "status": rec["status"],
                                    "unlocked": just_unlocked,
                                    "contribution": contribution,
                                    "threshold": AUTO_PROMOTE_AT,
                                    "message": "🎉 已自动解锁检测员" if just_unlocked else ("已核验公开" if as_volunteer else "已提交，审核通过后公开")})

        if path == "/api/reviews/publish":
            rid = body.get("id")
            with _lock:
                r = find_review(rid)
                if not r:
                    return self._send(404, {"ok": False, "error": "评价不存在"})
                r["status"] = "published"
                r["verified"] = True
                save_runtime()
            return self._send(200, {"ok": True, "id": rid, "status": "published"})

        if path == "/api/judge":
            # AI 判品质占位：不调用任何 API，返回稳定的演示结果
            enabled = _config.get("vision", {}).get("enabled", False)
            with _lock:
                _runtime.setdefault("judge_log", []).append({
                    "ts": datetime.now().isoformat(),
                    "filename": body.get("filename", ""),
                    "enabled": enabled,
                })
                save_runtime()
            if enabled:
                return self._send(200, {
                    "ok": True, "mode": "api", "label": "（未配置 API，占位结果）",
                    "score": None, "note": "vision.enabled=true 但尚未接入实际 API",
                })
            return self._send(200, {
                "ok": True, "mode": "demo",
                "label": "看着不错 ✅", "score": 4,
                "note": "演示模式：AI 判品质接口已预留，当前未接入。仅供参考，不保熟 😋",
            })

        if path == "/api/apply":
            required = ["name", "location_id", "reason"]
            missing = [k for k in required if k not in body or body[k] == ""]
            if missing:
                return self._send(400, {"ok": False, "error": "缺少字段", "missing": missing})
            if not any(l["id"] == body["location_id"] for l in _seed.get("locations", [])):
                return self._send(400, {"ok": False, "error": "location_id 不存在"})
            rec = {
                "id": "A" + uuid.uuid4().hex[:8],
                "name": body["name"],
                "location_id": body["location_id"],
                "reason": body["reason"],
                "status": "pending",
                "created_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
            }
            with _lock:
                _runtime.setdefault("applications", []).append(rec)
                save_runtime()
            return self._send(200, {"ok": True, "id": rec["id"], "status": "pending"})

        if path == "/api/applications/review":
            aid = body.get("id")
            decision = body.get("decision")
            if decision not in ("approved", "rejected"):
                return self._send(400, {"ok": False, "error": "decision 必须是 approved/rejected"})
            with _lock:
                rec = next((a for a in _runtime.get("applications", []) if a.get("id") == aid), None)
                if not rec:
                    return self._send(404, {"ok": False, "error": "申请不存在"})
                rec["status"] = decision
                save_runtime()
            return self._send(200, {"ok": True, "id": aid, "status": decision})

        return self._send(404, {"ok": False, "error": "unknown route"})


def main():
    load_all()
    host = _config.get("app", {}).get("host", "127.0.0.1")
    port = int(_config.get("app", {}).get("port", 8901))
    srv = ThreadingHTTPServer((host, port), Handler)
    print(f"[校园果实地图] http://{host}:{port}  (Ctrl+C 停止)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
        srv.server_close()


if __name__ == "__main__":
    main()
