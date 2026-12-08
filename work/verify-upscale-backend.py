"""Exercise the upscale HTTP routes with fake and installed interpreters."""

from base64 import b64decode, b64encode
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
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
from unittest.mock import Mock, patch
from urllib.parse import unquote
import zlib


OUTPUTS = Path(__file__).resolve().parents[1] / "outputs"
PREVIEW = runpy.run_path(str(OUTPUTS / "preview-canvas.py"))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
HOST = "127.0.0.1:9"
ORIGIN = f"http://{HOST}"
PNG = b"\x89PNG\r\n\x1a\n"


def make_png(width, height, alpha=False, *, opaque_rgba=False):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 6 if alpha or opaque_rgba else 2, 0, 0, 0)
    rgb = b"\x51\x72\x90"
    if alpha:
        border = min(10, width // 4, height // 4)
        clear = b"\0" + (rgb + b"\0") * width
        row = (b"\0" + (rgb + b"\0") * border + (rgb + b"\xa0") * (width - 2 * border)
               + (rgb + b"\0") * border)
    else:
        pixel = rgb + b"\xff" if opaque_rgba else rgb
        row = b"\0" + pixel * width
        clear, border = row, 0
    compressor = zlib.compressobj(1)
    rows = (compressor.compress(clear if y < border or y >= height - border else row) for y in range(height))
    return PNG + chunk(b"IHDR", header) + chunk(b"IDAT", b"".join(rows) + compressor.flush()) + chunk(b"IEND", b"")


def png_size(raw):
    if len(raw) < 33 or not raw.startswith(PNG):
        raise ValueError("bad test PNG")
    return struct.unpack_from(">II", raw, 16)


def request_body(raw=None, **changes):
    data_url = "data:image/png;base64," + b64encode(make_png(256, 144) if raw is None else raw).decode()
    return {"version": 1, "source": {"dataUrl": data_url}, "width": 1024, "height": 576, **changes}


@contextmanager
def open_request(data=None, *, method="POST", path="/upscale", host=HOST, origin=ORIGIN,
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


def request(data=None, *, method="POST", **options):
    with open_request(data, method=method, **options) as client, HTTPResponse(client, method=method) as response:
        response.begin()
        content = response.read()
        if content and response.headers.get_content_type() == "application/json":
            content = json.loads(content)
        return response.status, response.headers, content


def fake_interpreter(control):
    mode = (control / "mode").read_text()
    script, *args = sys.argv[1:]
    if script == "-c":
        _, source, image_format, source_pixels_path = args
        assert image_format == "PNG"
        try:
            width, height = png_size(Path(source).read_bytes())
        except ValueError:
            return 2
        Path(source_pixels_path).write_text(str(width * height), encoding="ascii")
        return 0

    assert Path(script) == OUTPUTS / "upscale/run_upscale.py"
    if args == ["--probe"]:
        with (control / "probes").open("a") as counts:
            counts.write("probe\n")
        if mode == "unready":
            return 1
        print("mps")
        return 0

    source, image_format, width, height, preview_side, device, models, original, preview, progress = args
    assert image_format == "PNG" and device == "mps"
    assert (Path(models) / CONFIG["UPSCALE_WEIGHTS_NAME"]).is_file()
    assert Path(original).parent == Path(os.environ["TMPDIR"])
    checks = runpy.run_path(script)
    raw = Path(source).read_bytes()
    width, height = int(width), int(height)
    try:
        checks["validate_source_size"](png_size(raw), (width, height))
    except ValueError:
        return 2
    except checks["SourceError"] as error:
        return error.exit_code
    Path(progress).write_text("0.02\n0.35\n")
    if mode == "failure":
        print("Traceback details that must stay local", file=sys.stderr)
        print("RuntimeError: simulated failure '/Users/Private Name/secret.png' and C:\\Local\\secret.py",
              file=sys.stderr)
        return 1
    if mode == "no-space":
        return 6
    if mode == "hang":
        Path(original).write_bytes(b"partial original")
        Path(preview).write_bytes(b"partial preview")
        with (control / "liveness").open("wb", buffering=0) as pipe:
            child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"],
                                     pass_fds=(pipe.fileno(),))
        (control / "children").write_text(f"{os.getpid()} {child.pid}")
        sleep(60)
    alpha = raw[25] == 6
    limit = min(1, int(preview_side) / max(width, height))
    Path(original).write_bytes(make_png(width + (mode == "bad-output"), height, alpha))
    Path(preview).write_bytes(make_png(max(1, round(width * limit)), max(1, round(height * limit)), alpha))
    return 0


class UpscaleTimeoutTests(unittest.TestCase):
    def test_scales_with_source_and_target_pixels(self):
        for device, expected in (("mps", 458.3232), ("cuda", 458.3232), ("cpu", 2229.6384)):
            with self.subTest(device=device):
                self.assertAlmostEqual(CONFIG["upscale_timeout"](3840 * 2160, 7680 * 3840, device), expected)

    def test_device_caps(self):
        for device, expected in (("mps", 1800), ("cuda", 1800), ("cpu", 2700)):
            with self.subTest(device=device):
                self.assertEqual(CONFIG["upscale_timeout"](64_000_000, 128_000_000, device), expected)


class FakeUpscaleTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.control = Path(temporary.name)
        self.cache = self.control / "cache"
        self.cache.mkdir()
        self.weights = self.control / CONFIG["UPSCALE_WEIGHTS_NAME"]
        self.weights.write_bytes(b"fake test weights")
        fifo = self.control / "liveness"
        os.mkfifo(fifo)
        self.liveness = os.open(fifo, os.O_RDONLY | os.O_NONBLOCK)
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
        for change in (patch.dict(CONFIG, {
            "CACHE": self.cache, "UPSCALE_VENV": self.control / ".missing-venv",
            "UPSCALE_WEIGHTS": self.weights, "UPSCALE_WEIGHTS_SHA256": sha256(self.weights.read_bytes()).hexdigest(),
            "UPSCALE_SLOT": BoundedSemaphore(1), "UPSCALE_CHECK_CACHE": {}, "UPSCALE_WEIGHTS_CACHE": {},
            "GENERATION_SLOT": BoundedSemaphore(1), "ART_COACH_SLOT": BoundedSemaphore(1),
        }), patch.dict(os.environ, {"CANVAS_UPSCALE_PYTHON": str(self.python)})):
            change.start()
            self.addCleanup(change.stop)

    def tearDown(self):
        self.assertEqual(list(self.cache.glob("upscale-*")), [])
        self.assertEqual(self.get("/upscale/progress")[2], {"running": False, "progress": 0, "elapsedSeconds": 0})

    def set_mode(self, mode):
        (self.control / "mode").write_text(mode)

    def get(self, path, **options):
        return request(method="GET", path=path, origin=None, **options)

    def assert_error(self, status, data=None, **options):
        actual, headers, message = request(request_body() if data is None else data, **options)
        self.assertEqual(actual, status, message)
        self.assertEqual(headers.get_content_type(), "application/json")
        self.assertRegex(message["error"], r"[\u4e00-\u9fff]")
        return message["error"]

    def test_invalid_parameters_and_request_headers(self):
        for label, data in {
            "json": b"{", "version": request_body(version=True), "width": request_body(width=1024.0),
            "negative": request_body(height=-1), "side": request_body(width=16385),
            "pixels": request_body(width=15360, height=9217), "smaller": request_body(width=255),
            "preview": request_body(previewSide=4097), "missing source": request_body(source=None),
            "bad data URL": request_body(source={"dataUrl": "data:image/png;base64,??"}),
            "decode": request_body(b"not an image"), "bad id": request_body(source={"originalId": "../x"}),
        }.items():
            with self.subTest(label=label):
                self.assert_error(400, data)
        self.assertIn("放大倍数过大", self.assert_error(400, request_body(width=2049)))
        for options in ({"path": "/upscale?"}, {"path": "/upscale?v=1"}, {"content_type": "text/plain"}):
            self.assert_error(400, b"", length=1, **options)
        for options in ({"host": "localhost:9"}, {"origin": "https://example.com"}, {"origin": None}):
            self.assert_error(403, b"", length=1, **options)

    def test_missing_and_oversized_sources(self):
        self.assert_error(404, request_body(source={"originalId": "0" * 32}))
        self.assert_error(413, b"", length=CONFIG["UPSCALE_REQUEST_BYTES"] + 1)
        self.assert_error(413, request_body(b"x" * (CONFIG["RELIGHT_SOURCE_BYTES"] + 1)))
        for size in ((8193, 1), (8001, 4000)):
            with self.subTest(size=size):
                self.assert_error(413, request_body(make_png(*size)))
        self.assertEqual(self.get("/originals")[2], {"count": 0, "bytes": 0})

    def test_unready_status_cache_and_weight_recheck(self):
        self.set_mode("unready")
        status, _, reply = self.get("/upscale/status")
        self.assertEqual(status, 200)
        self.assertFalse(reply["ready"])
        self.assertIsNone(reply["device"])
        self.assertIn(CONFIG["UPSCALE_SETUP_COMMAND"], reply["reason"])
        self.assertNotIn(str(self.control), reply["reason"])
        self.assertEqual(self.assert_error(503), reply["reason"])
        self.assertEqual((self.control / "probes").read_text(), "probe\n")
        self.set_mode("success")
        modified = self.python.stat().st_mtime_ns + 1_000_000_000
        os.utime(self.python, ns=(modified, modified))
        self.assertEqual(self.get("/upscale/status")[2], {"ready": True, "device": "mps", "reason": ""})
        self.weights.write_bytes(b"wrong weights checksum")
        self.assertIn("校验失败", self.get("/upscale/status")[2]["reason"])
        self.assertEqual((self.control / "probes").read_text(), "probe\nprobe\n")

    def test_algorithm_and_disk_errors(self):
        self.set_mode("failure")
        message = self.assert_error(502)
        self.assertIn("simulated failure", message)
        for private in ("Traceback", "Private", "/Users", "secret.png", "secret.py"):
            self.assertNotIn(private, message)
        self.set_mode("bad-output")
        self.assert_error(502)
        with patch.dict(CONFIG, {"upscale_disk_free": lambda path: 1024 * 576 * 6 - 1}):
            self.assert_error(507)
        self.set_mode("no-space")
        self.assert_error(507)
        self.assertEqual(self.get("/originals")[2], {"count": 0, "bytes": 0})

    def test_success_original_download_and_content_reuse(self):
        data = request_body(make_png(256, 144, alpha=True), width=1536, height=864, previewSide=1024)
        with CONFIG["GENERATION_SLOT"], CONFIG["ART_COACH_SLOT"]:
            status, _, result = request(data)
        self.assertEqual(status, 200, result)
        self.assertEqual(set(result), {"originalId", "width", "height", "bytes", "alpha", "seconds", "device", "preview"})
        self.assertEqual((result["width"], result["height"], result["alpha"], result["device"]), (1536, 864, True, "mps"))
        self.assertGreater(result["seconds"], 0)
        preview = result["preview"]
        prefix, encoded = preview["dataUrl"].split(",")
        self.assertEqual(prefix, "data:image/png;base64")
        self.assertEqual(png_size(b64decode(encoded)), (1024, 576))
        self.assertEqual((preview["width"], preview["height"]), (1024, 576))

        identifier = result["originalId"]
        path = f"/originals/{identifier}"
        status, headers, raw = self.get(path)
        self.assertEqual((status, headers.get_content_type(), png_size(raw)), (200, "image/png", (1536, 864)))
        self.assertEqual(int(headers["Content-Length"]), len(raw))
        self.assertEqual(result["bytes"], len(raw))
        self.assertEqual(identifier, sha256(raw).hexdigest()[:32])
        status, headers, body = request(method="HEAD", path=path, origin=None)
        self.assertEqual((status, headers.get_content_type(), body), (200, "image/png", b""))
        self.assertEqual(int(headers["Content-Length"]), len(raw))

        download = path + "?download=..%2F%E5%8E%9F%E5%9B%BE%5Ctest%0D%0A.png"
        for method in ("GET", "HEAD"):
            status, headers, _ = request(method=method, path=download, origin=None)
            self.assertEqual(status, 200)
            self.assertEqual(unquote(headers["Content-Disposition"]), "attachment; filename*=UTF-8''_原图_test__.png")
        for invalid, expected in (("bad%2Fid", 400), ("0" * 32, 404)):
            self.assertEqual(self.get(f"/originals/{invalid}")[0], expected)
            self.assertEqual(request(method="HEAD", path=f"/originals/{invalid}", origin=None)[0], expected)
        self.assertEqual(self.get(path, host="localhost:9")[0], 403)

        originals = self.cache / "originals"
        metadata_path = originals / f"{identifier}.json"
        metadata = json.loads(metadata_path.read_text())
        self.assertEqual({key: metadata[key] for key in ("width", "height", "bytes", "alpha")},
                         {key: result[key] for key in ("width", "height", "bytes", "alpha")})
        self.assertIsNotNone(datetime.fromisoformat(metadata["createdAt"]).tzinfo)
        mtime = metadata_path.stat().st_mtime_ns
        self.assertEqual(request(data)[2]["originalId"], identifier)
        self.assertEqual(request(request_body(source={"originalId": identifier}, width=1536, height=864))[2]["originalId"],
                         identifier)
        self.assertEqual(metadata_path.stat().st_mtime_ns, mtime)
        self.assertEqual(sorted(p.suffix for p in originals.iterdir()), [".json", ".png"])
        self.assertEqual(self.get("/originals")[2], {"count": 1, "bytes": len(raw)})

    def test_streams_originals_over_the_media_size_limit(self):
        originals = self.cache / "originals"
        originals.mkdir()
        identifier = "a" * 32
        size = CONFIG["MAX_MEDIA_BYTES"] + 1
        with (originals / f"{identifier}.png").open("wb") as original:
            original.write(PNG)
            original.truncate(size)
        with open_request(method="GET", path=f"/originals/{identifier}", origin=None) as client:
            with HTTPResponse(client) as response:
                response.begin()
                self.assertEqual(response.status, 200)
                self.assertEqual(int(response.headers["Content-Length"]), size)
                self.assertEqual(response.read(len(PNG)), PNG)

    def wait_for_children(self):
        deadline = monotonic() + 5
        while monotonic() < deadline:
            try:
                parent, child = map(int, (self.control / "children").read_text().split())
                self.assertEqual(os.getpgid(parent), parent)
                self.assertEqual(os.getpgid(child), parent)
                with self.assertRaises(BlockingIOError):
                    os.read(self.liveness, 1)
                return parent, child
            except (FileNotFoundError, ValueError):
                sleep(0.02)
        self.fail("The fake upscale process did not launch a child.")

    def assert_children_stopped(self, pids):
        deadline = monotonic() + 3
        while monotonic() < deadline:
            try:
                if os.read(self.liveness, 1) == b"":
                    with self.assertRaises(ProcessLookupError):
                        os.getpgid(pids[0])
                    return
            except BlockingIOError:
                sleep(0.02)
        self.fail(f"Upscale processes still running: {pids}")

    def test_timeout_progress_and_busy(self):
        self.set_mode("hang")
        timeout = Mock(return_value=3)
        with patch.dict(CONFIG, {"upscale_timeout": timeout}):
            with ThreadPoolExecutor(max_workers=1) as workers:
                future = workers.submit(request, request_body())
                pids = self.wait_for_children()
                progress = self.get("/upscale/progress")[2]
                self.assertTrue(progress["running"])
                self.assertEqual(progress["progress"], 0.35)
                self.assertGreater(progress["elapsedSeconds"], 0)
                self.assertEqual(self.assert_error(429, b"", length=1), "已有放大任务在运行，请等它完成后重试。")
                status, _, reply = future.result(timeout=8)
                self.assertEqual(status, 504)
                self.assertEqual(reply, {"error": "放大超时，可以重试；如果本机没有可用 GPU，会慢很多。"})
        timeout.assert_called_once_with(256 * 144, 1024 * 576, "mps")
        self.assert_children_stopped(pids)
        self.assertEqual(list(self.cache.iterdir()), [])
        self.set_mode("success")
        self.assertEqual(request(request_body())[0], 200)

    def test_disconnect_terminates_group_and_discards_partial_files(self):
        self.set_mode("hang")
        with open_request(request_body()):
            pids = self.wait_for_children()
        self.assert_children_stopped(pids)
        self.assertEqual(list(self.cache.iterdir()), [])


class RealUpscaleTests(unittest.TestCase):
    def test_real_opaque_and_transparent_pngs(self):
        python, device, reason = CONFIG["upscale_environment"]()
        if python is None:
            self.skipTest(f"SKIP: {reason}")
        with TemporaryDirectory() as temporary, patch.dict(CONFIG, {"CACHE": Path(temporary)}):
            cases = (
                ("RGB", (256, 144), (1024, 576), False),
                ("opaque RGBA", (64, 32), (256, 128), False),
                ("transparent RGBA", (200, 200), (800, 800), True),
            )
            for source_mode, source, target, alpha in cases:
                with self.subTest(source_mode=source_mode, source=source, target=target):
                    raw = make_png(*source, alpha=alpha, opaque_rgba=source_mode == "opaque RGBA")
                    status, _, result = request(request_body(raw, width=target[0], height=target[1]), timeout=70)
                    self.assertEqual(status, 200, result if status != 200 else None)
                    self.assertEqual((result["width"], result["height"]), target)
                    self.assertEqual(result["device"], device)
                    self.assertIs(result["alpha"], alpha)
                    original = Path(temporary) / "originals" / f"{result['originalId']}.png"
                    metadata = json.loads(original.with_suffix(".json").read_text())
                    self.assertIs(metadata["alpha"], alpha)
                    preview = b64decode(result["preview"]["dataUrl"].split(",", 1)[1])
                    self.assertEqual(preview[25], 6 if alpha else 2)
                    subprocess.run([str(python), "-c", """
from PIL import Image
import sys
with Image.open(sys.argv[1]) as image:
    image.load()
    assert image.format == 'PNG' and image.size == (int(sys.argv[2]), int(sys.argv[3]))
    if sys.argv[4] == 'True':
        assert image.mode == 'RGBA'
        alpha = image.getchannel('A')
        assert alpha.crop((0, 0, image.width, 40)).getextrema() == (0, 0)
        assert alpha.crop((0, 0, 40, image.height)).getextrema() == (0, 0)
        assert alpha.getpixel((image.width // 2, image.height // 2)) == 160
    else:
        assert image.mode == 'RGB'
""", str(original), *(str(side) for side in target), str(alpha)], check=True, timeout=10)
                    print(f"真实放大 {source_mode} {source[0]}×{source[1]} → {target[0]}×{target[1]} "
                          f"({device}): {result['seconds']:.3f} 秒", flush=True)
            self.assertEqual(list(Path(temporary).glob("upscale-*")), [])

    def test_real_webp_crop_and_jpeg_orientation(self):
        python, _, reason = CONFIG["upscale_environment"]()
        if python is None:
            self.skipTest(f"SKIP: {reason}")
        with TemporaryDirectory() as temporary, patch.dict(CONFIG, {"CACHE": Path(temporary)}):
            root = Path(temporary)
            jpeg, webp = root / "rotated.jpeg", root / "wide.webp"
            subprocess.run([str(python), "-c", """
from PIL import Image
import sys
jpeg = Image.new('RGB', (32, 64), 'blue')
exif = jpeg.getexif()
exif[274] = 6
jpeg.save(sys.argv[1], exif=exif)
webp = Image.new('RGBA', (96, 48), (220, 20, 20, 0))
webp.paste((20, 210, 30, 190), (24, 0, 72, 48))
webp.save(sys.argv[2], lossless=True)
""", str(jpeg), str(webp)], check=True, timeout=10)
            for path, size in ((jpeg, (64, 32)), (webp, (480, 480))):
                with self.subTest(format=path.suffix):
                    url = f"data:image/{path.suffix[1:]};base64," + b64encode(path.read_bytes()).decode()
                    data = request_body(source={"dataUrl": url}, width=size[0], height=size[1])
                    status, _, result = request(data, timeout=70)
                    self.assertEqual(status, 200, result if status != 200 else None)
                    self.assertEqual((result["width"], result["height"]), size)
                    self.assertEqual(result["alpha"], path == webp)
                    if path == webp:
                        output = root / "originals" / f"{result['originalId']}.png"
                        subprocess.run([str(python), "-c", """
from PIL import Image
import sys
with Image.open(sys.argv[1]) as image:
    assert image.getchannel('A').getextrema() == (190, 190)
""", str(output)], check=True, timeout=10)


if __name__ == "__main__":
    unittest.main(verbosity=2)
