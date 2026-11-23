from pathlib import Path
import json
import os
import sys
import threading
from urllib.request import urlopen

import webview

# Project locations
if getattr(sys, "frozen", False):
    PROJECT_ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent)).resolve()
else:
    PROJECT_ROOT = Path(__file__).resolve().parent.parent

os.environ.setdefault("ANIME_LORA_HOME", str(PROJECT_ROOT))
if getattr(sys, "frozen", False):
    local_app_data = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    default_data_root = local_app_data / "Anime LoRA Library"
else:
    default_data_root = PROJECT_ROOT
os.environ.setdefault("ANIME_LORA_DATA", str(default_data_root))
SRC = PROJECT_ROOT / "src"

sys.path.insert(0, str(SRC))

import library_server


HOST = "127.0.0.1"
PORT = 8765
LIBRARY_URL = f"http://{HOST}:{PORT}/downloads/index.html"


def server_already_running():
    """Reuse the port only when it serves this application's local API."""
    try:
        with urlopen(f"http://{HOST}:{PORT}/app-settings", timeout=0.5) as response:
            if response.status != 200:
                return False
            payload = json.loads(response.read().decode("utf-8"))
            return (
                isinstance(payload, dict)
                and payload.get("success") is True
                and isinstance(payload.get("download_directory"), str)
            )
    except (OSError, ValueError, UnicodeError):
        return False


class DesktopApi:
    """Small native bridge for folder selection in the PyWebView desktop shell."""

    def select_folder(self):
        try:
            selected = webview.windows[0].create_file_dialog(webview.FOLDER_DIALOG)
            return selected[0] if selected else ""
        except Exception as error:
            print(f"Folder picker failed: {error}")
            return ""


def main():
    print("Preparing Anime LoRA Library...")

    os.chdir(PROJECT_ROOT)

    # Create missing data folders and default files safely.
    library_server.initialize_data()

    # Refresh both offline HTML pages.
    library_server.generate()

    server = None

    if server_already_running():
        print("Existing library server detected. Reusing it.")
    else:
        print("Starting library server...")

        from http.server import ThreadingHTTPServer

        try:
            server = ThreadingHTTPServer(
                (HOST, PORT),
                library_server.LibraryHandler
            )
        except OSError as error:
            raise RuntimeError(
                f"Cannot start Anime LoRA Library because {HOST}:{PORT} is already in use "
                "by another application."
            ) from error

        server_thread = threading.Thread(
            target=server.serve_forever,
            daemon=True
        )
        server_thread.start()

        print("Library server started.")

    try:
        print("Opening desktop application...")

        window = webview.create_window(
            title="Anime LoRA Library",
            url=LIBRARY_URL,
            width=1400,
            height=900,
            min_size=(960, 640),
            background_color="#17171d",
            js_api=DesktopApi()
        )

        webview.start()

    finally:
        if server is not None:
            print("Stopping library server...")
            server.shutdown()
            server.server_close()

        print("Anime LoRA Library closed.")


if __name__ == "__main__":
    main()
