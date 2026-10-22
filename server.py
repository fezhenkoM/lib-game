#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Life is Beautiful — мини-Kahoot для вечеринки.

Запуск:  python3 server.py
Большой экран (на ноутбуке):  http://localhost:8765/host
Гости (с телефонов):          http://<IP ноутбука>:8765   — QR-код показывается на экране

Только стандартная библиотека Python 3 (работает с python 3.8+ на macOS), без интернета.
"""
import json
import os
import socket
import subprocess
import sys
import threading
import time
import uuid
import mimetypes
import webbrowser
import unicodedata
import re
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, unquote

PORT = int(os.environ.get("PORT", "8765"))
ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(ROOT, "static")
MEDIA_DIR = os.path.join(ROOT, "media")
CONTENT_FILE = os.path.join(ROOT, "content.json")
STATE_FILE = os.path.join(ROOT, "state.json")

mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/javascript", ".js")

LOCK = threading.Condition()
POINTS = 100

# ----------------------------------------------------------------- content

_content = {"data": None, "mtime": 0, "error": None, "flat": []}


def load_content(force=False):
    try:
        mtime = os.path.getmtime(CONTENT_FILE)
    except OSError:
        _content["error"] = "Не найден content.json"
        return _content["data"] or {"guests": [], "couples": [], "steps": []}
    if force or mtime != _content["mtime"] or _content["data"] is None:
        try:
            with open(CONTENT_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            data.setdefault("guests", [])
            data.setdefault("couples", [])
            data.setdefault("steps", [])
            _content["data"] = data
            _content["flat"] = expand(data)
            _content["error"] = None
            if _content["mtime"]:
                print("  ↻ content.json перечитан")
        except Exception as e:  # keep the previous good version
            _content["error"] = "Ошибка в content.json: %s" % e
            print("  ⚠ " + _content["error"])
        _content["mtime"] = mtime
    return _content["data"] or {"guests": [], "couples": [], "steps": []}


def stat_questions(data):
    return [i for i, s in enumerate(data["steps"]) if s.get("type") == "question" and s.get("stat")]


def expand(data):
    """Turn content steps into the flat list of screens the presenter clicks through."""
    flat = [{"kind": "lobby"}]
    for i, s in enumerate(data["steps"]):
        t = s.get("type")
        if t == "question":
            flat.append({"kind": "ask", "ref": i})
            flat.append({"kind": "reveal", "ref": i})
            if s.get("story"):
                stories = s["story"] if isinstance(s["story"], list) else [s["story"]]
                for k in range(len(stories)):
                    flat.append({"kind": "story", "ref": i, "idx": k})
        elif t == "couple":
            flat.append({"kind": "world", "ref": i})
            flat.append({"kind": "couple_reveal", "ref": i})
        elif t == "stats":
            n = len(stat_questions(data)) + (1 if s.get("together", True) else 0)
            flat.append({"kind": "stats", "ref": i, "upto": -1})
            for k in range(n):
                flat.append({"kind": "stats", "ref": i, "upto": k})
        elif t == "people":
            for k in range(len(s.get("items", []))):
                flat.append({"kind": "person", "ref": i, "idx": k})
        else:
            flat.append({"kind": t or "slide", "ref": i})
    return flat


# ------------------------------------------------------------------- state

state = {"step": 0, "players": {}, "answers": {}, "guesses": {}, "overrides": {}, "v": 1, "session": uuid.uuid4().hex[:8]}
seen = {}  # key -> last poll time (not persisted, not versioned)


def load_state():
    global state
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            s = json.load(f)
        for k in ("step", "players", "answers", "guesses", "overrides", "v", "session"):
            if k in s:
                state[k] = s[k]
        print("  ✓ Восстановлен прошлый прогресс игры (state.json). Сброс: python3 server.py --reset")
    except FileNotFoundError:
        pass
    except Exception as e:
        print("  ⚠ Не удалось прочитать state.json: %s" % e)


def save_state():
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, STATE_FILE)


def bump():
    """Call with LOCK held after any change."""
    state["v"] += 1
    try:
        save_state()
    except Exception as e:
        print("  ⚠ Не удалось сохранить state.json: %s" % e)
    LOCK.notify_all()


# ----------------------------------------------------------------- scoring

def guest_count(data):
    return max(len(data["guests"]), len(state["players"]), 1)


def count_bins(pred, data):
    if pred.get("bins"):
        return [list(b) for b in pred["bins"]]
    g = len(data["guests"]) or 12
    a = int(g * 0.25 + 0.5)
    b = int(g * 0.5 + 0.5)
    c = int(g * 0.75 + 0.5)
    return [[0, a], [a + 1, b], [b + 1, c], [c + 1, g]]


def bin_label(b):
    return "%d–%d" % (b[0], b[1]) if b[0] != b[1] else str(b[0])


def predict_options(s, data):
    pred = s.get("predict")
    if not pred:
        return []
    kind = pred.get("kind", "count")
    if kind == "count":
        return [bin_label(b) for b in count_bins(pred, data)]
    if kind == "majority":
        return list(s.get("options", []))
    if kind == "half":
        return pred.get("options") or ["Правда", "Неправда"]
    return pred.get("options", [])


def question_results(qi, data):
    s = data["steps"][qi]
    qid = s.get("id", "q%d" % qi)
    opts = list(s.get("options", ["Да", "Нет"]))
    ans = state["answers"].get(qid, {})
    counts = {o: 0 for o in opts}
    voters = {o: [] for o in opts}
    for key, a in ans.items():
        v = a.get("self")
        if v in counts:
            counts[v] += 1
            voters[v].append(key)
    total = sum(counts.values())
    ov = state["overrides"].get(qid)
    manual = False
    if ov:
        manual = True
        counts = {o: int(ov.get("counts", {}).get(o, 0)) for o in opts}
        total = sum(counts.values())
    pred = s.get("predict")
    correct = []
    target = None
    tcount = None
    if pred:
        kind = pred.get("kind", "count")
        target = pred.get("target", opts[0] if opts else None)
        tcount = counts.get(target, 0)
        if kind == "count":
            for b in count_bins(pred, data):
                if b[0] <= tcount <= b[1]:
                    correct = [bin_label(b)]
        elif kind == "majority":
            mx = max(counts.values()) if counts else 0
            if mx > 0:
                correct = [o for o in opts if counts[o] == mx]
        elif kind == "half":
            po = predict_options(s, data)
            correct = [po[0]] if tcount * 2 > total else [po[1]]
    pcounts = {o: 0 for o in predict_options(s, data)}
    winners = []
    for key, a in ans.items():
        p = a.get("predict")
        if p in pcounts:
            pcounts[p] += 1
        if p is not None and p in correct:
            winners.append(key)
    return {
        "qid": qid, "options": opts, "counts": counts, "voters": voters, "total": total,
        "predictOptions": predict_options(s, data), "predictCounts": pcounts,
        "correct": correct, "winners": winners, "target": target, "targetCount": tcount,
        "manual": manual,
    }


def couple_results(si, data):
    s = data["steps"][si]
    sid = s.get("id", "c%d" % si)
    g = state["guesses"].get(sid, {})
    counts = {c["id"]: 0 for c in data["couples"]}
    winners = []
    for key, cid in g.items():
        if cid in counts:
            counts[cid] += 1
        if cid == s.get("couple"):
            winners.append(key)
    return {"sid": sid, "counts": counts, "winners": winners, "total": len(g), "answer": s.get("couple")}


def scores(data, upto_step):
    """Points earned on every reveal at or before the current flat step."""
    flat = _content["flat"]
    pts = {k: 0 for k in state["players"]}
    for idx, st in enumerate(flat[: upto_step + 1]):
        if st["kind"] == "reveal":
            for k in question_results(st["ref"], data)["winners"]:
                pts[k] = pts.get(k, 0) + POINTS
        elif st["kind"] == "couple_reveal":
            for k in couple_results(st["ref"], data)["winners"]:
                pts[k] = pts.get(k, 0) + POINTS
    return pts


def stats_items(data):
    items = []
    for qi in stat_questions(data):
        s = data["steps"][qi]
        r = question_results(qi, data)
        st = s["stat"]
        opt = st.get("option", r["options"][0] if r["options"] else None)
        items.append({"label": st.get("label", s.get("text", "")), "count": r["counts"].get(opt, 0), "total": r["total"]})
    return items


# -------------------------------------------------------------------- view

def build_view(role, key):
    data = load_content()
    flat = _content["flat"]
    step_i = max(0, min(state["step"], len(flat) - 1))
    cur = dict(flat[step_i]) if flat else {"kind": "lobby"}
    now = time.time()
    players = []
    for k, p in state["players"].items():
        players.append({"key": k, "name": p["name"], "guest": p.get("guest"), "online": (now - seen.get(k, 0)) < 40, "joined": p.get("joined", 0)})
    players.sort(key=lambda p: p["joined"])
    view = {
        "v": state["v"], "cv": _content["mtime"], "session": state["session"], "step": step_i, "total": len(flat), "cur": cur,
        "players": players, "error": _content["error"] if role == "host" else None,
    }
    kind = cur.get("kind")
    ref = cur.get("ref")
    if kind == "ask":
        s = data["steps"][ref]
        qid = s.get("id", "q%d" % ref)
        ans = state["answers"].get(qid, {})
        view["answered"] = [k for k, a in ans.items() if "self" in a]
        view["predictOptions"] = predict_options(s, data)
        if key and key in ans:
            view["mine"] = ans[key]
    elif kind in ("reveal", "story"):
        view["results"] = question_results(ref, data)
        qid = data["steps"][ref].get("id", "q%d" % ref)
        if key and key in state["answers"].get(qid, {}):
            view["mine"] = state["answers"][qid][key]
    elif kind == "world":
        s = data["steps"][ref]
        sid = s.get("id", "c%d" % ref)
        g = state["guesses"].get(sid, {})
        view["answered"] = list(g.keys())
        if key and key in g:
            view["mine"] = g[key]
    elif kind == "couple_reveal":
        view["couple"] = couple_results(ref, data)
        s = data["steps"][ref]
        if key:
            view["mine"] = state["guesses"].get(s.get("id", "c%d" % ref), {}).get(key)
    elif kind == "stats":
        view["stats"] = stats_items(data)
        view["together"] = {"count": len(state["players"]), "total": guest_count(data)}
    if kind in ("leaderboard", "end", "reveal", "story", "couple_reveal", "stats", "person"):
        pts = scores(data, step_i)
        view["scores"] = pts
    if role == "phone" and key:
        view["me"] = key if key in state["players"] else None
    return view


# ------------------------------------------------------------------ network

def lan_ips():
    ips = []
    if sys.platform == "darwin":
        for iface in ("en0", "en1", "en2", "bridge100"):
            try:
                out = subprocess.run(["ipconfig", "getifaddr", iface], capture_output=True, text=True, timeout=2).stdout.strip()
                if out and out not in ips:
                    ips.append(out)
            except Exception:
                pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127.") and ip not in ips:
            ips.append(ip)
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:
        pass

    def rank(ip):
        if ip.startswith("192.168.") or ip.startswith("172.20.10."):
            return 0
        if ip.startswith("10."):
            return 1
        if re.match(r"^172\.(1[6-9]|2\d|3[01])\.", ip):
            return 1
        return 2
    ips.sort(key=rank)
    return ips


def join_url():
    ips = lan_ips()
    ip = ips[0] if ips else "127.0.0.1"
    return "http://%s:%d/" % (ip, PORT), ips


# ------------------------------------------------------------------ portraits
# Portraits generated in ChatGPT can simply be dropped into the folder
# "Портреты" next to the game folder, named like the couple: "Саня и Влад.png".

PORTRAIT_DIRS = [os.path.join(os.path.dirname(ROOT), "Портреты"), os.path.join(ROOT, "media", "portraits")]
IMG_EXT = (".jpg", ".jpeg", ".png", ".webp", ".gif")


def _norm(s):
    s = unicodedata.normalize("NFC", s).lower().replace("ё", "е")
    return re.sub(r"[^\w]+", "", s, flags=re.UNICODE)


def find_portrait(cid):
    data = load_content()
    couple = next((c for c in data["couples"] if c.get("id") == cid), None)
    guests = {g["id"]: g for g in data["guests"] + data.get("extras", [])}
    names = [_norm(guests.get(m, {}).get("name", m)) for m in (couple or {}).get("members", [])]
    want = {_norm(cid)}
    if couple:
        want.add(_norm(couple.get("name", "")))
    for d in PORTRAIT_DIRS:
        try:
            files = sorted(os.listdir(d))
        except OSError:
            continue
        for f in files:
            stem, ext = os.path.splitext(f)
            if ext.lower() not in IMG_EXT or f.startswith("."):
                continue
            n = _norm(stem)
            if n in want or (names and all(x and x in n for x in names)):
                return os.path.join(d, f)
    return None


# ------------------------------------------------------------------ handler

def slug(name):
    s = re.sub(r"[^\w]+", "-", name.strip().lower(), flags=re.UNICODE).strip("-")
    return "x-" + (s or uuid.uuid4().hex[:6])


class Handler(BaseHTTPRequestHandler):
    server_version = "LifeIsBeautiful/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    # ---- helpers
    def is_local(self):
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > 100000:
            return {}
        try:
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception:
            return {}

    def send_file(self, path, cache=False):
        if not os.path.isfile(path):
            self.send_error(404)
            return
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        with open(path, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=3600" if cache else "no-cache")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def safe_join(self, base, rel):
        p = os.path.normpath(os.path.join(base, unquote(rel)))
        if not (p == base or p.startswith(base + os.sep)):
            return None
        return p

    # ---- GET
    def do_GET(self):
        u = urlparse(self.path)
        path = u.path
        q = parse_qs(u.query)
        if path in ("/", "/play", "/play.html"):
            return self.send_file(os.path.join(STATIC_DIR, "play.html"))
        if path in ("/host", "/host.html"):
            return self.send_file(os.path.join(STATIC_DIR, "host.html"))
        if path == "/content.json":
            load_content()
            return self.send_file(CONTENT_FILE)
        if path.startswith("/static/"):
            p = self.safe_join(STATIC_DIR, path[len("/static/"):])
            return self.send_file(p, cache=path.endswith(".woff2")) if p else self.send_error(404)
        if path.startswith("/media/"):
            p = self.safe_join(MEDIA_DIR, path[len("/media/"):])
            return self.send_file(p, cache=True) if p else self.send_error(404)
        if path.startswith("/portrait/"):
            p = find_portrait(unquote(path[len("/portrait/"):]))
            return self.send_file(p, cache=False) if p else self.send_error(404)
        if path == "/api/info":
            url, ips = join_url()
            return self.send_json({"url": url, "ips": ips, "port": PORT, "local": self.is_local()})
        if path == "/api/state":
            role = (q.get("role") or ["phone"])[0]
            key = (q.get("key") or [None])[0]
            since = int((q.get("since") or ["0"])[0] or 0)
            wait = min(float((q.get("wait") or ["25"])[0] or 25), 30)
            if key:
                seen[key] = time.time()
            deadline = time.time() + wait
            with LOCK:
                load_content()
                while state["v"] <= since:
                    left = deadline - time.time()
                    if left <= 0:
                        break
                    LOCK.wait(timeout=min(left, 5))
                    load_content()
                view = build_view(role, key)
            if key:
                seen[key] = time.time()
            return self.send_json(view)
        self.send_error(404)

    # ---- POST
    def do_POST(self):
        u = urlparse(self.path)
        path = u.path
        body = self.read_json()
        data = load_content()
        flat = _content["flat"]

        if path == "/api/join":
            name = (body.get("name") or "").strip()[:40]
            gid = body.get("guest")
            guest = next((g for g in data["guests"] if g.get("id") == gid), None)
            if guest:
                key = guest["id"]
                name = guest.get("name", name)
            elif name:
                key = slug(name)
            else:
                return self.send_json({"error": "Нужно имя"}, 400)
            with LOCK:
                if key not in state["players"]:
                    state["players"][key] = {"name": name, "guest": guest["id"] if guest else None, "joined": time.time()}
                    print("  + %s подключился(ась)" % name)
                seen[key] = time.time()
                bump()
            return self.send_json({"key": key, "name": name})

        if path == "/api/answer":
            key = body.get("key")
            with LOCK:
                if key not in state["players"]:
                    return self.send_json({"error": "unknown_player"}, 409)
                cur = flat[max(0, min(state["step"], len(flat) - 1))]
                if cur["kind"] == "ask":
                    s = data["steps"][cur["ref"]]
                    qid = s.get("id", "q%d" % cur["ref"])
                    if body.get("qid") != qid:
                        return self.send_json({"error": "closed"}, 409)
                    field = body.get("field")
                    value = body.get("value")
                    allowed = s.get("options", ["Да", "Нет"]) if field == "self" else predict_options(s, data) if field == "predict" else []
                    if value not in allowed:
                        return self.send_json({"error": "bad_value"}, 400)
                    state["answers"].setdefault(qid, {}).setdefault(key, {})[field] = value
                    bump()
                    return self.send_json({"ok": True})
                if cur["kind"] == "world":
                    s = data["steps"][cur["ref"]]
                    sid = s.get("id", "c%d" % cur["ref"])
                    if body.get("qid") != sid:
                        return self.send_json({"error": "closed"}, 409)
                    value = body.get("value")
                    if value not in [c["id"] for c in data["couples"]]:
                        return self.send_json({"error": "bad_value"}, 400)
                    state["guesses"].setdefault(sid, {})[key] = value
                    bump()
                    return self.send_json({"ok": True})
                return self.send_json({"error": "closed"}, 409)

        if path == "/api/control":
            if not self.is_local():
                return self.send_json({"error": "Управлять игрой можно только с ноутбука"}, 403)
            action = body.get("action")
            with LOCK:
                if action == "next":
                    state["step"] = min(state["step"] + 1, len(flat) - 1)
                elif action == "prev":
                    state["step"] = max(state["step"] - 1, 0)
                elif action == "goto":
                    state["step"] = max(0, min(int(body.get("step", 0)), len(flat) - 1))
                elif action == "override":
                    qid = body.get("qid")
                    if body.get("counts") is None:
                        state["overrides"].pop(qid, None)
                    else:
                        state["overrides"][qid] = {"counts": body.get("counts")}
                elif action == "reset_question":
                    qid = body.get("qid")
                    state["answers"].pop(qid, None)
                    state["guesses"].pop(qid, None)
                    state["overrides"].pop(qid, None)
                elif action == "kick":
                    state["players"].pop(body.get("key"), None)
                elif action == "reset_all":
                    state.update({"step": 0, "players": {}, "answers": {}, "guesses": {}, "overrides": {}, "session": uuid.uuid4().hex[:8]})
                    seen.clear()
                else:
                    return self.send_json({"error": "unknown action"}, 400)
                bump()
                return self.send_json({"ok": True, "step": state["step"]})

        self.send_error(404)


def main():
    if "--reset" in sys.argv:
        try:
            os.remove(STATE_FILE)
            print("  ✓ Прогресс игры сброшен")
        except FileNotFoundError:
            pass
    load_content(force=True)
    load_state()
    try:
        httpd = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    except OSError as e:
        print("\n  ✗ Порт %d занят — игра уже запущена в другом окне? (%s)\n" % (PORT, e))
        sys.exit(1)
    httpd.daemon_threads = True
    url, ips = join_url()
    line = "─" * 58
    print("\n" + line)
    print("  LIFE IS BEAUTIFUL — игра запущена")
    print(line)
    print("  Большой экран:   http://localhost:%d/host" % PORT)
    print("  Гости:           %s   (QR на экране)" % url)
    if len(ips) > 1:
        print("  Другие адреса:   " + ", ".join(ips[1:]))
    if _content["error"]:
        print("  ⚠ " + _content["error"])
    print("  Остановить: закрыть это окно или Ctrl+C")
    print(line + "\n")
    if "--no-open" not in sys.argv:
        try:
            if sys.platform == "darwin":
                subprocess.Popen(["open", "http://localhost:%d/host" % PORT])
            else:
                webbrowser.open("http://localhost:%d/host" % PORT)
        except Exception:
            pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Игра остановлена. Прогресс сохранён.")


if __name__ == "__main__":
    main()
