"""Exercise /keypoints on loopback with local Vision and no model connections."""

from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import runpy
import struct
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import Mock, patch
import zlib


PREVIEW = runpy.run_path(str(Path(__file__).resolve().parents[1] / "outputs" / "preview-canvas.py"))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__


def make_png(width=64, height=40, *, orientation=None):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    exif = b""
    if orientation is not None:
        tiff = b"MM\x00*\x00\x00\x00\x08" + struct.pack(">HHHIH", 1, 0x0112, 3, 1, orientation) + b"\0" * 6
        exif = chunk(b"eXIf", tiff)
    rows = [(b"\0" + b"\xe0\x40\x40" * (width // 2) + b"\x40\xc0\x40" * (width - width // 2)),
            (b"\0" + b"\x40\x40\xe0" * (width // 2) + b"\xe0\xc0\x40" * (width - width // 2))]
    pixels = zlib.compress(rows[0] * (height // 2) + rows[1] * (height - height // 2))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + exif + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")


PNG = make_png()


class KeypointsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temporary = TemporaryDirectory()
        cls.addClassCleanup(temporary.cleanup)
        cls.cache = Path(temporary.name)
        cls.vision_client = Mock(side_effect=AssertionError("/keypoints 不应调用视觉模型"))
        config = patch.dict(CONFIG, {"CACHE": cls.cache, "MagpieVisionClient": cls.vision_client})
        config.start()
        cls.addClassCleanup(config.stop)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), PREVIEW)
        cls.addClassCleanup(cls.server.server_close)
        thread = Thread(target=cls.server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join, 5)
        cls.addClassCleanup(cls.server.shutdown)

    def tearDown(self):
        self.vision_client.assert_not_called()

    def post(self, body=PNG, query="", **headers):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=90)
        try:
            connection.request("POST", "/keypoints" + query, body, {
                "Origin": f"http://127.0.0.1:{self.server.server_port}",
                "Content-Type": "application/octet-stream",
            } | headers)
            with connection.getresponse() as response:
                self.assertEqual(response.headers.get_content_type(), "application/json")
                return response.status, json.load(response)
        finally:
            connection.close()

    def assert_coordinates(self, values, count):
        self.assertIsInstance(values, list)
        self.assertEqual(len(values), count)
        for value in values:
            self.assertIn(type(value), (int, float))
            self.assertTrue(0 <= value <= 1, values)

    def assert_pose_result(self, result, width, height):
        self.assertEqual(set(result), {"width", "height", "bodies", "humans"})
        self.assertEqual((result["width"], result["height"]), (width, height))
        self.assertIsInstance(result["bodies"], list)
        self.assertLessEqual(len(result["bodies"]), 4)
        for body in result["bodies"]:
            self.assertEqual(set(body), {"points"})
            self.assertIsInstance(body["points"], dict)
            for values in body["points"].values():
                self.assert_coordinates(values, 3)
        self.assertIsInstance(result["humans"], list)
        for box in result["humans"]:
            self.assert_coordinates(box, 4)

    def test_generated_png_with_and_without_exif_rotation(self):
        # The description slot must never block local pose detection.
        with CONFIG["DESCRIBE_IMAGE_SLOT"]:
            for image, dimensions in ((PNG, (64, 40)), (make_png(orientation=6), (40, 64))):
                with self.subTest(dimensions=dimensions):
                    status, result = self.post(image)
                    self.assertEqual(status, 200, result)
                    self.assert_pose_result(result, *dimensions)

    def test_rejects_query_and_cross_origin(self):
        self.assertEqual(self.post(query="?mode=points")[0], 400)
        self.assertEqual(self.post(Origin="http://example.invalid")[0], 403)
        self.assertEqual(self.post(Host="example.invalid")[0], 403)

    def test_rejects_non_image_bytes_wrong_type_and_oversize(self):
        self.assertEqual(self.post(b"not an image")[0], 422)
        self.assertEqual(self.post(**{"Content-Type": "image/png"})[0], 415)
        self.assertEqual(self.post(**{"Content-Length": str(CONFIG["DESCRIBE_IMAGE_BYTES"] + 1)})[0], 413)

    def test_reports_busy_without_waiting(self):
        with CONFIG["KEYPOINTS_SLOT"]:
            status, result = self.post()
        self.assertEqual(status, 429)
        self.assertIn("稍后重试", result["error"])

    def test_validates_and_clips_helper_output(self):
        description = {"width": 64, "height": 40, "bodies": [{"points": {"root": [-0.1, 1.1, 0.7]}}] * 5,
                       "humans": [[-0.1, 0.1, 1.1, 0.9]]}
        with patch.dict(CONFIG, {"run_native_reader": Mock(return_value=(0, json.dumps(description).encode()))}):
            status, result = self.post()
        self.assertEqual(status, 200, result)
        self.assert_pose_result(result, 64, 40)
        self.assertEqual(result["bodies"], [{"points": {"root": [0, 1, 0.7]}}] * 4)
        self.assertEqual(result["humans"], [[0, 0.1, 1, 0.9]])
        for data in (description | {"humans": [[0, 0, 1, float("nan")]]}, description | {"width": True}):
            with self.subTest(data=data), patch.dict(CONFIG, {
                "run_native_reader": Mock(return_value=(0, json.dumps(data).encode())),
            }):
                self.assertEqual(self.post()[0], 503)


if __name__ == "__main__":
    unittest.main()
