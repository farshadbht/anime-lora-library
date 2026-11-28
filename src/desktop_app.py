from pathlib import Path
import base64
import html
import os
import socket
import sys
import threading
import time

import webview

# Keep immutable application assets separate from writable user data.
if getattr(sys, "frozen", False):
    INSTALL_ROOT = Path(sys.executable).resolve().parent
    PROJECT_ROOT = Path(getattr(sys, "_MEIPASS", INSTALL_ROOT)).resolve()
    SRC = INSTALL_ROOT / "src"
    sys.path.insert(0, str(SRC))
    from user_data import prepare_user_data
    DATA_ROOT = prepare_user_data(INSTALL_ROOT)
    os.environ["ANIME_LORA_HOME"] = str(PROJECT_ROOT)
    os.environ["ANIME_LORA_DATA"] = str(DATA_ROOT)
else:
    PROJECT_ROOT = Path(__file__).resolve().parent.parent
    SRC = PROJECT_ROOT / "src"
    sys.path.insert(0, str(SRC))
    os.environ.setdefault("ANIME_LORA_HOME", str(PROJECT_ROOT))
    os.environ.setdefault("ANIME_LORA_DATA", str(PROJECT_ROOT))


import library_server


HOST = "127.0.0.1"
PORT = 8765
LIBRARY_URL = f"http://{HOST}:{PORT}/downloads/index.html"

OWNED_SERVER = None

APP_LOGO_PATH = PROJECT_ROOT / "assets" / "app_logo.png"
APP_LOGO_DATA_URI = "data:image/png;base64," + base64.b64encode(APP_LOGO_PATH.read_bytes()).decode("ascii")


SPLASH_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Anime LoRA Library</title>
<style>
* { box-sizing: border-box; }
html, body { width: 100%; height: 100%; margin: 0; }
body {
    display: grid;
    place-items: center;
    overflow: hidden;
    background: #17171d;
    color: #eeeef4;
    font-family: Arial, sans-serif;
}
.splash { width: min(500px, 88vw); text-align: center; }
.app-logo { display:block; width:min(100%, 420px); height:auto; max-height:310px; object-fit:contain; margin:0 auto 22px; }
.mark {
    display: grid;
    place-items: center;
    width: 76px;
    height: 76px;
    margin: 0 auto 24px;
    border: 1px solid #68449a;
    border-radius: 22px;
    background: #292438;
    color: #d9c1f4;
    font-size: 30px;
    font-weight: bold;
    box-shadow: 0 12px 40px #0005;
}
h1 { margin: 0; font-size: 23px; letter-spacing: .2px; }
p { margin: 10px 0 25px; color: #9995a6; font-size: 13px; }
.track { width: 100%; height: 5px; overflow: hidden; border-radius: 8px; background: #302d39; }
.track::after {
    display: block; width: 100%; height: 100%; border-radius: inherit;
    background: linear-gradient(90deg, #68449a, #c9a7ff);
    content: ""; transform: scaleX(0); transform-origin: left;
    animation: loading 5s linear forwards;
}
@keyframes loading { to { transform: scaleX(1); } }
#status { margin-top: 13px; color: #777382; font-size: 11px; }
</style>
</head>
<body>
<main class="splash">
    <img class="app-logo" src="__APP_LOGO_DATA_URI__" alt="Anime LoRA Library">
    <h1>Anime LoRA Library</h1>
    <p>Your collection is getting ready.</p>
    <div class="track" role="progressbar" aria-label="Loading"></div>
    <div id="status">Preparing your library...</div>
</main>
</body>
</html>
""".replace("__APP_LOGO_DATA_URI__", APP_LOGO_DATA_URI)


def server_already_running():
    try:
        with socket.create_connection((HOST, PORT), timeout=0.5):
            return True
    except OSError:
        return False


def initialize_application(window):
    """Prepare local data and the HTTP server while the splash screen is visible."""
    global OWNED_SERVER
    try:
        splash_started = time.monotonic()
        os.chdir(PROJECT_ROOT)
        library_server.initialize_data()
        library_server.generate()

        if server_already_running():
            print("Existing library server detected. Reusing it.")
        else:
            print("Starting library server...")
            from http.server import ThreadingHTTPServer

            OWNED_SERVER = ThreadingHTTPServer(
                (HOST, PORT),
                library_server.LibraryHandler
            )
            server_thread = threading.Thread(
                target=OWNED_SERVER.serve_forever,
                daemon=True,
                name="anime-lora-library-server"
            )
            server_thread.start()

        remaining_splash_time = 5.0 - (time.monotonic() - splash_started)
        if remaining_splash_time > 0:
            time.sleep(remaining_splash_time)
        window.load_url(LIBRARY_URL)
    except Exception as error:
        print(f"Could not start Anime LoRA Library: {error}")
        error_message = html.escape(str(error))
        window.load_html(f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Startup error</title>
<style>
body {{ margin:0; padding:48px; background:#17171d; color:#eeeef4; font:14px Arial,sans-serif; }}
main {{ max-width:680px; margin:auto; padding:24px; background:#22222b; border:1px solid #594044; border-radius:10px; }}
h1 {{ color:#e6a0a0; font-size:20px; }}
p {{ color:#bbb; line-height:1.6; overflow-wrap:anywhere; }}
</style></head>
<body><main><h1>Anime LoRA Library could not start</h1>
<p>{error_message}</p>
<p>Close the application and try again. Your existing library files have not
been intentionally removed or replaced by this startup screen.</p></main></body></html>""")
        if OWNED_SERVER is not None:
            OWNED_SERVER.shutdown()
            OWNED_SERVER.server_close()
            OWNED_SERVER = None
        raise


def shutdown_owned_server():
    """Stop only the HTTP server instance owned by this desktop process."""
    global OWNED_SERVER
    if OWNED_SERVER is not None:
        OWNED_SERVER.shutdown()
        OWNED_SERVER.server_close()
        OWNED_SERVER = None


def get_initial_window_size():
    """Choose a useful window size that fits the current display without maximizing."""
    try:
        import ctypes
        screen_width = ctypes.windll.user32.GetSystemMetrics(0)
        screen_height = ctypes.windll.user32.GetSystemMetrics(1)
    except (AttributeError, OSError):
        screen_width, screen_height = 1366, 768

    width = max(800, min(1900, int(screen_width * 0.96)))
    height = max(560, min(1200, int(screen_height * 0.94)))
    return width, height, (min(720, width), min(480, height))



class DesktopApi:
    """Expose native desktop actions to the local library pages."""

    def __init__(self):
        self.window = None

    def select_destination_folder(self):
        """Open the operating system folder picker and return its selected path."""
        if self.window is None:
            raise RuntimeError("The desktop window is not ready.")
        selected = self.window.create_file_dialog(webview.FileDialog.FOLDER)
        if not selected:
            return None
        if isinstance(selected, (list, tuple)):
            return str(selected[0]) if selected else None
        return str(selected)


def main():
    print("Launching Anime LoRA Library...")
    width, height, min_size = get_initial_window_size()
    # The library page is loaded through window.load_url from Python. pywebview
    # automatically grants its JS API to Python-loaded pages and loopback origins.
    api = DesktopApi()
    window = webview.create_window(
        title="Anime LoRA Library",
        html=SPLASH_HTML,
        width=width,
        height=height,
        min_size=min_size,
        background_color="#17171d",
        text_select=True,
        confirm_close=True,
    )
    api.window = window
    library_server.set_folder_picker(api.select_destination_folder)
    window.events.closed += shutdown_owned_server
    webview.start(initialize_application, args=(window,))


if __name__ == "__main__":
    main()
