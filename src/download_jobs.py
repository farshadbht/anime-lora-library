"""Thread-safe background download jobs for the desktop application."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime, timezone
from threading import RLock
from uuid import uuid4


class DownloadJobManager:
    """Run downloads outside HTTP request handlers and expose safe snapshots."""

    def __init__(self, max_workers=1, history_limit=100):
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers,
            thread_name_prefix="lora-download"
        )
        self._lock = RLock()
        self._jobs = {}
        self._history_limit = history_limit

    def submit(self, function, *args, **kwargs):
        job_id = uuid4().hex
        with self._lock:
            self._jobs[job_id] = {
                "job_id": job_id,
                "status": "queued",
                "stage": "queued",
                "message": "Waiting for the download worker...",
                "progress_percent": 0,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "result": None,
                "error": None
            }
            self._trim_history_locked()
        self._executor.submit(self._run, job_id, function, args, kwargs)
        return job_id

    def _trim_history_locked(self):
        if len(self._jobs) <= self._history_limit:
            return
        terminal = [
            key for key, value in self._jobs.items()
            if value.get("status") in ("completed", "failed")
        ]
        for key in terminal[:max(0, len(self._jobs) - self._history_limit)]:
            self._jobs.pop(key, None)

    def _update(self, job_id, values):
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                return
            job.update(values)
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
            elif job.get("status") not in ("completed", "failed"):
                job["asset_progress_percent"] = None
                job["eta_seconds"] = None

    def _run(self, job_id, function, args, kwargs):
        self._update(job_id, {
            "status": "running",
            "stage": "starting",
            "message": "Starting download..."
        })

        def report_progress(event):
            if isinstance(event, dict):
                self._update(job_id, event)

        try:
            result = function(
                *args,
                progress_callback=report_progress,
                **kwargs
            )
        except Exception as error:
            self._update(job_id, {
                "status": "failed",
                "stage": "failed",
                "message": "Download failed.",
                "error": str(error)
            })
        else:
            error_count = result.get("errors", 0) if isinstance(result, dict) else 0
            message = (
                f"Download finished with {error_count} error(s)."
                if error_count else "Download completed successfully."
            )
            self._update(job_id, {
                "status": "completed",
                "stage": "completed",
                "message": message,
                "progress_percent": 100,
                "asset_progress_percent": 100,
                "eta_seconds": 0,
                "result": result
            })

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
