"""Exercise the art-coach HTTP handler with fake and installed interpreters."""

from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.client import HTTPResponse
import json
import os
from pathlib import Path
import runpy
import socket
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore
from time import monotonic, sleep
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zlib


WORK = Path(__file__).resolve().parent
PREVIEW = runpy.run_path(str(WORK.parent / "outputs" / "preview-canvas.py"))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
HOST = "127.0.0.1:9"
ORIGIN = f"http://{HOST}"
PNG = b"\x89PNG\r\n\x1a\n"


def rgba_png(width, height, opacity=192, *, depth=8):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    def pixel(x, y):
        alpha = 0 if min(x, y, width - 1 - x, height - 1 - y) < 2 else opacity
        rgb = (65 + x % 100, 55 + y % 130, 132)
        if depth == 16:
            return struct.pack(">4H", *(component * 257 for component in rgb), alpha)
        return bytes((*rgb, alpha))

    def scanline(y):
        return b"\0" + b"".join(pixel(x, y) for x in range(width))

    compress = zlib.compressobj()
    repeated = scanline(2) if height >= 256 else None
    rows = [compress.compress(repeated if repeated and 2 <= y < height - 2 else scanline(y))
            for y in range(height)]
    rows.append(compress.flush())
    header = struct.pack(">IIBBBBB", width, height, depth, 6, 0, 0, 0)
    return PNG + chunk(b"IHDR", header) + chunk(b"IDAT", b"".join(rows)) + chunk(b"IEND", b"")


def png_size(data):
    if not data.startswith(PNG) or len(data) < 33:
        raise ValueError("bad test PNG")
    return struct.unpack_from(">II", data, 16)


def request_body(raw=None, image_type="png", **changes):
    if raw is None:
        raw = rgba_png(64, 80)
    source = {"dataUrl": f"data:image/{image_type};base64," + b64encode(raw).decode("ascii")}
    return {"version": 1, "source": source, **changes}


@contextmanager
def open_request(data=None, *, method="POST", path="/art-coach", host=HOST, origin=ORIGIN,
                 content_type="application/json", length=None, timeout=10):
    body = b"" if data is None else data if isinstance(data, bytes) else json.dumps(data).encode()
    headers = [f"{method} {path} HTTP/1.1", f"Host: {host}", f"Content-Type: {content_type}",
               f"Content-Length: {len(body) if length is None else length}"]
    if origin is not None:
        headers.append(f"Origin: {origin}")
    server, client = socket.socketpair()

    def serve():
        with server:
            PREVIEW(server, ("127.0.0.1", 12345), SimpleNamespace(server_port=9))

    with ThreadPoolExecutor(max_workers=1) as workers:
        future = workers.submit(serve)
        with client:
            client.settimeout(timeout)
            client.sendall("\r\n".join(headers).encode() + b"\r\n\r\n" + body)
            yield client
        future.result(timeout=5)


def request(data=None, **options):
    with open_request(data, **options) as client, HTTPResponse(client) as response:
        response.begin()
        content = response.read()
        if response.headers.get_content_type() == "application/json":
            content = json.loads(content)
        return response.status, response.headers, content


def fake_interpreter(control):
    mode = (control / "mode").read_text()
    if sys.argv[1] == "-c":
        if len(sys.argv) == 3:
            with (control / "imports").open("a") as count:
                count.write("check\n")
            return int(mode == "unready")
        source, source_format, max_side, max_pixels, *result = sys.argv[3:]
        raw = Path(source).read_bytes()
        try:
            if source_format != "PNG":
                return 2
            width, height = png_size(raw)
        except ValueError:
            return 2
        if max(width, height) > int(max_side) or width * height > int(max_pixels):
            return 3
        if result and Path(result[0]).read_bytes() != raw:
            # The fake renderer only changes dimensions or alpha.
            return 4
        return 0

    script, source, output_flag, outdir, *options = sys.argv[1:]
    assert script == "scripts/redraw.py" and output_flag == "-o"
    assert Path.cwd() == CONFIG["ART_COACH_VENDOR"]
    assert Path(outdir).name == "pass"
    assert Path(source).parent == Path(os.environ["TMPDIR"])
    assert os.environ["PYTHONDONTWRITEBYTECODE"] == "1"
    assert "ART_COACH_TEST_SECRET" not in os.environ
    (control / "options").write_text(json.dumps(options))
    if mode == "failure":
        print("Internal traceback details", file=sys.stderr)
        print("RuntimeError: simulated failure '/Users/Private Name/secret.png' at C:\\Private\\source.py",
              file=sys.stderr)
        return 1
    if mode == "hang":
        with (control / "liveness").open("wb", buffering=0) as pipe:
            child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"],
                                     pass_fds=(pipe.fileno(),))
        (control / "children").write_text(f"{os.getpid()} {child.pid}")
        sleep(60)
    outdir = Path(outdir)
    outdir.mkdir()
    raw = Path(source).read_bytes()
    width, height = png_size(raw)
    if mode == "size":
        raw = rgba_png(width + 1, height)
    elif mode == "alpha":
        raw = rgba_png(width, height, opacity=200)
    (outdir / "result.png").write_bytes(raw)
    return 0


class FakeArtCoachTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.control = Path(temporary.name)
        self.cache = self.control / "cache"
        self.cache.mkdir()
        liveness = self.control / "liveness"
        os.mkfifo(liveness)
        self.liveness = os.open(liveness, os.O_RDONLY | os.O_NONBLOCK)
        self.addCleanup(os.close, self.liveness)
        self.python = self.control / "fake-python"
        self.python.write_text(
            f"#!{sys.executable}\n"
            "from pathlib import Path\n"
            "from runpy import run_path\n"
            f"run = run_path({str(Path(__file__).resolve())!r})['fake_interpreter']\n"
            f"raise SystemExit(run(Path({str(self.control)!r})))\n",
        )
        self.python.chmod(0o700)
        self.set_mode("success")
        config = patch.dict(CONFIG, {
            "CACHE": self.cache, "ART_COACH_VENV": self.control / ".missing-venv",
            "ART_COACH_SLOT": BoundedSemaphore(1), "ART_COACH_CHECK_CACHE": {},
            "GENERATION_SLOT": BoundedSemaphore(1),
        })
        environment = patch.dict(os.environ, {
            "CANVAS_ART_COACH_PYTHON": str(self.python), "ART_COACH_TEST_SECRET": "test value",
        })
        for change in (config, environment):
            change.start()
            self.addCleanup(change.stop)

    def tearDown(self):
        self.assertEqual(list(self.cache.iterdir()), [])

    def set_mode(self, mode):
        (self.control / "mode").write_text(mode)

    def assert_error(self, status, data=None, **options):
        actual, headers, message = request(request_body() if data is None else data, **options)
        self.assertEqual(actual, status, message)
        self.assertEqual(headers.get_content_type(), "application/json")
        self.assertRegex(message["error"], r"[\u4e00-\u9fff]")
        return message["error"]

    def test_success_uses_defaults_and_its_own_slot(self):
        status, _, reply = request(method="GET", path="/art-coach/status", origin=None)
        self.assertEqual((status, reply), (200, {"ready": True, "version": "27f03d1", "reason": ""}))
        self.assertTrue(CONFIG["GENERATION_SLOT"].acquire(blocking=False))
        try:
            raw = rgba_png(64, 80)
            status, headers, result = request(request_body(raw))
        finally:
            CONFIG["GENERATION_SLOT"].release()
        self.assertEqual((status, headers.get_content_type(), result), (200, "image/png", raw))
        self.assertEqual(headers["X-Art-Coach-Version"], "27f03d1")
        self.assertGreater(float(headers["X-Art-Coach-Seconds"]), 0)
        self.assertEqual(json.loads((self.control / "options").read_text()),
                         ["--strength", "0.65", "--highlight", "artist"])
        status, _, _ = request(request_body(strength=0.3, highlight="keep", protectEyes=False))
        self.assertEqual(status, 200)
        self.assertEqual(json.loads((self.control / "options").read_text()),
                         ["--strength", "0.3", "--highlight", "keep", "--no-protect-eyes"])
        self.assertEqual((self.control / "imports").read_text(), "check\n")

    def test_rejects_invalid_parameters_and_foreign_requests(self):
        for data in (b"{", request_body(version=True), request_body(version=1.0),
                     request_body(strength=0.29), request_body(strength=1.01),
                     request_body(strength=True), request_body(strength=float("nan")),
                     request_body(strength="0.65"), request_body(highlight=[]),
                     request_body(highlight="other"), request_body(protectEyes=1),
                     request_body(source=None), request_body(b"bad bytes"),
                     request_body(image_type="gif"),
                     request_body(source={"dataUrl": "data:image/png;base64,??"})):
            with self.subTest(data=data if isinstance(data, bytes) else list(data)):
                self.assert_error(400, data)
        self.assert_error(400, b"", path="/art-coach?v=1", length=1)
        self.assert_error(400, b"", path="/art-coach?", length=1)
        self.assert_error(400, b"", content_type="text/plain", length=1)
        self.assert_error(403, b"", origin="http://localhost:9", length=1)
        self.assert_error(403, b"", host="localhost:9", length=1)
        self.assertFalse((self.control / "options").exists())

    def test_rejects_oversize_uploads_and_images(self):
        self.assert_error(413, b"", length=CONFIG["ART_COACH_REQUEST_BYTES"] + 1)
        for size in ((4097, 2), (4001, 4000)):
            with self.subTest(size=size):
                message = self.assert_error(413, request_body(rgba_png(*size)))
                self.assertIn("4096", message)
                self.assertIn("1600 万", message)
        self.assertFalse((self.control / "options").exists())

    def test_unready_probe_is_cached_and_recovers_when_interpreter_changes(self):
        self.set_mode("unready")
        status, _, reply = request(method="GET", path="/art-coach/status")
        self.assertEqual(status, 200)
        self.assertFalse(reply["ready"])
        self.assertEqual(reply["version"], "27f03d1")
        self.assertIn("python3 outputs/preview-canvas.py --setup-art-coach", reply["reason"])
        self.assertNotIn(str(self.control), reply["reason"])
        self.assertEqual(self.assert_error(503), reply["reason"])
        self.assertEqual((self.control / "imports").read_text(), "check\n")
        self.set_mode("success")
        modified = self.python.stat().st_mtime_ns + 1_000_000_000
        os.utime(self.python, ns=(modified, modified))
        _, _, reply = request(method="GET", path="/art-coach/status")
        self.assertTrue(reply["ready"])
        self.assertEqual((self.control / "imports").read_text(), "check\ncheck\n")

    def test_algorithm_failure_exposes_only_a_sanitized_last_line(self):
        self.set_mode("failure")
        message = self.assert_error(502)
        self.assertIn("simulated failure", message)
        for private in ("Internal traceback", "Private", "/Users", "secret.png", "source.py"):
            self.assertNotIn(private, message)

    def test_rejects_changed_size_and_alpha(self):
        for mode in ("size", "alpha"):
            with self.subTest(mode=mode):
                self.set_mode(mode)
                self.assertEqual(self.assert_error(502), "精修失败，请重试。")

    def wait_for_children(self):
        until = monotonic() + 5
        while monotonic() < until:
            try:
                parent, child = map(int, (self.control / "children").read_text().split())
                self.assertEqual(os.getpgid(parent), parent)
                self.assertEqual(os.getpgid(child), parent)
                with self.assertRaises(BlockingIOError):
                    os.read(self.liveness, 1)
                return parent, child
            except (FileNotFoundError, ValueError):
                sleep(0.02)
        self.fail("The fake redraw process did not launch a child.")

    def assert_children_stopped(self, pids):
        until = monotonic() + 3
        while monotonic() < until:
            try:
                # Only the child holds the write end, so EOF proves it was terminated.
                if os.read(self.liveness, 1) == b"":
                    with self.assertRaises(ProcessLookupError):
                        os.getpgid(pids[0])
                    return
            except BlockingIOError:
                sleep(0.03)
        self.fail(f"Redraw processes still running: {pids}")

    def test_timeout_terminates_process_group_and_rejects_overlap(self):
        self.set_mode("hang")
        with patch.dict(CONFIG, {"ART_COACH_TIMEOUT": 3}):
            with ThreadPoolExecutor(max_workers=1) as workers:
                future = workers.submit(request, request_body())
                pids = self.wait_for_children()
                self.assertEqual(self.assert_error(429, b"", length=1), "已有精修任务在运行，请等它完成后重试。")
                status, _, reply = future.result(timeout=8)
        self.assertEqual((status, reply), (504, {"error": "精修超时（超过 120 秒），可以调小图片或重试。"}))
        self.assert_children_stopped(pids)
        self.assertEqual(list(self.cache.iterdir()), [])
        self.set_mode("success")
        self.assertEqual(request(request_body())[0], 200)

    def test_disconnect_terminates_process_group(self):
        self.set_mode("hang")
        with open_request(request_body()):
            pids = self.wait_for_children()
        self.assert_children_stopped(pids)
        self.assertEqual(list(self.cache.iterdir()), [])
        self.set_mode("success")
        self.assertEqual(request(request_body())[0], 200)


class RealArtCoachTests(unittest.TestCase):
    def test_real_png_jpeg_and_webp(self):
        python = CONFIG["art_coach_python"]()
        if python is None:
            self.skipTest("SKIP: 精修环境未就绪，运行 python3 outputs/preview-canvas.py --setup-art-coach")
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            cache = root / "cache"
            cache.mkdir()
            transparent = root / "source.png"
            transparent.write_bytes(rgba_png(96, 128))
            subprocess.run(
                [str(python), "-c", "from PIL import Image; import sys\n"
                 "with Image.open(sys.argv[1]) as png:\n"
                 "    png.convert('RGB').save(sys.argv[2])\n"
                 "    png.save(sys.argv[3], lossless=True)",
                 str(transparent), str(root / "source.jpeg"), str(root / "source.webp")],
                check=True, timeout=10,
            )
            with patch.dict(CONFIG, {"CACHE": cache}):
                for source in sorted(root.glob("source.*")):
                    with self.subTest(format=source.suffix):
                        status, headers, result = request(
                            request_body(source.read_bytes(), source.suffix[1:]), timeout=130,
                        )
                        self.assertEqual(status, 200, result if isinstance(result, dict) else None)
                        self.assertEqual(headers["X-Art-Coach-Version"], "27f03d1")
                        self.assertEqual(png_size(result), (96, 128))
                        output = root / "result.png"
                        output.write_bytes(result)
                        subprocess.run(
                            [str(python), "-c", "from PIL import Image; import sys\n"
                             "with Image.open(sys.argv[1]) as src, Image.open(sys.argv[2]) as dst:\n"
                             "    assert dst.format == 'PNG' and src.size == dst.size\n"
                             "    if 'A' in src.getbands():\n"
                             "        assert 'A' in dst.getbands()\n"
                             "        assert src.getchannel('A').tobytes() == dst.getchannel('A').tobytes()",
                             str(source), str(output)], check=True, timeout=10,
                        )
                        print(f"真实精修 {source.suffix[1:].upper()} 96×128: "
                              f"{headers['X-Art-Coach-Seconds']} 秒", flush=True)
                        self.assertEqual(list(cache.iterdir()), [])

    def test_real_rejects_alpha_precision_loss(self):
        if CONFIG["art_coach_python"]() is None:
            self.skipTest("SKIP: 精修环境未就绪")
        with TemporaryDirectory() as temporary, patch.dict(CONFIG, {"CACHE": Path(temporary)}):
            # 32769 cannot be represented exactly in the algorithm's 8-bit output.
            status, _, result = request(request_body(rgba_png(96, 128, 32769, depth=16)))
            self.assertEqual((status, result), (502, {"error": "精修失败，请重试。"}))
            self.assertEqual(list(Path(temporary).iterdir()), [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
