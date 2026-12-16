"""Personal workout journal with isolated, administrator-provisioned accounts."""

import argparse
from collections import defaultdict, deque
import contextlib
from datetime import date, datetime
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
from urllib.parse import urlsplit

import accounts


PROJECT = Path(__file__).resolve().parent.parent
STATIC = PROJECT / "dist"
ASSETS = Path(__file__).resolve().parent
PREFIX = "/fitness/"
ENDPOINT = "/api/fitness/state"
SESSION = PREFIX + "session"
LOGIN = PREFIX + "login"
LOGOUT = PREFIX + "logout"
MAX_BYTES = 12 * 1024 * 1024
PUBLIC_FILES = {"sw.js", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png",
                "login.js", "login.css", "theme.css"}
PRIVATE_FILES = {"index.html", "style.css", "training.css", "importer.css", "app.js", "store.js",
                 "training.js", "importer.js", "templates.js", "sets.js", "workout.js", "progress.js", "planner.js"}


def connect(path):
    db = sqlite3.connect(path, timeout=20)
    db.execute("PRAGMA foreign_keys=ON")
    return db


def initialize(path):
    with contextlib.closing(connect(path)) as db, db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE IF NOT EXISTS profiles (owner TEXT PRIMARY KEY, version INTEGER NOT NULL, payload TEXT NOT NULL)")
        accounts.initialize(db)


def actions(value):
    return isinstance(value, list) and all(isinstance(name, str) and name.strip() for name in value)


def valid_weight(value):
    return type(value) in (int, float) and 0 <= value < float("inf")


def valid_day(value):
    """Require a real calendar date in exactly the format used by the mobile store."""
    try:
        return isinstance(value, str) and date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def valid_part(part):
    # A bodyweight / unspecified load is explicit JSON null. Missing kg cannot
    # round-trip through the mobile store. Apply the same rules to both parts.
    return (isinstance(part, dict) and "kg" in part and
            (part["kg"] is None or valid_weight(part["kg"])) and
            type(part.get("reps")) is int and 1 <= part["reps"] <= 2**53 - 1)


def valid_rest(value):
    return type(value) is int and 0 <= value <= 3600


def valid_goal_row(row):
    return isinstance(row, list) and all(goal is None or (
        isinstance(goal, dict) and goal.keys() <= {"exercise", "phase", "target", "note", "kg", "restSeconds"} and
        valid_weight(goal.get("kg", 0)) and valid_rest(goal.get("restSeconds", 0)) and
        isinstance(goal.get("exercise"), str) and goal["exercise"].strip() and
        goal.get("phase") in ("warmup", "formal") and isinstance(goal.get("target"), str) and
        isinstance(goal.get("note", ""), str)) for goal in row)


def reorder_targets(goals, names):
    if len(goals) == len(names) and all(g is None or g["exercise"] == n for g, n in zip(goals, names)):
        return goals
    slots = defaultdict(deque)
    for goal in goals:
        if goal:
            slots[goal["exercise"]].append(goal)
    return [slots[n].popleft() if slots[n] else None for n in names]


def store_schedules(data, previous, legacy):
    # Old clients may omit new fields, or echo stale target rows after editing a plan.
    if legacy:
        for key in ("dayPlans", "templates", "dayTargets", "weekTargets"):
            if key not in data and key in previous:
                data[key] = previous[key]
    for key, plans in (("dayTargets", data.get("dayPlans", {})),
                       ("weekTargets", {str(i): names for i, names in enumerate(data["plan"])})):
        if key in data:
            aligned = {k: reorder_targets(goals, plans[k]) for k, goals in data[key].items() if k in plans}
            data[key] = {k: row for k, row in aligned.items() if any(row)}
    for key, item in data.get("templates", {}).items():
        old = previous.get("templates", {}).get(key, {})
        if legacy and "targets" not in item and old.get("kind") == item["kind"] and "targets" in old:
            item["targets"] = old["targets"]
        if "targets" in item:
            rows = [reorder_targets(goals, names) for goals, names in zip(item["targets"], item["days"])]
            if any(any(row) for row in rows):
                item["targets"] = rows
            else:
                del item["targets"]


def valid_schedules(data):
    dated = data.get("dayPlans", {})
    templates = data.get("templates", {})
    if not isinstance(dated, dict) or not isinstance(templates, dict):
        return False
    for key, names in dated.items():
        if not valid_day(key) or not actions(names):
            return False
    for key, item in templates.items():
        if key in ("constructor", "__proto__", "prototype") or not re.fullmatch(r"[a-zA-Z0-9_-]{1,90}", key) or not isinstance(item, dict):
            return False
        kind, name, days = item.get("kind"), item.get("name"), item.get("days")
        if kind not in ("day", "week") or not isinstance(name, str) or not name.strip() or len(name) > 80:
            return False
        if not isinstance(days, list) or len(days) != (1 if kind == "day" else 7) or not all(actions(day) for day in days):
            return False
        if "targets" in item:
            rows = item["targets"]
            if not isinstance(rows, list) or len(rows) != len(days) or not all(valid_goal_row(row) for row in rows):
                return False
    for key in ("dayTargets", "weekTargets"):
        rows = data.get(key, {})
        if not isinstance(rows, dict) or not all(valid_goal_row(row) for row in rows.values()):
            return False
        if key == "weekTargets" and not all(re.fullmatch(r"[0-6]", day) for day in rows):
            return False
        if key == "dayTargets" and not all(valid_day(day) for day in rows):
            return False
    return True


def target_rows(data):
    for field in ("dayTargets", "weekTargets"):
        for key, row in data.get(field, {}).items():
            yield (field, key), row
    for key, template in data.get("templates", {}).items():
        for i, row in enumerate(template.get("targets", [])):
            yield ("template", key, i), row


def legacy_targets(data):
    # Older caches strictly validate the list of fields allowed on each goal.
    for _, row in target_rows(data):
        for goal in row:
            if goal:
                goal.pop("kg", None)
                goal.pop("restSeconds", None)


def retain_workout_fields(data, previous):
    for key in ("preferences", "workouts", "measurements"):
        if key not in data and key in previous:
            data[key] = previous[key]
    # The previous import editor reconstructs a set from its id, kg and reps.
    # Keep the other half only for surviving ids. Never resurrect deleted sets.
    segments = {s["id"]: s for s in previous.get("segments", [])}
    for segment in data["segments"]:
        old = segments.get(segment["id"])
        if not old or old["day"] != segment["day"]:
            continue
        if "workoutId" in old:
            segment.setdefault("workoutId", old["workoutId"])
        entries = {s["id"]: s for s in old["sets"]}
        for entry in segment["sets"]:
            prior = entries.get(entry["id"])
            if prior and "second" in prior:
                entry.setdefault("second", prior["second"])
    rows = dict(target_rows(previous))
    for key, row in target_rows(data):
        matched = reorder_targets(rows.get(key, []), [g["exercise"] if g else "" for g in row])
        for goal, old in zip(row, matched):
            if goal and old and goal["phase"] == old["phase"]:
                for field in ("kg", "restSeconds"):
                    if field in old:
                        goal.setdefault(field, old[field])


def valid_workouts(data):
    prefs, workouts, measures = (data.get(k, {}) for k in ("preferences", "workouts", "measurements"))
    if not all(isinstance(item, dict) for item in (prefs, workouts, measures)) or not valid_rest(prefs.get("restSeconds", 90)):
        return False
    try:
        for key, record in workouts.items():
            if not key or not isinstance(record, dict) or not valid_day(record["day"]):
                return False
            start = datetime.fromisoformat(record["startedAt"].replace("Z", "+00:00"))
            if record["endedAt"] is not None and datetime.fromisoformat(record["endedAt"].replace("Z", "+00:00")) < start:
                return False
        for day, values in measures.items():
            if not valid_day(day) or not isinstance(values, dict):
                return False
            if not values.keys() <= {"weight", "fat", "chest", "arm", "waist"}:
                return False
            if not all(valid_weight(n) and n > 0 for n in values.values()) or values.get("fat", 0) > 100:
                return False
    except (KeyError, AttributeError, TypeError, ValueError):
        return False
    return True


def valid_data(data):
    """Reject malformed envelopes and cross-profile records before persisting."""
    if not isinstance(data, dict) or not valid_schedules(data) or not valid_workouts(data):
        return False
    p = data.get("profile")
    if not isinstance(p, dict) or not isinstance(p.get("id"), str) or not p["id"] or not isinstance(p.get("name"), str):
        return False
    plan, catalog, segments = (data.get(k) for k in ("plan", "exercises", "segments"))
    if not isinstance(plan, list) or len(plan) != 7 or not all(isinstance(day, list) and all(isinstance(x, str) for x in day) for day in plan):
        return False
    if not isinstance(catalog, list) or not all(isinstance(x, str) for x in catalog) or not isinstance(segments, list):
        return False
    if not all(isinstance(data.get(k), dict) for k in ("picks", "imports")):
        return False
    ids = set()
    for segment in segments:
        if not isinstance(segment, dict) or segment.get("profileId") != p["id"] or segment.get("kind") not in ("formal", "rehab"):
            return False
        sid = segment.get("id")
        exercise = segment.get("exercise")
        if not isinstance(sid, str) or not sid or sid in ids or not valid_day(segment.get("day")):
            return False
        if not isinstance(exercise, str) or not re.search(r"[^\s\ufeff]", exercise):
            return False
        ids.add(sid)
        if "workoutId" in segment and (not isinstance(segment["workoutId"], str) or not segment["workoutId"]):
            return False
        sets = segment.get("sets")
        if not isinstance(sets, list):
            return False
        set_ids = set()
        for entry in sets:
            if not valid_part(entry):
                return False
            eid = entry.get("id")
            if not isinstance(eid, str) or not eid or eid in set_ids:
                return False
            if "second" in entry:
                part = entry["second"]
                if not valid_part(part):
                    return False
                if not isinstance(part.get("exercise", ""), str) or len(part.get("exercise", "")) > 128:
                    return False
            set_ids.add(eid)
    return True


class Handler(BaseHTTPRequestHandler):
    def route(self):
        return urlsplit(getattr(self, "path", "/")).path

    def log_request(self, code="-", size="-"):
        path = self.route()
        label = path if path in (ENDPOINT, SESSION, LOGIN, LOGOUT, PREFIX) else "/assets"
        self.log_message("%s %s %s", self.command, label, code)

    def same_origin(self, writing=False):
        origin = self.headers.get("Origin")
        expected = self.server.public_origin or "https://" + self.headers.get("Host", "")
        site = self.headers.get("Sec-Fetch-Site")
        return (origin == expected or (origin is None and not writing)) and site in (None, "same-origin", "none")

    def token(self):
        if self.headers.get("Authorization"):
            return None
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except CookieError:
            return None
        item = cookie.get(accounts.COOKIE)
        return item.value if item else None

    def client_bucket(self):
        peer = ipaddress.ip_address(self.client_address[0])
        if peer.is_loopback:
            forwarded = self.headers.get("X-Forwarded-For", "").rsplit(",",1)[-1].strip()
            try:
                peer = ipaddress.ip_address(forwarded)
            except ValueError:
                pass
        return str(ipaddress.ip_network((peer, 64), strict=False)) if peer.version == 6 else str(peer)

    def send_content(self, status, content, kind, extra=None, static=False):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache" if static else "no-store, private")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        if not static:
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.send_header("Vary", "Cookie, Origin")
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)

    def json(self, status, obj, extra=None):
        self.send_content(status, json.dumps(obj,ensure_ascii=False, allow_nan=False).encode(), "application/json; charset=utf-8", extra)

    def access(self, db, require_account=False):
        name = accounts.owner(db,self.token())
        hint = self.headers.get("X-Fitness-Account")
        if not name or ((hint is not None or require_account) and hint != name):
            self.json(401, {"error":"请先登录当前账号"})
            return None
        return name

    def body_json(self, limit):
        if self.headers.get_content_type() != "application/json":
            raise ValueError()
        size = int(self.headers.get("Content-Length", "-1"))
        if size < 1 or size > limit:
            raise ValueError()
        obj = json.loads(self.rfile.read(size))
        if not isinstance(obj,dict):
            raise ValueError()
        return obj

    def do_GET(self):
        route = self.route()
        if route in (SESSION,ENDPOINT):
            if not self.same_origin():
                return self.json(403,{"error":"请在训练手记页面操作"})
            with contextlib.closing(connect(self.server.db_path)) as db, db:
                db.execute("BEGIN")
                name = self.access(db)
                if not name:
                    return
                if route == SESSION:
                    result = {"username":name}
                else:
                    row = db.execute("SELECT version,payload FROM profiles WHERE owner=?", (name,)).fetchone()
                    result = {"version":row[0],"data":json.loads(row[1])} if row else {"version":0,"data":None}
                    if row and self.headers.get("X-Fitness-Workouts") != "1":
                        legacy_targets(result["data"])
            return self.json(200,result)
        if route == "/fitness":
            return self.send_content(308,b"","text/plain",{"Location":PREFIX})
        if route == PREFIX + "qr.png":
            qr = ASSETS / "entry-qr.png"
            if qr.is_file():
                return self.send_content(200,qr.read_bytes(),"image/png",static=True)
            return self.json(404,{"error":"入口二维码暂不可用"})
        if route == PREFIX + "android/training-journal.apk":
            apk = PROJECT / "downloads" / "training-journal.apk"
            if not apk.is_file():
                return self.json(404, {"error": "安卓安装包暂不可用"})
            return self.send_content(200, apk.read_bytes(), "application/vnd.android.package-archive",
                                     {"Content-Disposition": 'attachment; filename="training-journal.apk"'}, static=True)
        # Only named client artifacts may be served, regardless of files in the checkout.
        name = (route[len(PREFIX):] if route.startswith(PREFIX) else route.removeprefix("/")) or "index.html"
        private = name in PRIVATE_FILES
        if not (private or name in PUBLIC_FILES) or not (STATIC / name).is_file():
            return self.json(404,{"error":"找不到页面"})
        if private:
            with contextlib.closing(connect(self.server.db_path)) as db:
                authorized = accounts.owner(db,self.token())
            if not authorized:
                if name == "index.html":
                    return self.login_page()
                return self.json(401,{"error":"请先登录当前账号"})
        path = STATIC / name
        kind = {".js":"text/javascript",".webmanifest":"application/manifest+json"}.get(path.suffix) or mimetypes.guess_type(name)[0] or "application/octet-stream"
        self.send_content(200,path.read_bytes(),kind,{"X-Fitness-Asset":"workout-v1.2.1"},static=not private)

    def login_page(self):
        nonce=secrets.token_urlsafe(24)
        gate=(ASSETS / "account-login.html").read_text(encoding="utf-8").replace("{{nonce}}",nonce)
        policy=("default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; "
                f"script-src 'self' 'nonce-{nonce}'; style-src 'self' 'nonce-{nonce}'; "
                "img-src 'self'; manifest-src 'self'; connect-src 'self'")
        self.send_content(200,gate.encode(),"text/html; charset=utf-8",
                          {"Content-Security-Policy":policy,"X-Fitness-Asset":"account-login-v1"})

    do_HEAD = do_GET

    def do_OPTIONS(self):
        ok = self.route() in (LOGIN,LOGOUT,ENDPOINT,SESSION) and self.same_origin()
        self.send_content(204 if ok else 403,b"","text/plain")

    def do_POST(self):
        route = self.route()
        if route not in (LOGIN,LOGOUT):
            return self.json(404,{"error":"找不到接口"})
        if not self.same_origin(writing=True):
            return self.json(403,{"error":"请在训练手记页面操作"})
        try:
            payload = self.body_json(4096)
        except (ValueError,RecursionError):
            return self.json(400,{"error":"请求格式无效"})
        with contextlib.closing(connect(self.server.db_path)) as db:
            if route == LOGIN:
                result, retry = accounts.login(db,payload.get("username"),payload.get("password"),self.client_bucket(),self.token())
                if retry:
                    return self.json(429,{"error":"尝试过于频繁，请稍后再试"},{"Retry-After":str(retry)})
                if not result:
                    return self.json(401,{"error":"账号或密码不正确"})
                name,token = result
                lifetime = accounts.LIFETIME
                response = {"username":name}
            else:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    if not self.access(db):
                        return
                    accounts.revoke(db,self.token())
                token,lifetime,response = "",0,{"ok":True}
        cookie = f"{accounts.COOKIE}={token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age={lifetime}"
        self.json(200,response,{"Set-Cookie":cookie})

    def do_PUT(self):
        if self.route() != ENDPOINT:
            return self.json(404,{"error":"找不到接口"})
        if not self.same_origin(writing=True):
            return self.json(403,{"error":"请在训练手记页面操作"})
        with contextlib.closing(connect(self.server.db_path)) as db:
            if not self.access(db,require_account=True):
                return
            try:
                obj = self.body_json(MAX_BYTES)
                version,data = obj["baseVersion"],obj["data"]
                if type(version) is not int or version < 0 or not valid_data(data):
                    raise ValueError()
            except (KeyError,TypeError,ValueError,RecursionError):
                return self.json(400,{"error":"训练数据格式无效"})
            # Serialize account authorization with logout and the compare-and-swap write.
            with db:
                db.execute("BEGIN IMMEDIATE")
                name = self.access(db,require_account=True)
                if not name:
                    return
                row = db.execute("SELECT version,payload FROM profiles WHERE owner=?", (name,)).fetchone()
                current = row[0] if row else 0
                previous = json.loads(row[1]) if row else {}
                try:
                    store_schedules(data, previous, self.headers.get("X-Fitness-Targets") != "1")
                    if self.headers.get("X-Fitness-Workouts") != "1":
                        retain_workout_fields(data, previous)
                    encoded = json.dumps(data,ensure_ascii=False,separators=(",",":"),sort_keys=True,allow_nan=False)
                    encoded.encode("utf-8")
                except (TypeError,ValueError,RecursionError):
                    return self.json(400,{"error":"训练数据格式无效"})
                if row and row[1] == encoded:
                    result = (200,{"version":current})
                elif current != version:
                    result = (409,{"error":"另一台设备已更新","version":current})
                elif row and previous["profile"]["id"] != data["profile"]["id"]:
                    result = (400,{"error":"资料归属不匹配"})
                else:
                    db.execute("INSERT OR REPLACE INTO profiles VALUES(?,?,?)",(name,current+1,encoded))
                    result = (200,{"version":current+1})
        self.json(*result)


def backup(database, target):
    if not database.is_file() or target.exists():
        raise ValueError("源数据库必须存在，备份目标必须是新文件")
    fd = os.open(target,os.O_CREAT | os.O_EXCL | os.O_WRONLY,0o600)
    os.close(fd)
    try:
        with contextlib.closing(sqlite3.connect(database.resolve().as_uri()+"?mode=ro",uri=True)) as src, contextlib.closing(sqlite3.connect(target)) as dest:
            src.backup(dest)
            # Restoring a records backup may not resurrect a revoked session.
            tables = {row[0] for row in dest.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            with dest:
                dest.execute("PRAGMA secure_delete=ON")
                for table in ("fitness_sessions","fitness_login_windows"):
                    if table in tables:
                        dest.execute("DELETE FROM " + table)
    except Exception:
        target.unlink(missing_ok=True)
        raise


def cli():
    parser = argparse.ArgumentParser(description="训练手记账号与同步服务")
    parser.add_argument("--host",default="127.0.0.1")
    parser.add_argument("--port",type=int,default=8765)
    parser.add_argument("--database",type=Path,default=Path.home()/".fitness-journal"/"records.sqlite3")
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--backup",metavar="FILE",type=Path,help="在线备份账号与训练记录")
    action.add_argument("--provision-accounts",action="store_true",help="从标准输入读取十组固定账号凭据并迁移原个人训练记录")
    args = parser.parse_args()
    if args.backup:
        try:
            backup(args.database,args.backup)
        except (OSError,ValueError,sqlite3.Error) as e:
            parser.error(str(e))
        return
    args.database.parent.mkdir(parents=True,exist_ok=True)
    initialize(args.database)
    if args.provision_accounts:
        try:
            raw = sys.stdin.buffer.read(65537)
            if len(raw)>65536:
                raise ValueError("凭据文件过大")
            try:
                input_data=json.loads(raw)
            except (ValueError,RecursionError):
                raise ValueError("标准输入必须为有效的凭据 JSON") from None
            with contextlib.closing(connect(args.database)) as db:
                accounts.provision(db,input_data)
        except (ValueError,OSError,sqlite3.Error) as e:
            parser.error(str(e))
        print("Account provisioning complete.")
        return
    server = ThreadingHTTPServer((args.host,args.port),Handler)
    server.db_path=args.database
    server.public_origin=os.environ.get("FITNESS_PUBLIC_ORIGIN","").rstrip("/")
    print(f"Training journal listening on {server.server_address}",flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    cli()
