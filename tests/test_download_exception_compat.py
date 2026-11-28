import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import downloader
from requests.exceptions import ChunkedEncodingError


class DownloadExceptionCompatibilityTests(unittest.TestCase):
    def test_chunked_encoding_errors_are_classified_as_retryable(self):
        error = ChunkedEncodingError("connection ended before response body completed")
        self.assertTrue(downloader._is_retryable_request_error(error))

    def test_retryable_status_codes_are_preserved(self):
        self.assertTrue(downloader._is_retryable_request_error(RuntimeError("server"), 503))
        self.assertFalse(downloader._is_retryable_request_error(RuntimeError("bad request"), 400))

    def test_civitai_download_token_survives_external_file_redirect(self):
        from types import SimpleNamespace
        from urllib.parse import parse_qs, urlparse

        api_session = downloader.requests.Session()
        api_session.headers["Authorization"] = "Bearer test-secret"
        api = SimpleNamespace(session=api_session)

        session, temporary_session, url = downloader._session_for_model_download(
            api, "https://civitai.com/api/download/models/12345?type=Model"
        )
        try:
            self.assertEqual(parse_qs(urlparse(url).query)["token"], ["test-secret"])
            self.assertNotIn("Authorization", session.headers)
            self.assertIs(temporary_session, session)
        finally:
            temporary_session.close()
            api_session.close()

    def test_civitai_token_is_never_added_to_untrusted_download_hosts(self):
        from types import SimpleNamespace
        from urllib.parse import parse_qs, urlparse

        api_session = downloader.requests.Session()
        api_session.headers["Authorization"] = "Bearer test-secret"
        api = SimpleNamespace(session=api_session)

        session, temporary_session, url = downloader._session_for_model_download(
            api, "https://files.example.net/model.safetensors"
        )
        try:
            self.assertNotIn("token", parse_qs(urlparse(url).query))
            self.assertNotIn("Authorization", session.headers)
        finally:
            temporary_session.close()
            api_session.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
