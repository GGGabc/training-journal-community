"""Exercise the promotion policy without tokens, network calls or real tags."""
import base64
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / ".github" / "scripts"))
import promotion


class Promotion(unittest.TestCase):
    def setUp(self):
        self.base, self.head = "a" * 40, "b" * 40
        self.writes = []
        self.pr = {"state": "open", "draft": False, "base": {"ref": "main", "sha": self.base},
                   "head": {"sha": self.head, "repo": {"full_name": "test/app"}}}
        self.before = {
            "git/ref/heads/main": {"object": {"sha": self.base}},
            "pulls/7": self.pr,
            f"compare/{self.base}...{self.head}?per_page=1": {"status": "ahead"},
            "releases/latest": {"tag_name": "v1.2.1"},
            "git/matching-refs/tags/v1.2.2": [],
            f"contents/dist/sw.js?ref={self.base}": {"content": base64.b64encode(
                b"const VERSION = 'training-journal-workout-v1.2.2';")},
            "commits/v1.2.2": {"sha": self.base},
        }
        for mock in (patch.dict(os.environ, GITHUB_REPOSITORY="test/app"),
                     patch.object(promotion, "api", side_effect=self.call)):
            mock.start()
            self.addCleanup(mock.stop)

    def call(self, path, **kwargs):
        if kwargs:
            self.writes.append((path, kwargs))
            return {"merged": True, "sha": "c" * 40, "html_url": "test release"}
        return self.before[path]

    def blocked(self, op="merge", target="7", tested=None, result="success"):
        with self.assertRaises(SystemExit):
            promotion.promote(op, target, self.base, tested or self.head, result)
        self.assertEqual(self.writes, [])

    def test_unsuccessful_checks_never_write(self):
        for state in ("cancelled", "failure", "skipped", "pending", ""):
            self.blocked(result=state)
            self.blocked("release", "v1.2.2", self.base, state)

    def test_head_or_main_moved(self):
        self.blocked(tested="d" * 40)
        self.before["git/ref/heads/main"]["object"]["sha"] = "d" * 40
        self.blocked()
        self.blocked("release", "v1.2.2", self.base)

    def test_pr_eligibility(self):
        for field, value in (("draft", True), ("state", "closed")):
            with patch.dict(self.pr, {field: value}):
                self.blocked()
        with patch.dict(self.pr["head"]["repo"], full_name="other/fork"):
            self.blocked()
        self.before[f"compare/{self.base}...{self.head}?per_page=1"]["status"] = "diverged"
        self.blocked()

    def test_invalid_or_duplicate_release(self):
        for name in ("main", "v1.2.1", "v1.2.0", "v01.2.2", "v1.2.2/extra"):
            self.blocked("release", name, self.base)
        self.before["git/matching-refs/tags/v1.2.2"] = [{"ref": "refs/tags/v1.2.2"}]
        self.blocked("release", "v1.2.2", self.base)

    def test_application_version_must_match_tag(self):
        self.before[f"contents/dist/sw.js?ref={self.base}"]["content"] = base64.b64encode(b"old")
        self.blocked("release", "v1.2.2", self.base)

    def test_merge_is_bound_to_tested_commit_and_runs_ci_again(self):
        promotion.promote("merge", "7", self.base, self.head, "success")
        self.assertEqual(self.writes, [
            ("pulls/7/merge", {"_method": "PUT", "sha": self.head, "merge_method": "merge"}),
            ("actions/workflows/quality.yml/dispatches", {"ref": "main"}),
        ])

    def test_completed_authorization_is_bound_to_workflow_repo_and_commit(self):
        run = {"head_repository": {"full_name": "test/app"}, "head_branch": "main",
               "event": "workflow_dispatch", "conclusion": "success",
               "head_sha": self.base, "path": ".github/workflows/promote.yml"}
        jobs = [{"name": name, "conclusion": "success"} for name in (
            "select", "recheck / Full regression", "recheck / Isolated release smoke",
            "recheck / Training journal checks", "Operation preflight", "Publish release authorization")]
        check = lambda: promotion.verified_release(run, "test/app", self.base, jobs)
        self.assertEqual(check(), "v1.2.2")
        for key, wrong in (("head_repository", {"full_name": "other/fork"}), ("head_branch", "test"),
                           ("event", "pull_request"), ("conclusion", "failure"), ("head_sha", self.head),
                           ("path", ".github/workflows/other.yml")):
            with patch.dict(run, {key: wrong}), self.assertRaises(SystemExit):
                check()
        with patch.dict(jobs[2], conclusion="skipped"), self.assertRaises(SystemExit):
            check()
        with patch.dict(jobs[-2], conclusion="cancelled"), self.assertRaises(SystemExit):
            check()
        with patch.dict(jobs[-1], conclusion="skipped"):
            self.assertIsNone(check())
        with patch.dict(jobs[-1], name="Other job"):
            self.assertIsNone(check())
        self.assertEqual(self.writes, [])

    def test_release_points_directly_at_tested_main_only(self):
        promotion.promote("release", "v1.2.2", self.base, self.base, "success")
        self.assertEqual([p for p, _ in self.writes], ["git/refs", "releases"])
        self.assertEqual(self.writes[0][1], {"ref": "refs/tags/v1.2.2", "sha": self.base})
        self.assertEqual(self.writes[1][1]["target_commitish"], self.base)


if __name__ == "__main__":
    unittest.main()
