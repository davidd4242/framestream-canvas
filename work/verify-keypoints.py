"""Exercise /keypoints on loopback with local Vision and no model connections."""

from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from math import dist
import os
from pathlib import Path
import runpy
import struct
import subprocess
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


    def test_optional_refinement_preserves_protocol_and_exposes_canonical_points(self):
        native = {"width": 64, "height": 40, "bodies": [{"points": {
            "nose": [0.5, 0.35, 0.8], "right_foot_joint": [0.4, 0.82, 0.8],
        }}], "humans": [[0.1, 0.1, 0.8, 0.8]]}
        verified = {
            "headTop": [0.5, 0.1, 0.63], "chin": [0.5, 0.2, 0.7],
            "footL": [0.4, 0.95, 0.79], "eyeLOut": [0.4, 0.15, 0.59], "eyeLIn": [0.48, 0.16, 0.52],
            "kneeL": [0.42, 0.7, 0.43], "kneeR": [0.6, 0.7, 0.43],
            "unknown": [0, 1, 0.5], "footR": [0.6, 0.85, float("nan")],
        }
        with TemporaryDirectory() as directory:
            assets = Path(directory)
            for name in ("reader", "worker", "anime-face-v1.4-n.onnx", "dw-ll_ucoco_384.onnx"):
                (assets / name).touch()
            paths = {"KEYPOINTS_PYTHON": assets / "reader", "KEYPOINTS_WORKER": assets / "worker",
                     "KEYPOINTS_MODELS": assets}
            worker = Mock(return_value=(0, json.dumps({"width": 64, "height": 40, "points": verified})))
            reader = Mock(return_value=(0, json.dumps(native)))
            with patch.dict(CONFIG, paths | {"run_native_reader": reader, "run_text_process": worker}):
                status, result = self.post()
                self.assertEqual(status, 200, result)
                self.assert_pose_result(result, 64, 40)
                self.assertEqual(result["humans"], native["humans"])
                points = result["bodies"][0]["points"]
                self.assertEqual(points["nose"], native["bodies"][0]["points"]["nose"])
                self.assertEqual(points["headTop"], verified["headTop"])
                self.assertEqual(points["right_foot_joint"], [0.4, 0.82, 0.8])
                self.assertEqual(points["footL"], verified["footL"])
                self.assertEqual(points["right_leg_joint"], verified["kneeL"])
                self.assertEqual(points["left_leg_joint"], verified["kneeR"])
                self.assertNotIn("right_eye_joint", points)
                self.assertNotIn("unknown", points)
                self.assertNotIn("footR", points)
                worker.assert_called_once()
                for bad in (b"invalid", b'{"width":80,"height":40,"points":{}}'):
                    worker.return_value = (0, bad)
                    self.assertEqual(self.post(), (200, native))
                worker.side_effect = CONFIG["MediaError"](504, "超时")
                self.assertEqual(self.post(), (200, native))
                many_people = native | {"bodies": native["bodies"] * 2}
                reader.return_value = (0, json.dumps(many_people))
                worker.reset_mock()
                self.assertEqual(self.post(), (200, many_people))
                worker.assert_not_called()

    @unittest.skipUnless(os.environ.get("FRAMESTREAM_KEYPOINTS_TRUTH"), "requires the Phase 2 ruler set")
    def test_standing_illustration_ruler_regression(self):
        annotations = Path(os.environ["FRAMESTREAM_KEYPOINTS_TRUTH"]).resolve()
        data = json.loads(annotations.read_text(encoding="utf-8"))["images"]
        limits = {"headTop": .015, "chin": .015, "footL": .015, "footR": .015,
                  "shoulderL": .03, "shoulderR": .03, "hipL": .03, "hipR": .03,
                  "kneeL": .03, "kneeR": .03}
        for name, sample in data.items():
            with self.subTest(image=name):
                source = annotations.parent / sample["image"]
                width, height = sample["size"]
                # Run real local ONNX inference. Supply its bytes to an HTTP
                # request via the subprocess seam, so this also works when a
                # sandboxed test runner cannot start a nested macOS sandbox.
                raw = subprocess.check_output([
                    str(CONFIG["KEYPOINTS_PYTHON"]), "-B", str(CONFIG["KEYPOINTS_WORKER"]),
                    str(source), str(CONFIG["KEYPOINTS_MODELS"]),
                ], timeout=25)
                native = {"width": width, "height": height, "bodies": [], "humans": []}
                with patch.dict(CONFIG, {
                    "run_native_reader": Mock(return_value=(0, json.dumps(native))),
                    "run_text_process": Mock(return_value=(0, raw)),
                }):
                    status, result = self.post(source.read_bytes())
                self.assertEqual(status, 200, result)
                self.assert_pose_result(result, width, height)
                truth = sample["points"]
                points = result["bodies"][0]["points"]
                self.assertTrue(set(truth).issubset(points))
                pixels = {key: (points[key][0] * width, points[key][1] * height) for key in truth}

                def stature(p):
                    return (p["footL"][1] + p["footR"][1]) / 2 - p["headTop"][1]

                def heads(p):
                    return stature(p) / (p["chin"][1] - p["headTop"][1])

                for landmark, limit in limits.items():
                    self.assertLessEqual(dist(truth[landmark], pixels[landmark]) / stature(truth), limit, landmark)
                self.assertLessEqual(abs(heads(pixels) - heads(truth)), .15)



if __name__ == "__main__":
    unittest.main()
