import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from src import library_server


class ApiKeySettingsTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.settings_path = Path(self.temporary.name) / "settings.json"
        self.settings_path.write_text(json.dumps({
            "api_key": "",
            "download_directory": "downloads",
            "download": {"images": True}
        }), encoding="utf-8")
        self.settings_patch = patch.object(library_server, "SETTINGS_PATH", self.settings_path)
        self.settings_patch.start()
        self.addCleanup(self.settings_patch.stop)

    def test_save_key_preserves_other_settings_and_never_returns_secret(self):
        secret = "fixture-private-token"
        result = library_server.save_civitai_api_key("  " + secret + "  ")
        saved = json.loads(self.settings_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["api_key"], secret)
        self.assertEqual(saved["download_directory"], "downloads")
        self.assertEqual(saved["download"], {"images": True})
        self.assertTrue(result["api_key_configured"])
        self.assertNotIn(secret, json.dumps(result))

    def test_clear_key_preserves_other_settings(self):
        library_server.save_civitai_api_key("fixture-private-token")
        result = library_server.clear_civitai_api_key()
        saved = json.loads(self.settings_path.read_text(encoding="utf-8"))
        self.assertEqual(saved["api_key"], "")
        self.assertEqual(saved["download_directory"], "downloads")
        self.assertFalse(result["api_key_configured"])

    def test_rejects_empty_or_unexpectedly_long_key(self):
        with self.assertRaisesRegex(ValueError, "Enter a Civitai API key"):
            library_server.save_civitai_api_key("  ")
        with self.assertRaisesRegex(ValueError, "unexpectedly long"):
            library_server.save_civitai_api_key("x" * 513)

    def test_validates_key_with_authenticated_me_endpoint_without_returning_key(self):
        response = Mock(status_code=200)
        response.json.return_value = {"username": "fixture_user"}
        with patch.object(library_server, "CivitaiAPI") as api_factory:
            api = api_factory.return_value
            api.base_url = "https://civitai.com/api/v1"
            api.session.get.return_value = response
            result = library_server.test_civitai_api_key("fixture-private-token")
        api_factory.assert_called_once_with("fixture-private-token")
        api.session.get.assert_called_once_with("https://civitai.com/api/v1/me", timeout=30)
        self.assertEqual(result["username"], "fixture_user")
        self.assertTrue(result["valid"])
        self.assertNotIn("fixture-private-token", json.dumps(result))

    def test_rejects_invalid_key(self):
        response = Mock(status_code=401)
        with patch.object(library_server, "CivitaiAPI") as api_factory:
            api_factory.return_value.session.get.return_value = response
            with self.assertRaisesRegex(ValueError, "rejected this API key"):
                library_server.test_civitai_api_key("invalid-token")

    def test_test_without_argument_uses_saved_key(self):
        library_server.save_civitai_api_key("saved-token")
        response = Mock(status_code=200)
        response.json.return_value = {"username": "saved_user"}
        with patch.object(library_server, "CivitaiAPI") as api_factory:
            api = api_factory.return_value
            api.base_url = "https://civitai.com/api/v1"
            api.session.get.return_value = response
            result = library_server.test_civitai_api_key()
        api_factory.assert_called_once_with("saved-token")
        self.assertEqual(result["username"], "saved_user")


if __name__ == "__main__":
    unittest.main()
