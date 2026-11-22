"""Console-safe diagnostic output for Windows and other legacy terminals."""

import sys


def safe_print(*values, sep=" ", end="\n", file=None, flush=False):
    """Write diagnostics without letting an unsupported character abort a task."""
    stream = file if file is not None else sys.stdout
    message = sep.join(str(value) for value in values) + end
    encoding = getattr(stream, "encoding", None) or "utf-8"
    try:
        stream.write(message)
    except UnicodeEncodeError:
        safe_message = message.encode(encoding, errors="backslashreplace").decode(encoding)
        stream.write(safe_message)
    if flush and hasattr(stream, "flush"):
        stream.flush()
