import io

from console_output import safe_print


class StrictEncodedStream:
    def __init__(self, encoding):
        self.encoding = encoding
        self.buffer = io.BytesIO()

    def write(self, value):
        encoded = value.encode(self.encoding, errors="strict")
        self.buffer.write(encoded)

    def flush(self):
        pass

    def getvalue(self):
        return self.buffer.getvalue().decode(self.encoding)


def test_safe_print_handles_japanese_metadata_on_legacy_console():
    stream = StrictEncodedStream("cp1252")

    safe_print("Model name:", "アクア", file=stream)
    safe_print("Version name:", "ウィズ", file=stream)

    output = stream.getvalue()
    assert "Model name:" in output
    assert "Version name:" in output
    assert "\\u30a2" in output
    assert "\\u30a6" in output
