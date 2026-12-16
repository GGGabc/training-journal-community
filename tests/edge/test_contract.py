"""Server acceptance must not exceed what an unmodified mobile reader can load."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from test_service import sample, serve


class MobileContract(unittest.TestCase):
    def test_nonexistent_training_date(self):
        data = sample()
        data["segments"][0]["day"] = "2026-02-30"
        self.assertFalse(serve.valid_data(data), "Android/web rejects this date during sync")

    def test_empty_exercise(self):
        data = sample()
        data["segments"][0]["exercise"] = " "
        self.assertFalse(serve.valid_data(data), "a saved set needs an exercise")

    def test_missing_first_weight_key(self):
        data = sample()
        del data["segments"][0]["sets"][0]["kg"]
        self.assertFalse(serve.valid_data(data), "missing weight must be stored as explicit null")


if __name__ == "__main__":
    unittest.main()
