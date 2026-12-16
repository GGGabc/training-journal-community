"""Real local HTTP, SQLite and CLI regression tests using temporary credentials only."""
import contextlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import unittest

import accounts


ROOT = Path(__file__).resolve().parent
ORIGIN = "https://training.example.test"
STATE = "/api/fitness/state"


class AccountsService(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dbpath = Path(cls.tmp.name) / "records.sqlite3"
        cls.cred = {name:secrets.token_urlsafe(24) for name in accounts.NAMES}
        cls.old = {"profile":{"id":"keep-legacy-id","name":"原个人资料"},"exercises":[],"segments":[],
                   "plan":[["原计划"],[],[],[],[],[],[]],"picks":{},"imports":{}}
        with contextlib.closing(sqlite3.connect(cls.dbpath)) as db, db:
            db.execute("CREATE TABLE profiles(owner TEXT PRIMARY KEY,version INTEGER,payload TEXT)")
            db.execute("INSERT INTO profiles VALUES(?,?,?)",("personal",7,json.dumps(cls.old)))
        cls.cmd = [sys.executable,"-B",str(ROOT/"serve.py"),"--database",str(cls.dbpath)]
        cls.secret = secrets.token_urlsafe(30)
        cls.provision(cls.cred,check=True)
        cls.start()

    @classmethod
    def provision(cls, creds, check=False):
        data = json.dumps({"accounts":[{"username":n,"password":p} for n,p in creds.items()]})
        return subprocess.run(cls.cmd+["--provision-accounts"],input=data.encode(),capture_output=True,check=check)

    @classmethod
    def start(cls):
        cls.logfile = tempfile.TemporaryFile()
        cls.srv = subprocess.Popen(cls.cmd+["--port","0"],stdout=subprocess.PIPE,stderr=cls.logfile,
                   env={**os.environ,"FITNESS_DEVICE_KEY":cls.secret,"FITNESS_PUBLIC_ORIGIN":ORIGIN})
        line = cls.srv.stdout.readline()
        cls.port = int(re.search(rb", (\d+)\)",line).group(1))

    @classmethod
    def stop(cls):
        cls.srv.terminate()
        cls.srv.communicate(timeout=5)
        cls.logfile.seek(0)
        logs = cls.logfile.read()
        cls.logfile.close()
        if any(p.encode() in logs for p in [*cls.cred.values(),cls.secret]):
            raise AssertionError("Credentials in logs")

    @classmethod
    def tearDownClass(cls):
        cls.stop()
        cls.tmp.cleanup()

    def req(self, method, path, obj=None, headers=None):
        h = {"Content-Type":"application/json", "Origin":ORIGIN, **(headers or {})}
        with contextlib.closing(http.client.HTTPConnection("127.0.0.1",self.port,timeout=8)) as conn:
            conn.request(method,path,json.dumps(obj).encode() if obj is not None else None,h)
            r = conn.getresponse()
            data = r.read()
            if data and r.getheader("Content-Type","").startswith("application/json"):
                data=json.loads(data)
            return r.status,dict(r.getheaders()),data

    def signin(self, name, old=None):
        status,head,result=self.req("POST","/fitness/login",{"username":name,"password":self.cred[name]}, {"Cookie":old} if old else {})
        self.assertEqual((status,result),(200,{"username":name}))
        self.assertIn("no-store",head["Cache-Control"])
        cookie=head["Set-Cookie"]
        for flag in ["; Secure","; HttpOnly","; Path=/","; SameSite=Lax","; Max-Age="]:
            self.assertIn(flag,cookie)
        return cookie.split(";")[0]

    def test_1_provision_and_migration(self):
        self.assertEqual(self.provision(self.cred).returncode,0)
        altered={**self.cred,"sample01":secrets.token_urlsafe(24)}
        wrong=self.provision(altered)
        self.assertNotEqual(wrong.returncode,0)
        self.assertNotIn(altered["sample01"].encode(),wrong.stderr+wrong.stdout)
        self.assertNotEqual(self.provision({**self.cred,"sample11":secrets.token_urlsafe(24)}).returncode,0)
        with contextlib.closing(sqlite3.connect(self.dbpath)) as db:
            self.assertEqual(dict(db.execute("SELECT owner,version FROM profiles")),{"sample01":7})
            rows=db.execute("SELECT username,salt,digest FROM fitness_accounts ORDER BY username").fetchall()
            self.assertEqual([r[0] for r in rows],list(accounts.NAMES))
            self.assertEqual(len(set(r[1] for r in rows)),10)
            self.assertTrue(all(len(r[2])==32 for r in rows))
        for name in accounts.NAMES:
            cookie=self.signin(name)
            result=self.req("GET",STATE,headers={"Cookie":cookie})[2]
            self.assertEqual(result,{"version":7,"data":self.old} if name=="sample01" else {"version":0,"data":None})

    def test_2_login_isolation_cache_and_csrf(self):
        a,b=self.signin("sample01"),self.signin("sample02")
        self.assertEqual(self.req("GET","/fitness/session",headers={"Cookie":a})[2],{"username":"sample01"})
        for h in [{},{"Cookie":"__Host-FitnessDevice="+secrets.token_urlsafe(32)},{"Authorization":"Bearer "+self.secret}]:
            self.assertEqual(self.req("GET",STATE,headers=h)[0],401)
        self.assertEqual(self.req("POST","/fitness/pair",{})[0],404)
        self.assertEqual(self.req("POST","/fitness/register",{})[0],404)
        for asset in ["/fitness/","/fitness/index.html?v=accounts1","/"]:
            status,headers,gate=self.req("GET",asset)
            self.assertEqual((status,headers["X-Fitness-Asset"]),(200,"account-login-v1"))
            self.assertIn("no-store",headers["Cache-Control"])
            self.assertNotIn(b"app.js",gate)
            self.assertIn(b"renderLogin",gate)
            status,headers,shell=self.req("GET",asset,headers={"Cookie":a})
            self.assertEqual((status,headers["X-Fitness-Asset"]),(200,"workout-v1.2.1"))
            self.assertIn(b"app.js",shell)
        for asset in ("/fitness/app.js","/fitness/store.js?v=accounts1","/fitness/training.js",
                      "/fitness/sets.js","/fitness/progress.js","/fitness/workout.js","/fitness/planner.js",
                      "/fitness/templates.js","/fitness/importer.js","/fitness/style.css","/fitness/training.css","/fitness/importer.css","/app.js"):
            self.assertEqual(self.req("GET",asset)[0],401)
            self.assertEqual(self.req("HEAD",asset)[0],401)
            self.assertIn("no-store",self.req("GET",asset,headers={"Cookie":a})[1]["Cache-Control"])
        for asset in ("/fitness/login.js?v=accounts1","/fitness/login.css","/fitness/sw.js",
                      "/fitness/theme.css","/fitness/icon-192.png","/fitness/manifest.webmanifest","/fitness/qr.png"):
            self.assertEqual(self.req("GET",asset)[0],200)
        self.assertEqual(self.req("GET","/fitness/server/serve.py")[0],404)
        self.assertEqual(self.req("GET","/fitness/device")[0],404)
        for name, cookie in [("sample01",a),("sample02",b)]:
            self.assertEqual(self.req("GET",STATE,headers={"Cookie":cookie,"Origin":"https://other.example.test"})[0],403)
            self.assertIn("no-store",self.req("GET",STATE,headers={"Cookie":cookie})[1]["Cache-Control"])
            self.assertEqual(self.req("PUT",STATE,{},{"Cookie":cookie,"X-Fitness-Account":name,"Origin":"null"})[0],403)
        data={**self.old,"profile":{"id":"separate-account","name":"第二人"}}
        payload={"owner":"sample01","baseVersion":0,"data":data}
        self.assertEqual(self.req("PUT",STATE,payload,{"Cookie":b,"X-Fitness-Account":"sample01"})[0],401)
        self.assertEqual(self.req("PUT",STATE,payload,{"Cookie":b})[0],401)
        hb={"Cookie":b,"X-Fitness-Account":"sample02"}
        self.assertEqual(self.req("PUT",STATE,payload,hb)[2],{"version":1})
        self.assertEqual(self.req("PUT",STATE,payload,hb)[2],{"version":1})
        self.assertEqual(self.req("GET",STATE+"?owner=sample01",headers=hb)[2]["data"],data)
        self.assertEqual(self.req("GET",STATE,headers={"Cookie":a})[2]["data"],self.old)
        second=self.signin("sample02")
        self.assertEqual(self.req("GET",STATE,headers={"Cookie":second})[2]["data"],data)
        self.assertEqual(self.req("POST","/fitness/logout",{},{"Cookie":b,"X-Fitness-Account":"sample01"})[0],401)
        self.assertEqual(self.req("POST","/fitness/logout",{},hb)[0],200)
        self.assertEqual(self.req("GET",STATE,headers=hb)[0],401)
        self.assertEqual(self.req("PUT",STATE,payload,hb)[0],401)
        self.assertEqual(self.req("GET","/fitness/app.js",headers=hb)[0],401)
        self.assertEqual(self.req("GET",STATE,headers={"Cookie":second})[0],200)
        replacement=self.signin("sample03",a)
        self.assertEqual(self.req("GET","/fitness/session",headers={"Cookie":a})[0],401)
        self.assertEqual(self.req("GET","/fitness/session",headers={"Cookie":replacement})[2],{"username":"sample03"})

    def test_3_persistence_backup_and_expiry(self):
        cookie=self.signin("sample04")
        type(self).stop()
        type(self).start()
        self.assertEqual(self.req("GET","/fitness/session",headers={"Cookie":cookie})[0],200)
        backup=Path(self.tmp.name)/"backup.sqlite"
        subprocess.run(self.cmd+["--backup",str(backup)],check=True,capture_output=True)
        with contextlib.closing(sqlite3.connect(backup)) as dest:
            self.assertEqual(dest.execute("SELECT COUNT(*) FROM fitness_sessions").fetchone()[0],0)
            self.assertEqual(dest.execute("SELECT COUNT(*) FROM fitness_accounts").fetchone()[0],10)
            self.assertEqual(dest.execute("SELECT version FROM profiles WHERE owner='sample01'").fetchone()[0],7)
        with contextlib.closing(sqlite3.connect(self.dbpath)) as db, db:
            db.execute("UPDATE fitness_sessions SET expires=0 WHERE username='sample04'")
        self.assertEqual(self.req("GET","/fitness/session",headers={"Cookie":cookie})[0],401)

    def test_4_generic_errors_and_throttle(self):
        for name in ("sample10","nonexistent"):
            body={"username":name,"password":"test-only-invalid"}
            for _ in range(accounts.USER_TRIES):
                self.assertEqual(self.req("POST","/fitness/login",body)[::2],(401,{"error":"账号或密码不正确"}))
            result=self.req("POST","/fitness/login",body)
            self.assertEqual(result[0],429)
            self.assertGreater(int(result[1]["Retry-After"]),0)
        self.assertEqual(self.req("POST","/fitness/login",{"username":"sample09","password":self.cred["sample09"]},
                                  {"Origin":"https://other.example.test"})[0],403)


if __name__ == "__main__":
    unittest.main()
