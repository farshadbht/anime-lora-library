import json
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

# PyWebView is a runtime dependency; CI unit tests do not need to launch a GUI.
with patch.dict(sys.modules, {"webview": SimpleNamespace()}):
    from src import desktop_app


class DesktopServerDetectionTests(unittest.TestCase):
    def test_reuses_port_only_when_anime_library_api_responds(self):
        response = MagicMock()
        response.__enter__.return_value = response
        response.status = 200
        response.read.return_value = json.dumps({
            "success": True,
            "download_directory": "C:\\Anime LoRA Library\\downloads"
        }).encode("utf-8")

        with patch.object(desktop_app, "urlopen", return_value=response):
            self.assertTrue(desktop_app.server_already_running())

    def test_does_not_treat_unrelated_http_service_as_library_server(self):
        response = MagicMock()
        response.__enter__.return_value = response
        response.status = 200
        response.read.return_value = b'{"status":"ok"}'

        with patch.object(desktop_app, "urlopen", return_value=response):
            self.assertFalse(desktop_app.server_already_running())

    def test_returns_false_when_port_is_unavailable(self):
        with patch.object(desktop_app, "urlopen", side_effect=OSError("connection refused")):
            self.assertFalse(desktop_app.server_already_running())

    def test_returns_false_for_invalid_json(self):
        response = MagicMock()
        response.__enter__.return_value = response
        response.status = 200
        response.read.return_value = b"not json"

        with patch.object(desktop_app, "urlopen", return_value=response):
            self.assertFalse(desktop_app.server_already_running())


if __name__ == "__main__":
    unittest.main()
