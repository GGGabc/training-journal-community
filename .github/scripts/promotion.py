"""Run only from the trusted main workflow. No PR code executes with a write token."""
import base64
import json
import os
import re
import subprocess


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def api(path, **data):
    repo = os.environ["GITHUB_REPOSITORY"]
    method = data.pop("_method", "POST" if data else "GET")
    cmd = ["gh", "api", "--method", method, f"repos/{repo}/{path}"]
    if data:
        cmd += ["--input", "-"]
    result = subprocess.run(cmd, input=json.dumps(data) if data else None, text=True, encoding="utf-8",
                            check=True, stdout=subprocess.PIPE)
    return json.loads(result.stdout) if result.stdout.strip() else None


def version(tag):
    require(re.fullmatch(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", tag),
            "请使用 v主版本.次版本.修订号，例如 v1.2.2")
    return tuple(map(int, tag[1:].split(".")))


def select_target(operation, target, base):
    require(api("git/ref/heads/main")["object"]["sha"] == base, "main 已变化，请重新发起检查")
    if operation == "merge":
        require(re.fullmatch(r"[1-9][0-9]*", target), "请填写 PR 编号")
        pr = api(f"pulls/{target}")
        require(pr["state"] == "open" and not pr["draft"] and pr["base"]["ref"] == "main"
                and pr["base"]["sha"] == base and pr["head"]["repo"]["full_name"] == os.environ["GITHUB_REPOSITORY"],
                "只合并本仓库中目标为当前 main 的非草稿 PR")
        head = pr["head"]["sha"]
        require(api(f"compare/{base}...{head}?per_page=1")["status"] == "ahead",
                "请先把最新 main 同步到 PR 分支")
        return head
    require(operation == "release", "未知操作")
    require(version(target) > version(api("releases/latest")["tag_name"]), "新版本必须高于当前正式版")
    require(not any(ref["ref"] == f"refs/tags/{target}" for ref in api(f"git/matching-refs/tags/{target}")),
            "同名标签已存在，请核对发布历史")
    worker = base64.b64decode(api(f"contents/dist/sw.js?ref={base}")["content"]).decode()
    require(worker.splitlines()[0] == f"const VERSION = 'training-journal-workout-{target}';",
            "网页版本与发布标签不符，请先完成版本更新")
    return base


def verified_release(run, repository, base, jobs):
    # Only consume GitHub metadata. Never execute a downloaded PR artifact.
    require(run["head_repository"]["full_name"] == repository and
            run["event"] == "workflow_dispatch" and run["head_branch"] == "main" and
            run["head_sha"] == base and run["conclusion"] == "success" and
            run["path"] == ".github/workflows/promote.yml", "发布授权来源或主分支已变化")
    passed = {job["name"] for job in jobs if job["conclusion"] == "success"}
    if "Publish release authorization" not in passed:
        return None  # a preview or merge has no release authorization
    require({"select", "Operation preflight", "recheck / Full regression", "recheck / Isolated release smoke",
             "recheck / Training journal checks"} <= passed, "缺少完整回归或汇总检查")
    worker = base64.b64decode(api(f"contents/dist/sw.js?ref={base}")["content"]).decode()
    line = worker.splitlines()[0]
    prefix = "const VERSION = 'training-journal-workout-"
    require(line.startswith(prefix) and line.endswith("';"), "无法确认版本号")
    tag = line[len(prefix):-2]
    version(tag)
    return tag


def promote(operation, target, base, tested, test_result):
    require(test_result == "success", "本次测试未全部通过")
    # Re-read both refs after testing. Refuse stale test results and moving targets.
    require(select_target(operation, target, base) == tested, "待发布或合并的提交已更新，请重新测试")
    if operation == "merge":
        result = api(f"pulls/{target}/merge", _method="PUT", sha=tested, merge_method="merge")
        require(result["merged"], "GitHub 未完成合并")
        print("Merged:", result["sha"])
        # GITHUB_TOKEN merges do not themselves trigger a new push workflow.
        api("actions/workflows/quality.yml/dispatches", ref="main")
    else:
        # Use the checked commit itself as the ref target for GitHub tag rules.
        api("git/refs", ref=f"refs/tags/{target}", sha=tested)
        require(api(f"commits/{target}")["sha"] == tested, "标签未指向通过检查的提交")
        release = api("releases", tag_name=target, target_commitish=tested,
                      name=f"训练手记 · 社区版 {target}", generate_release_notes=True, make_latest="true",
                      body="MIT 社区源码版。示例域名、测试二维码与 APK 仅用于自托管验证，不能更新其他发行渠道的安装包。")
        print(release["html_url"])


if __name__ == "__main__":
    env = os.environ
    if env["GITHUB_EVENT_NAME"] == "workflow_run":
        require(env["GITHUB_REF"] == "refs/heads/main" and env["PHASE"] == "release", "无效的发布入口")
        with open(env["GITHUB_EVENT_PATH"], encoding="utf-8") as event:
            run = json.load(event)["workflow_run"]
        base = env["GITHUB_SHA"]
        jobs = api(f"actions/runs/{int(run['id'])}/attempts/{int(run['run_attempt'])}/jobs?per_page=100")
        target = verified_release(run, env["GITHUB_REPOSITORY"], base, jobs["jobs"])
        if target:
            promote("release", target, base, base, run["conclusion"])
        else:
            print("No release requested.")
        raise SystemExit(0)
    require(env["GITHUB_REF"] == "refs/heads/main" and env["GITHUB_EVENT_NAME"] == "workflow_dispatch",
            "只能从 main 手动启动")
    action, item, current = env["OPERATION"], env["TARGET"], env["GITHUB_SHA"]
    if env["PHASE"] == "select":
        candidate = select_target(action, item, current)
        require(re.fullmatch("[0-9a-f]{40}", candidate), "无效的提交号")
        with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
            print("sha=" + candidate, file=out)
        print("Candidate:", candidate)
    elif env["PHASE"] == "promote" and action == "merge":
        promote(action, item, current, env["TESTED_SHA"], env["TEST_RESULT"])
    else:
        raise SystemExit("未知执行阶段")
