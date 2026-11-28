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


if __name__ == "__main__":
    unittest.main(verbosity=2)
