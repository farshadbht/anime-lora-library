"""Cooperative pause/cancel signals shared by all download operations."""
from threading import Condition


class DownloadCancelled(Exception):
    """Raised when a user cancels a download."""


class DownloadNetworkError(RuntimeError):
    """Raised when repeated network or authentication errors stop a job."""


class DownloadControl:
    """Thread-safe control for a single download job."""

    def __init__(self):
        self._condition = Condition()
        self._paused = False
        self._cancelled = False
        self._sealed = False

    @property
    def pause_requested(self):
        with self._condition:
            return self._paused and not self._cancelled

    @property
    def cancelled(self):
        with self._condition:
            return self._cancelled

    @property
    def sealed(self):
        with self._condition:
            return self._sealed

    def seal(self):
        """Make the final library-registration phase non-interruptible."""
        with self._condition:
            if self._cancelled:
                raise DownloadCancelled("Download cancelled by user.")
            self._sealed = True
            self._paused = False
            self._condition.notify_all()

    def pause(self):
        with self._condition:
            if self._cancelled or self._sealed:
                return False
            self._paused = True
            self._condition.notify_all()
            return True

    def resume(self):
        with self._condition:
            if self._cancelled or self._sealed:
                return False
            self._paused = False
            self._condition.notify_all()
            return True

    def cancel(self):
        with self._condition:
            if self._sealed:
                return False
            self._cancelled = True
            self._paused = False
            self._condition.notify_all()
            return True

    def checkpoint(self):
        """Wait while paused and raise promptly when cancellation is requested."""
        with self._condition:
            while self._paused and not self._cancelled:
                self._condition.wait()
            if self._cancelled:
                raise DownloadCancelled("Download cancelled by user.")

    def raise_if_cancelled(self):
        with self._condition:
            if self._cancelled:
                raise DownloadCancelled("Download cancelled by user.")
