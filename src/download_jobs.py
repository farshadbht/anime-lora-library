"""Thread-safe background download jobs with pause, resume and cancel."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime, timezone
from inspect import Parameter, signature
from threading import RLock
from uuid import uuid4

try:
    from .download_control import DownloadCancelled, DownloadControl
except ImportError:
    from download_control import DownloadCancelled, DownloadControl


_TERMINAL_STATES = {"completed", "completed_with_errors", "failed", "cancelled"}


class DownloadJobManager:
    """Run downloads outside HTTP handlers and expose safe job snapshots."""

    def __init__(self, max_workers=1, history_limit=100):
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers,
            thread_name_prefix="lora-download"
        )
        self._lock = RLock()
        self._jobs = {}
        self._controls = {}
        self._tasks = {}
        self._futures = {}
        self._history_limit = history_limit

    def submit(self, function, *args, **kwargs):
        job_id = uuid4().hex
        control = DownloadControl()
        with self._lock:
            self._jobs[job_id] = {
                "job_id": job_id,
                "status": "queued",
                "stage": "queued",
                "message": "Waiting for the download worker...",
                "progress_percent": 0,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "result": None,
                "error": None,
                "can_pause": True,
                "can_resume": False,
                "can_cancel": True
            }
            self._controls[job_id] = control
            self._tasks[job_id] = (function, args, kwargs)
            self._trim_history_locked()
            self._submit_locked(job_id)
        return job_id

    def _submit_locked(self, job_id):
        task = self._tasks.get(job_id)
        if task is None:
            return
        function, args, kwargs = task
        future = self._executor.submit(self._run, job_id, function, args, kwargs)
        self._futures[job_id] = future

    def _trim_history_locked(self):
        if len(self._jobs) <= self._history_limit:
            return
        terminal = [
            key for key, value in self._jobs.items()
            if value.get("status") in _TERMINAL_STATES
        ]
        for key in terminal[:max(0, len(self._jobs) - self._history_limit)]:
            self._jobs.pop(key, None)
            self._controls.pop(key, None)
            self._tasks.pop(key, None)
            self._futures.pop(key, None)

    def _update(self, job_id, values):
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            job.update(values)
            status = job.get("status")
            control = self._controls.get(job_id)
            sealed = bool(control and control.sealed)
            job["can_pause"] = not sealed and status in {"queued", "running"}
            job["can_resume"] = not sealed and status == "paused"
            job["can_cancel"] = not sealed and status not in _TERMINAL_STATES and status != "cancelling"
            downloaded = job.get("downloaded_bytes")
            total = job.get("total_bytes")
            if isinstance(downloaded, (int, float)) and isinstance(total, (int, float)) and total > 0:
                job["asset_progress_percent"] = min(
                    100, max(0, round(downloaded * 100 / total, 1))
                )
                speed = job.get("speed_bytes_per_second")
                if isinstance(speed, (int, float)) and speed > 0:
                    job["eta_seconds"] = max(0, round((total - downloaded) / speed))
                else:
                    job["eta_seconds"] = None
            elif status not in {"completed", "completed_with_errors", "failed", "cancelled"}:
                job["asset_progress_percent"] = None
                job["eta_seconds"] = None

    def _run(self, job_id, function, args, kwargs):
        control = self._controls.get(job_id)
        if control is None:
            return
        try:
            control.checkpoint()
            self._update(job_id, {
                "status": "running",
                "stage": "starting",
                "message": "Starting download..."
            })

            def report_progress(event):
                if isinstance(event, dict):
                    self._update(job_id, event)

            call_kwargs = dict(kwargs)
            call_kwargs["progress_callback"] = report_progress
            try:
                parameters = signature(function).parameters.values()
                accepts_control = any(
                    item.name == "download_control"
                    or item.kind == Parameter.VAR_KEYWORD
                    for item in parameters
                )
            except (TypeError, ValueError):
                accepts_control = False
            if accepts_control:
                call_kwargs["download_control"] = control

            result = function(*args, **call_kwargs)
            control.raise_if_cancelled()
        except DownloadCancelled as error:
            self._update(job_id, {
                "status": "cancelled",
                "stage": "cancelled",
                "message": "Download cancelled. Any safe partial files were kept for a later retry.",
                "error": str(error)
            })
        except Exception as error:
            self._update(job_id, {
                "status": "failed",
                "stage": "failed",
                "message": "Download failed.",
                "error": str(error)
            })
        else:
            error_count = result.get("errors", 0) if isinstance(result, dict) else 0
            has_errors = bool(error_count)
            self._update(job_id, {
                "status": "completed_with_errors" if has_errors else "completed",
                "stage": "completed",
                "message": (
                    f"Download finished with {error_count} error(s)."
                    if has_errors else "Download completed successfully."
                ),
                "progress_percent": 100,
                "asset_progress_percent": 100,
                "eta_seconds": 0,
                "result": result
            })
        finally:
            with self._lock:
                self._tasks.pop(job_id, None)
                self._futures.pop(job_id, None)
                self._trim_history_locked()

    def control(self, job_id, action):
        job_id = str(job_id or "")
        action = str(action or "").strip().lower()
        with self._lock:
            job = self._jobs.get(job_id)
            control = self._controls.get(job_id)
            if job is None or control is None:
                raise ValueError("Download job was not found.")
            status = job.get("status")
            if action in {"pause", "cancel"} and control.sealed:
                raise ValueError("The download is finalizing and can no longer be interrupted.")
            if status in _TERMINAL_STATES or status == "cancelling":
                raise ValueError(f"This download is already {status}.")

            if action == "pause":
                if status == "paused":
                    return deepcopy(job)
                control.pause()
                future = self._futures.get(job_id)
                # A queued future can be removed from the executor so it does
                # not occupy the single worker while paused.
                if status == "queued" and future is not None and future.cancel():
                    self._futures.pop(job_id, None)
                job.update({
                    "status": "paused",
                    "stage": "paused",
                    "message": "Paused. Resume to continue the download."
                })
            elif action == "resume":
                if status != "paused":
                    raise ValueError("Only a paused download can be resumed.")
                control.resume()
                future = self._futures.get(job_id)
                if future is None or future.cancelled():
                    job.update({
                        "status": "queued",
                        "stage": "queued",
                        "message": "Resumed and waiting for the download worker..."
                    })
                    self._submit_locked(job_id)
                else:
                    job.update({
                        "status": "running",
                        "stage": "resuming",
                        "message": "Resuming download..."
                    })
            elif action == "cancel":
                if not control.cancel():
                    raise ValueError("The download is finalizing and can no longer be interrupted.")
                future = self._futures.get(job_id)
                if future is None or future.cancel():
                    self._futures.pop(job_id, None)
                    self._tasks.pop(job_id, None)
                    job.update({
                        "status": "cancelled",
                        "stage": "cancelled",
                        "message": "Download cancelled before it started or resumed."
                    })
                else:
                    job.update({
                        "status": "cancelling",
                        "stage": "cancelling",
                        "message": "Cancelling after the current network operation..."
                    })
            else:
                raise ValueError("Unsupported download action.")
            sealed = control.sealed
            job["can_pause"] = not sealed and job["status"] in {"queued", "running"}
            job["can_resume"] = not sealed and job["status"] == "paused"
            job["can_cancel"] = not sealed and job["status"] not in _TERMINAL_STATES and job["status"] != "cancelling"
            return deepcopy(job)

    def get(self, job_id):
        with self._lock:
            job = self._jobs.get(str(job_id or ""))
            return deepcopy(job) if job is not None else None

    def list(self):
        with self._lock:
            return [
                deepcopy(job)
                for job in sorted(
                    self._jobs.values(),
                    key=lambda item: item.get("created_at", ""),
                    reverse=True
                )
            ]
