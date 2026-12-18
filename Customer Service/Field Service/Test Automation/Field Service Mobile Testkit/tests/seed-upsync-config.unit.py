import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import json


path = Path(__file__).resolve().parents[1] / "src" / "fixtures" / "seed-upsync-bookings.py"
spec = importlib.util.spec_from_file_location("seed_upsync", path)
seed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seed)


class SeedConfigurationTests(unittest.TestCase):
    def test_missing_local_file_is_not_replaced_by_sample(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(seed._default_fixture(), seed._LOCAL_FIXTURE)

    def test_placeholder_status_stops_before_authentication(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "fixture.json"
            config.write_text(json.dumps({
                "org": {"url": "testing.crm.dynamics.com"},
                "resource": {"id": "11111111-2222-4333-8444-555555555555"},
                "target": {"id": "22222222-3333-4444-8555-666666666666"},
                "statuses": {"Scheduled": "00000000-0000-0000-0000-000000000000"},
            }), encoding="utf-8")
            with patch("sys.argv", ["seed", "--fixture", str(config)]), patch.object(seed, "_token") as token:
                with self.assertRaisesRegex(ValueError, "statuses.Scheduled"):
                    seed.main()
                token.assert_not_called()

    def test_custom_status_is_preserved(self):
        status = "33333333-4444-4555-8666-777777777777"
        self.assertEqual(seed._configured_guid(status, "statuses.Scheduled"), status)


if __name__ == "__main__":
    unittest.main()
