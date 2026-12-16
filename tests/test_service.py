"""Exercise server-side validation and legacy mapping without any database."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import serve

DAY = "2026-12-16"
GOAL = {"exercise": "划船", "phase": "formal", "target": "4 组 × 15 次", "kg": 20, "restSeconds": 45}


def sample():
    return {
        "profile": {"id": "a", "name": "测试"}, "plan": [[] for _ in range(7)],
        "exercises": ["划船"], "imports": {}, "picks": {},
        "dayPlans": {DAY: ["划船"]}, "dayTargets": {DAY: [deepcopy(GOAL)]},
        "segments": [{"id": "r", "profileId": "a", "exercise": "划船", "kind": "formal",
                      "day": DAY, "workoutId": "s", "sets": [
                          {"id": "g", "kg": 12.5, "reps": 15, "second": {"kg": 5, "reps": 20}}]}],
        "workouts": {"s": {"day": DAY, "startedAt": DAY + "T09:00:00Z", "endedAt": None}},
        "measurements": {DAY: {"fat": 15.5, "waist": 75}}, "preferences": {"restSeconds": 0}
    }


class Service(unittest.TestCase):
    def test_valid_current_and_legacy(self):
        d = sample()
        self.assertTrue(serve.valid_data(d))
        for key in ("measurements", "workouts", "preferences", "dayPlans", "dayTargets"):
            del d[key]
        del d["segments"][0]["workoutId"]
        del d["segments"][0]["sets"][0]["second"]
        self.assertTrue(serve.valid_data(d))

    def test_ownership_and_duplicate_ids(self):
        d = sample()
        row = d["segments"][0]
        row["profileId"] = "b"
        self.assertFalse(serve.valid_data(d))
        row["profileId"] = "a"
        d["segments"].append(deepcopy(row))
        self.assertFalse(serve.valid_data(d))
        d["segments"].pop()
        row["sets"].append(deepcopy(row["sets"][0]))
        self.assertFalse(serve.valid_data(d))

    def test_weight_reps_and_combination_parts(self):
        for key, value in [("kg", -1), ("kg", True), ("kg", float("inf")), ("reps", 0), ("reps", 1.5)]:
            for part in ("first", "second"):
                with self.subTest(key=key, value=value, part=part):
                    d = sample()
                    entry = d["segments"][0]["sets"][0]
                    target = entry if part == "first" else entry["second"]
                    target[key] = value
                    self.assertFalse(serve.valid_data(d))

    def test_body_and_session_limits(self):
        for bad in ({"fat": 101}, {"weight": 0}, {"arm": -1}, {"waist": "70"}, {"other": 40}):
            d = sample()
            d["measurements"][DAY] = bad
            self.assertFalse(serve.valid_data(d))
        d = sample()
        d["workouts"]["s"]["endedAt"] = DAY + "T08:00:00Z"
        self.assertFalse(serve.valid_data(d))

    def test_template_shape_and_goal_limits(self):
        d = sample()
        d["templates"] = {"t": {"kind": "week", "name": "一周", "days": [["划船"]]}}
        self.assertFalse(serve.valid_data(d))
        d["templates"]["t"]["days"] = [[] for _ in range(7)]
        self.assertTrue(serve.valid_data(d))
        for bad in ({"restSeconds": 3601}, {"kg": -0.25}, {"phase": "other"}, {"restSeconds": 1.1}):
            d["dayTargets"][DAY] = [{**GOAL, **bad}]
            self.assertFalse(serve.valid_data(d))

    def test_distinct_weights_follow_duplicate_exercise_names(self):
        old = [GOAL, None, {**GOAL, "kg": 25}]
        self.assertEqual(serve.reorder_targets(old, ["划船", "推举", "划船", "划船"]), old + [None])
        self.assertEqual(serve.reorder_targets(old, ["推举", "划船", "划船"]), [None, GOAL, old[-1]])

    def test_old_device_cannot_silently_drop_new_set_parts(self):
        old = sample()
        edited = deepcopy(old)
        serve.legacy_targets(edited)
        self.assertNotIn("restSeconds", edited["dayTargets"][DAY][0])
        self.assertNotIn("kg", edited["dayTargets"][DAY][0])
        segment = edited["segments"][0]
        del segment["workoutId"]
        del segment["sets"][0]["second"]
        del edited["measurements"]
        serve.retain_workout_fields(edited, old)
        self.assertEqual(edited, old)
        segment["sets"].clear()
        serve.retain_workout_fields(edited, old)
        self.assertEqual(segment["sets"], [])


if __name__ == "__main__":
    unittest.main()
