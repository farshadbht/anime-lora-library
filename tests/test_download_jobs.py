import io
import time
import unittest
import tempfile
from pathlib import Path
from threading import Event, Thread
from unittest.mock import patch

import requests

from src.download_control import DownloadCancelled, DownloadControl, DownloadNetworkError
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

    def test_pause_closes_response_and_resumes_from_partial_file(self):
        control = DownloadControl()
        pause_requested = Event()
        calls = []

        class FakeResponse:
            def __init__(self, status, headers, chunks):
                self.status_code = status
                self.headers = headers
                self.chunks = chunks

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def raise_for_status(self):
                return None

            def iter_content(self, chunk_size):
                yield from self.chunks

        class FakeSession:
            def get(self, url, headers, **kwargs):
                calls.append(headers.copy())
                if len(calls) == 1:
                    return FakeResponse(200, {"Content-Length": "6"}, [b"abc", b"def"])
                return FakeResponse(
                    206,
                    {"Content-Length": "3", "Content-Range": "bytes 3-5/6"},
                    [b"def"]
                )

        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "fixture.bin"
            errors = []

            def progress(event):
                if event.get("downloaded_bytes") == 3 and not pause_requested.is_set():
                    control.pause()
                    pause_requested.set()

            def worker():
                try:
                    download_file(
                        FakeSession(),
                        "https://example.test/fixture.bin",
                        destination,
                        expected_size=6,
                        progress_callback=progress,
                        download_control=control
                    )
                except Exception as error:
                    errors.append(error)

            thread = Thread(target=worker)
            thread.start()
            self.assertTrue(pause_requested.wait(5))
            deadline = time.monotonic() + 5
            partial = destination.with_name(destination.name + ".part")
            while (
                (not partial.exists() or partial.stat().st_size < 3)
                and time.monotonic() < deadline
            ):
                time.sleep(0.01)
            self.assertEqual(partial.read_bytes(), b"abc")
            control.resume()
            thread.join(5)

            self.assertFalse(thread.is_alive())
            self.assertEqual(errors, [])
            self.assertEqual(destination.read_bytes(), b"abcdef")
            self.assertEqual(calls[1].get("Range"), "bytes=3-")

    def test_transient_rate_limit_is_retried(self):
        calls = []

        class RateLimitedResponse:
            status_code = 429
            headers = {"Retry-After": "0"}

        class FakeResponse:
            status_code = 200
            headers = {"Content-Length": "3"}

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def raise_for_status(self):
                return None

            def iter_content(self, chunk_size):
                yield b"abc"

        class FakeSession:
            def get(self, *args, **kwargs):
                calls.append(kwargs.get("headers", {}).copy())
                if len(calls) == 1:
                    raise requests.HTTPError("rate limited", response=RateLimitedResponse())
                return FakeResponse()

        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "fixture.bin"
            events = []
            download_file(
                FakeSession(),
                "https://example.test/fixture.bin",
                destination,
                expected_size=3,
                progress_callback=events.append
            )
            self.assertEqual(destination.read_bytes(), b"abc")
            self.assertEqual(len(calls), 2)
            self.assertTrue(any(event.get("stage") == "retrying" for event in events))

    def test_persistent_server_failure_aborts_download_after_retries(self):
        calls = []

        class ServerErrorResponse:
            status_code = 503
            headers = {"Retry-After": "0"}

        class FakeSession:
            def get(self, *args, **kwargs):
                calls.append(True)
                raise requests.HTTPError("server unavailable", response=ServerErrorResponse())

        with tempfile.TemporaryDirectory() as temporary:
            destination = Path(temporary) / "fixture.bin"
            with self.assertRaises(DownloadNetworkError):
                download_file(
                    FakeSession(),
                    "https://example.test/fixture.bin",
                    destination,
                    expected_size=3
                )
        self.assertEqual(len(calls), 4)

    def test_cancel_preserves_partial_file_and_raises(self):
        control = DownloadControl()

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
            destination = Path(temporary) / "fixture.bin"

            def progress(event):
                if event.get("downloaded_bytes") == 3:
                    control.cancel()

            with self.assertRaises(DownloadCancelled):
                download_file(
                    FakeSession(),
                    "https://example.test/fixture.bin",
                    destination,
                    expected_size=6,
                    progress_callback=progress,
                    download_control=control
                )

            self.assertFalse(destination.exists())
            self.assertEqual(
                destination.with_name(destination.name + ".part").read_bytes(),
                b"abc"
            )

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

    def test_queued_job_can_be_paused_and_resumed_without_blocking_worker(self):
        manager = DownloadJobManager(max_workers=1)
        release_first = Event()
        second_ran = Event()

        def blocking_worker(progress_callback):
            release_first.wait(5)
            return {"success": True}

        def second_worker(progress_callback):
            second_ran.set()
            return {"success": True}

        first_id = manager.submit(blocking_worker)
        deadline = time.monotonic() + 5
        while manager.get(first_id)["status"] != "running":
            if time.monotonic() >= deadline:
                self.fail("First job did not start.")
            time.sleep(0.01)

        second_id = manager.submit(second_worker)
        paused = manager.control(second_id, "pause")
        self.assertEqual(paused["status"], "paused")
        release_first.set()
        self.assertFalse(second_ran.wait(0.1))

        resumed = manager.control(second_id, "resume")
        self.assertIn(resumed["status"], {"queued", "running"})
        self.assertTrue(second_ran.wait(5))

    def test_paused_queued_job_can_be_cancelled_immediately(self):
        manager = DownloadJobManager(max_workers=1)
        release_first = Event()
        second_ran = Event()

        def blocking_worker(progress_callback):
            release_first.wait(5)
            return {"success": True}

        def second_worker(progress_callback):
            second_ran.set()
            return {"success": True}

        first_id = manager.submit(blocking_worker)
        deadline = time.monotonic() + 5
        while manager.get(first_id)["status"] != "running":
            if time.monotonic() >= deadline:
                self.fail("First job did not start.")
            time.sleep(0.01)

        second_id = manager.submit(second_worker)
        manager.control(second_id, "pause")
        cancelled = manager.control(second_id, "cancel")
        self.assertEqual(cancelled["status"], "cancelled")
        release_first.set()
        self.assertFalse(second_ran.wait(0.1))

    def test_running_job_can_be_cancelled(self):
        manager = DownloadJobManager(max_workers=1)
        started = Event()

        def worker(progress_callback, download_control):
            started.set()
            while True:
                download_control.checkpoint()
                time.sleep(0.01)

        job_id = manager.submit(worker)
        self.assertTrue(started.wait(5))
        manager.control(job_id, "cancel")

        deadline = time.monotonic() + 5
        job = manager.get(job_id)
        while job["status"] not in {"cancelled", "failed"}:
            if time.monotonic() >= deadline:
                self.fail("Cancelled job did not stop.")
            time.sleep(0.01)
            job = manager.get(job_id)
        self.assertEqual(job["status"], "cancelled")

    def test_job_with_asset_errors_is_not_reported_as_clean_success(self):
        manager = DownloadJobManager(max_workers=1)

        def worker(progress_callback):
            return {"success": True, "errors": 2}

        job_id = manager.submit(worker)
        deadline = time.monotonic() + 5
        job = manager.get(job_id)
        while job["status"] not in {"completed", "completed_with_errors", "failed"}:
            if time.monotonic() >= deadline:
                self.fail("Job did not finish.")
            time.sleep(0.01)
            job = manager.get(job_id)
        self.assertEqual(job["status"], "completed_with_errors")
        self.assertIn("2 error", job["message"])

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
