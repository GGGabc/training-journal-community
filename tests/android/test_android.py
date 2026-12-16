"""Offline release and JVM checks. No device, keystore, network or Gradle required."""
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
import xml.etree.ElementTree as ET
import zipfile

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
SOURCE = PROJECT / "android-app/src/main"
APK = PROJECT / "downloads/training-journal.apk"
CACHE = PROJECT.parent / ".fitness-qa/android-tools"
EXE = ".exe" if os.name == "nt" else ""
SDK = Path(os.getenv("ANDROID_SDK_ROOT") or os.getenv("ANDROID_HOME") or CACHE)
# Test-only community APK certificate, unrelated to any installed production app.
CERT = "6c8e976129f3393362c6d3954bfe4f581c0f81c399ad1c31fbf42da9ba6d64c7"


def installation(var, folder, required):
    if os.getenv(var):
        return Path(os.environ[var])
    candidates = sorted(p for p in folder.glob("*") if (p / required).is_file())
    return candidates[-1] if candidates else folder


JDK = installation("JAVA_HOME", CACHE / "jdk", "bin/java" + EXE)
TOOLS = installation("ANDROID_BUILD_TOOLS", SDK / "build-tools", "aapt2" + EXE)
PLATFORM = SDK / "platforms/android-35/android.jar"
JAVA = JDK / "bin" / ("java" + EXE)
JAVAC = JDK / "bin" / ("javac" + EXE)
AAPT = TOOLS / ("aapt2" + EXE)
ALIGN = TOOLS / ("zipalign" + EXE)
SIGNER = TOOLS / "lib/apksigner.jar"


def run(*args, cwd=PROJECT):
    result = subprocess.run(list(map(str, args)), cwd=cwd, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, encoding="utf-8", errors="replace", timeout=60)
    if result.returncode:
        raise AssertionError(result.stdout)
    return result.stdout


class Package(unittest.TestCase):
    def test_apk_payload(self):
        with zipfile.ZipFile(APK) as apk:
            self.assertIsNone(apk.testzip())
            self.assertTrue(apk.read("classes.dex").startswith(b"dex\n"))
            for script in ("backup-export.js", "backup-click.js"):
                name = "assets/" + script
                self.assertEqual(apk.read(name), (SOURCE / name).read_bytes())

    @unittest.skipUnless(AAPT.is_file(), "Android Build Tools missing")
    def test_manifest(self):
        manifest = ET.parse(SOURCE / "AndroidManifest.xml").getroot()
        android = "{http://schemas.android.com/apk/res/android}"
        version = manifest.get(android + "versionName")
        code = manifest.get(android + "versionCode")
        self.assertEqual(manifest.get("package"), "org.example.trainingjournal")
        meta = run(AAPT, "dump", "badging", APK)
        self.assertIn(f"name='org.example.trainingjournal' versionCode='{code}' versionName='{version}'", meta)
        self.assertIn("launchable-activity: name='org.example.trainingjournal.MainActivity'", meta)
        self.assertEqual(re.findall(r"uses-permission: name='([^']+)'", meta), ["android.permission.INTERNET"])
        tree = run(AAPT, "dump", "xmltree", APK, "--file", "AndroidManifest.xml")
        for attr, value in (("allowBackup", "false"), ("usesCleartextTraffic", "false"),
                            ("minSdkVersion", "24"), ("targetSdkVersion", "35")):
            self.assertRegex(tree, rf":{attr}\([^)]*\)={value}\b")

    @unittest.skipUnless(ALIGN.is_file(), "zipalign missing")
    def test_alignment(self):
        run(ALIGN, "-c", "4", APK)

    @unittest.skipUnless(JAVA.is_file() and SIGNER.is_file(), "JDK or apksigner missing")
    def test_release_signature(self):
        info = run(JAVA, "-jar", SIGNER, "verify", "--verbose", "--print-certs", APK)
        for scheme in ("v2", "v3"):
            self.assertRegex(info, rf"Verified using {scheme} scheme .*: true")
        self.assertEqual(re.findall(r"Signer #\d+ certificate SHA-256 digest: (\w+)", info), [CERT])


@unittest.skipUnless(all(p.is_file() for p in (JAVA, JAVAC, PLATFORM, AAPT)), "JDK or Android SDK 35 missing")
class HostJava(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = TemporaryDirectory(prefix="journal-android-test-")
        cls.addClassCleanup(temp.cleanup)
        cls.work = Path(temp.name)
        # Build production classes unmodified against the real SDK before shadowing
        # the few framework calls used in these tests with in-memory test doubles.
        # aapt2 for Windows cannot open non-ASCII paths on some locales.
        shutil.copytree(SOURCE, cls.work / "src")
        shutil.copyfile(PLATFORM, cls.work / "android.jar")
        run(AAPT, "compile", "--dir", "src/res", "-o", "res.zip", cwd=cls.work)
        run(AAPT, "link", "-I", "android.jar", "--manifest", "src/AndroidManifest.xml",
            "--java", "generated", "-o", "test-res.apk", "res.zip", cwd=cls.work)
        run(JAVAC, "-encoding", "UTF-8", "-source", "8", "-target", "8", "-bootclasspath",
            os.pathsep.join(map(str, [PLATFORM, TOOLS / "core-lambda-stubs.jar"])), "-d", "production",
            *(SOURCE / "java").rglob("*.java"), *(cls.work / "generated").rglob("*.java"), cwd=cls.work)
        cls.cp = os.pathsep.join(["production", str(PLATFORM)])
        run(JAVAC, "-encoding", "UTF-8", "-cp", cls.cp, "-d", "host", *HERE.rglob("*.java"), cwd=cls.work)

    def check(self, case):
        run(JAVA, "-ea", "-cp", "host" + os.pathsep + self.cp,
            "org.example.trainingjournal.AndroidChecks", case, SOURCE / "assets", cwd=self.work)

    def test_server_selection(self):
        self.check("server")

    def test_navigation(self):
        self.check("navigation")

    def test_export_json(self):
        self.check("export")

    def test_export_validation(self):
        self.check("invalid")

    def test_cancel_and_timeout(self):
        self.check("cancel")

    def test_file_picker(self):
        self.check("picker")


if __name__ == "__main__":
    unittest.main()
