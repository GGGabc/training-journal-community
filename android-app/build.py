"""Build a release APK with the Android SDK Build Tools and a JDK, without Gradle."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile


def build(args):
    source = Path(__file__).resolve().parent / "src" / "main"
    bin_suffix = ".exe" if os.name == "nt" else ""
    java = args.jdk / "bin" / ("java" + bin_suffix)
    javac = args.jdk / "bin" / ("javac" + bin_suffix)
    aapt = args.build_tools / ("aapt2" + bin_suffix)
    align = args.build_tools / ("zipalign" + bin_suffix)
    signer = args.build_tools / "lib" / "apksigner.jar"
    d8 = args.build_tools / "lib" / "d8.jar"
    password_env = "TRAINING_JOURNAL_KEYSTORE_PASSWORD"
    if not os.environ.get(password_env):
        raise SystemExit(f"Set {password_env} in the signing environment first.")
    with tempfile.TemporaryDirectory(prefix="training-apk-") as temp:
        work = Path(temp)
        def run(*argv):
            subprocess.run(list(map(str, argv)), cwd=work, check=True)

        shutil.copytree(source, work / "src")
        shutil.copyfile(args.platform / "android.jar", work / "android.jar")
        shutil.copyfile(args.build_tools / "core-lambda-stubs.jar", work / "core-lambda-stubs.jar")
        (work / "classes").mkdir()
        (work / "dex").mkdir()
        run(aapt, "compile", "--dir", "src/res", "-o", "res.zip")
        run(aapt, "link", "-I", "android.jar", "--manifest", "src/AndroidManifest.xml",
            "-A", "src/assets", "--java", "generated", "-o", "base.apk", "res.zip")
        sources = sorted((work / "src" / "java").rglob("*.java")) + sorted((work / "generated").rglob("*.java"))
        run(javac, "-source", "8", "-target", "8", "-Xlint:-options", "-encoding", "UTF-8",
            "-bootclasspath", os.pathsep.join(("core-lambda-stubs.jar","android.jar")), "-d", "classes",
            *(p.relative_to(work) for p in sources))
        classes = work / "classes"
        with zipfile.ZipFile(work / "classes.jar", "w") as jar:
            for f in classes.rglob("*.class"):
                jar.write(f, f.relative_to(classes).as_posix())
        run(java, "-cp", d8, "com.android.tools.r8.D8", "--release", "--min-api", "24",
            "--lib", "android.jar", "--output", "dex", "classes.jar")
        with zipfile.ZipFile(work / "base.apk", "a") as apk:
            for f in sorted((work / "dex").glob("*.dex")):
                apk.write(f, f.name, zipfile.ZIP_STORED)
        run(align, "-f", "4", "base.apk", "aligned.apk")
        run(java, "-jar", signer, "sign", "--ks", args.keystore, "--ks-key-alias", "training-journal",
            "--ks-pass", "env:" + password_env, "--v4-signing-enabled", "false",
            "--out", "signed.apk", "aligned.apk")
        run(align, "-c", "4", "signed.apk")
        run(java, "-jar", signer, "verify", "--verbose", "--print-certs", "signed.apk")
        args.output.parent.mkdir(parents=True, exist_ok=True)
        next_output = args.output.with_suffix(".apk.new")
        shutil.copyfile(work / "signed.apk", next_output)
        next_output.replace(args.output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("jdk", "build-tools", "platform", "keystore", "output"):
        parser.add_argument("--" + name, type=lambda value: Path(value).resolve(), required=True)
    build(parser.parse_args())
