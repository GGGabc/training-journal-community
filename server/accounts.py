"""Fixed account provisioning, password verification and revocable browser sessions."""

import hashlib
import hmac
import re
import secrets
import time


NAMES = tuple(f"sample{i:02d}" for i in range(1, 11))
COOKIE = "__Host-FitnessSession"
LIFETIME = 30 * 24 * 60 * 60
HASH_ROUNDS = 600_000
WINDOW = 600
USER_TRIES = 8
CLIENT_TRIES = 60
DUMMY_SALT = secrets.token_bytes(16)
DUMMY_HASH = secrets.token_bytes(32)


def initialize(db):
    allowed = ",".join(f"'{name}'" for name in NAMES)
    db.execute(f"CREATE TABLE IF NOT EXISTS fitness_accounts (username TEXT PRIMARY KEY CHECK(username IN ({allowed})), salt BLOB NOT NULL, digest BLOB NOT NULL, rounds INTEGER NOT NULL)")
    db.execute("CREATE TABLE IF NOT EXISTS fitness_sessions (digest BLOB PRIMARY KEY, username TEXT NOT NULL REFERENCES fitness_accounts(username), expires INTEGER NOT NULL)")
    db.execute("CREATE TABLE IF NOT EXISTS fitness_login_windows (bucket TEXT PRIMARY KEY, ends INTEGER NOT NULL, attempts INTEGER NOT NULL)")


def password_hash(password, salt, rounds=HASH_ROUNDS):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, rounds)


def provision(db, credentials):
    rows = credentials.get("accounts") if isinstance(credentials, dict) else None
    if not isinstance(rows, list) or len(rows) != 10 or not all(isinstance(row, dict) for row in rows):
        raise ValueError("需要完整的十组账号凭据")
    entries = {}
    for row in rows:
        name, password = row.get("username"), row.get("password")
        if name not in NAMES or name in entries or not isinstance(password, str) or not 16 <= len(password) <= 128:
            raise ValueError("账号须为 sample01 至 sample10，密码长度须为 16 至 128 个字符")
        if password in entries.values():
            raise ValueError("每个账号需要独立密码")
        entries[name] = password
    with db:
        db.execute("BEGIN IMMEDIATE")
        existing = {r[0]:r[1:] for r in db.execute("SELECT username,salt,digest,rounds FROM fitness_accounts")}
        if existing and set(existing) != set(NAMES):
            raise ValueError("已有账号清单不完整，未变更数据")
        if existing:
            for name, (salt, digest, rounds) in existing.items():
                if not hmac.compare_digest(password_hash(entries[name], salt, rounds), digest):
                    raise ValueError("与已初始化的凭据不一致，未变更数据")
        else:
            for name in NAMES:
                salt = secrets.token_bytes(16)
                db.execute("INSERT INTO fitness_accounts VALUES(?,?,?,?)",
                           (name, salt, password_hash(entries[name], salt), HASH_ROUNDS))
        if db.execute("SELECT 1 FROM profiles WHERE owner='personal'").fetchone():
            if db.execute("SELECT 1 FROM profiles WHERE owner='sample01'").fetchone():
                raise ValueError("原个人记录与 sample01 均已有资料，未覆盖任何数据")
            db.execute("UPDATE profiles SET owner='sample01' WHERE owner='personal'")


def token_digest(token):
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        return None
    return hashlib.sha256(token.encode("ascii")).digest()


def owner(db, token):
    digest = token_digest(token)
    if not digest:
        return None
    row = db.execute("SELECT username FROM fitness_sessions WHERE digest=? AND expires>?",
                     (digest,int(time.time()))).fetchone()
    return row[0] if row else None


def revoke(db, token):
    digest = token_digest(token)
    if digest:
        db.execute("DELETE FROM fitness_sessions WHERE digest=?", (digest,))


def bucket(scope, value):
    return scope + ":" + hashlib.sha256(value.encode("utf-8",errors="surrogatepass")).hexdigest()


def login(db, name, password, client, old_token):
    # Debit before hashing, so concurrent attempts cannot bypass the limit.
    now = int(time.time())
    name = name.strip().lower() if isinstance(name, str) else ""
    key = bucket("user", name)
    source = bucket("client", client)
    with db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM fitness_login_windows WHERE ends <= ?", (now,))
        for label, maximum in ((source,CLIENT_TRIES),(key,USER_TRIES)):
            row = db.execute("SELECT ends,attempts FROM fitness_login_windows WHERE bucket=?", (label,)).fetchone()
            if row and row[1] >= maximum:
                return None, max(1,row[0] - now)
        for label in (source,key):
            db.execute("INSERT INTO fitness_login_windows VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1", (label,now+WINDOW))
        lookup = name if name in NAMES else ""
        record = db.execute("SELECT salt,digest,rounds FROM fitness_accounts WHERE username=?", (lookup,)).fetchone()
    salt, expected, rounds = record or (DUMMY_SALT,DUMMY_HASH,HASH_ROUNDS)
    valid_input = isinstance(password,str) and 1 <= len(password) <= 128
    try:
        calculated = password_hash(password if valid_input else "", salt, rounds)
    except UnicodeEncodeError:
        valid_input = False
        calculated = password_hash("",salt,rounds)
    if not hmac.compare_digest(calculated,expected) or not record or not valid_input:
        return None, 0
    with db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM fitness_login_windows WHERE bucket=?", (key,))
        db.execute("UPDATE fitness_login_windows SET attempts=MAX(0,attempts-1) WHERE bucket=?", (source,))
        db.execute("DELETE FROM fitness_sessions WHERE expires <= ?", (now,))
        revoke(db,old_token)
        token = secrets.token_urlsafe(32)
        db.execute("INSERT INTO fitness_sessions VALUES(?,?,?)", (token_digest(token),name,now+LIFETIME))
    return (name,token), 0
