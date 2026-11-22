import io
import time
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch

from src.download_jobs import DownloadJobManager
from src.downloader import download_file, download_version_assets


class DownloadProgressCallbackTests(unittest.TestCase):
    def test_unicode_version_name_does_not_fail_with_legacy_console_encoding(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = io.BytesIO()
            console = io.TextIOWrapper(output, encoding="cp1252", errors="strict")

            with patch("src.downloader.sys.stdout", console):
                result = download_version_assets(
                    api=None,
                    version={"id": 12345, "name": "ウィズ"},
                    version_folder=Path(temporary),
                    download_options={"model_files": False, "images": False}
                )
                console.flush()

            rendered = output.getvalue().decode("cp1252")
            self.assertIn(r"\u30a6", rendered)
            self.assertEqual(result["errors"], [])

    def test_download_file_emits_byte_progress_and_completion(self):
        class FakeResponse:
            status_code = 200
            headers = {"Content-Length": "6"}

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def raise_for_status(self):
                return None

            def iter_content(self, chunk_size):
                yield b"abc"
                yield b"def"

        class FakeSession:
            def get(self, *args, **kwargs):
                return FakeResponse()

        with tempfile.TemporaryDirectory() as temporary:
            events = []
            destination = Path(temporary) / "fixture.bin"
            download_file(
                FakeSession(),
                "https://example.test/fixture.bin",
                destination,
                expected_size=6,
                progress_callback=events.append
            )

            self.assertEqual(destination.read_bytes(), b"abcdef")
            self.assertTrue(any(event.get("downloaded_bytes") == 6 for event in events))
            self.assertTrue(any(event.get("asset_completed") is True for event in events))

    def test_existing_file_is_reported_as_already_present(self):
        class FakeSession:
            def get(self, *args, **kwargs):
                raise AssertionError("An existing valid file should not be downloaded again.")

        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "fixture.bin"
            destination.write_bytes(b"existing")
            events = []
            download_file(
                FakeSession(),
                "https://example.test/fixture.bin",
                destination,
                expected_size=8,
                progress_callback=events.append
            )

            self.assertTrue(any(event.get("asset_already_present") is True for event in events))


class DownloadJobManagerTests(unittest.TestCase):
    def test_job_runs_in_background_and_exposes_progress(self):
        manager = DownloadJobManager(max_workers=1)

        def worker(progress_callback):
            progress_callback({
                "stage": "downloading",
                "message": "Downloading fixture.safetensors...",
                "asset_name": "fixture.safetensors",
                "downloaded_bytes": 50,
                "total_bytes": 100,
                "speed_bytes_per_second": 25
            })
            return {"success": True, "model": "Fixture LoRA"}

        job_id = manager.submit(worker)
        deadline = time.monotonic() + 5
        job = manager.get(job_id)

        while job and job["status"] not in ("completed", "failed"):
            if time.monotonic() >= deadline:
                self.fail("Download job did not finish within the test timeout.")
            time.sleep(0.01)
            job = manager.get(job_id)

        self.assertIsNotNone(job)
        self.assertEqual(job["status"], "completed")
        self.assertEqual(job["asset_name"], "fixture.safetensors")
        self.assertEqual(job["asset_progress_percent"], 50)
        self.assertEqual(job["eta_seconds"], 2)
        self.assertEqual(job["result"]["model"], "Fixture LoRA")

    def test_job_records_worker_errors(self):
        manager = DownloadJobManager(max_workers=1)

        def worker(progress_callback):
            raise ValueError("fixture download error")

        job_id = manager.submit(worker)
        deadline = time.monotonic() + 5
        job = manager.get(job_id)

        while job and job["status"] not in ("completed", "failed"):
            if time.monotonic() >= deadline:
                self.fail("Failed download job did not finish within the test timeout.")
            time.sleep(0.01)
            job = manager.get(job_id)

        self.assertIsNotNone(job)
        self.assertEqual(job["status"], "failed")
        self.assertEqual(job["error"], "fixture download error")

    def test_job_snapshots_do_not_mutate_internal_state(self):
        manager = DownloadJobManager(max_workers=1)

        def worker(progress_callback):
            return {"success": True}

        job_id = manager.submit(worker)
        snapshot = manager.get(job_id)
        snapshot["status"] = "tampered"
        self.assertNotEqual(manager.get(job_id)["status"], "tampered")


if __name__ == "__main__":
    unittest.main(verbosity=2)
