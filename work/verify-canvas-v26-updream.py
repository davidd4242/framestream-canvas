"""Loopback contracts for offline spill repair and the UPdream CLI adapter."""

from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
import os
from pathlib import Path
import runpy
import struct
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
import zlib


WORK = Path(__file__).resolve().parent
TEST = runpy.run_path(str(WORK / "verify-art-coach-backend.py"))
request = TEST["request"]
CONFIG = TEST["CONFIG"]
BRIDGE = CONFIG["UPDREAM_BRIDGE"]["POST_ROUTES"]["prepare"].__globals__
SPILLS = "/art-coach/spill-repair"
UPDREAM = "/api/updream/"


def png(width, height, pixel, *, grayscale=False):
    def chunk(name, payload):
        return struct.pack(">I", len(payload)) + name + payload + struct.pack(">I", zlib.crc32(name + payload))

    rows = b"".join(b"\0" + b"".join(pixel(x, y) for x in range(width)) for y in range(height))
    header = struct.pack(">IIBBBBB", width, height, 8, 0 if grayscale else 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def data_url(raw):
    return {"dataUrl": "data:image/png;base64," + b64encode(raw).decode("ascii")}


def cloth(x, y):
    from math import sin

    red, white = (180, 39, 42, 255), (246, 228, 218, 255)
    width = 10 + round(sin(y * 0.25) * 4)
    if 102 <= x < 106:
        return bytes((0, 0, 0, 255))
    if 51 <= y < 82 and 102 - width <= x < 102:
        return bytes(white)
    if 86 <= y < 124 and 106 <= x < 106 + width:
        return bytes(red)
    return bytes(red if x < 105 else white)


class SpillRoutes(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        changes = patch.dict(CONFIG, {"CACHE": self.root})
        changes.start()
        self.addCleanup(changes.stop)
        self.source = data_url(png(208, 164, cloth))

    def test_offline_spill_route_returns_report_mask_and_respects_lock(self):
        status, _, ready = request(method="GET", path=SPILLS + "/status")
        self.assertEqual(status, 200)
        self.assertTrue(ready["ready"], ready)
        call = {"version": 1, "source": self.source}
        status, _, output = request(call, path=SPILLS, timeout=30)
        self.assertEqual(status, 200, output)
        self.assertEqual(output["version"], "codex-v26")
        self.assertEqual(output["summary"]["applied"], 2)
        self.assertGreater(output["report"]["changed"], 0)
        self.assertEqual(output["report"]["alpha_changes"], 0)
        self.assertTrue(output["resultDataUrl"].startswith("data:image/png;base64,"))
        self.assertTrue(output["changedDataUrl"].startswith("data:image/png;base64,"))

        call["editLock"] = data_url(png(208, 164, lambda x, y: b"\xff", grayscale=True))
        status, _, output = request(call, path=SPILLS, timeout=30)
        self.assertEqual(status, 200, output)
        self.assertEqual(output["summary"]["applied"], 0)
        self.assertEqual(output["summary"]["changed"], 0)
        self.assertEqual(list(self.root.iterdir()), [])

    def test_bad_mask_and_foreign_origin(self):
        body = {"version": 1, "source": self.source,
                "editLock": data_url(png(4, 4, lambda x, y: b"\xff", grayscale=True))}
        self.assertEqual(request(body, path=SPILLS, origin="https://example.com")[0], 403)
        status, _, result = request(body, path=SPILLS)
        self.assertEqual(status, 400, result)
        self.assertIn("蒙版", result["error"])


FAKE_CLI = r"""
import json
import os
from pathlib import Path
import sys
args = sys.argv[1:]
with Path(os.environ["CANVAS_TEST_CLI_CALLS"]).open("a") as stream:
    stream.write(json.dumps(args) + "\n")
model = {"value": "gpt-image-2", "label": "画境 2", "ratios": ["16:9"],
         "default_ratio": "16:9", "resolutions": ["1K"], "default_resolution": "1K",
         "max_reference_images": 2}
video = {"value": "video-exact", "label": "Exact video", "durations": [5],
         "default_duration": 5, "resolutions": ["720p"], "generate_types": ["t2v", "i2v"],
         "supports_audio": True, "default_audio": True}
mode_only = {**video, "value": "kling-v3.0-std", "resolutions": [], "default_resolution": "",
             "modes": ["std", "pro", "4k"], "default_mode": "pro",
             "supports_audio": False, "supports_sound": True}
match = tuple(args[:2])
if os.environ.get("CANVAS_TEST_CLI_NETWORK_FAILURE") == args[0]:
    print(json.dumps({"schema": "updream.cli/v1", "ok": False,
                      "error": {"code": "NETWORK_ERROR", "message": "sensitive mock upstream output"}}))
    raise SystemExit(1)
if match == ("auth", "status"):
    data = {"authenticated": True, "api_key": "sk-fake-secret", "user": {"email": "private@example.com"}}
elif match == ("project", "list"):
    data = {"projects": [{"project_id": "123", "name": "Mock", "user_id": 456}], "total": 1}
    if "--team=789" in args:
        data = {"data": {"projects": [{"project_id": 456, "name": "Team", "team_id": 789}], "total": 7}}
elif match == ("model", "list"):
    data = {"models": [video, mode_only] if "--type=video" in args else [model]}
elif match == ("model", "get"):
    data = {"model": {row["value"]: row for row in (model, video, mode_only)}.get(args[2])}
elif match in (("generate", "image"), ("generate", "video")):
    data = {"task_id": "task-one"}
elif match == ("task", "get"):
    data = {"project_id": "123", "task": {"task_id": args[2], "status": "completed",
            "result_urls": ["https://cdn.example.com/out.png", "http://127.0.0.1/secret"]}}
else:
    raise SystemExit("Unexpected CLI command")
print(json.dumps({"schema": "updream.cli/v1", "ok": True, "data": data}))
"""


class UPdreamRoutes(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        directory = Path(temporary.name)
        executable = directory / "updream-mock"
        executable.write_text(f"#!{sys.executable}\n" + FAKE_CLI)
        executable.chmod(0o700)
        self.calls = directory / "calls.jsonl"
        environment = patch.dict(os.environ, {
            "CANVAS_UPDREAM_BIN": str(executable),
            "CANVAS_TEST_CLI_CALLS": str(self.calls),
        })
        environment.start()
        self.addCleanup(environment.stop)
        state = patch.dict(BRIDGE, {"TICKETS": {}})
        state.start()
        self.addCleanup(state.stop)
        cache = patch.dict(CONFIG, {"CACHE": directory})
        cache.start()
        self.addCleanup(cache.stop)

    def get(self, path):
        return request(method="GET", path=UPDREAM + path, origin=None)

    def post(self, path, body, **kwargs):
        return request(body, path=UPDREAM + path, **kwargs)

    def commands(self, operation):
        return [args for line in self.calls.read_text().splitlines()
                if (args := json.loads(line))[0] == operation]

    def test_catalogue_filters_credentials_and_private_task_urls(self):
        status, _, data = self.get("status")
        self.assertEqual(status, 200)
        self.assertEqual(data, {"installed": True, "authenticated": True})
        self.assertEqual(self.get("projects")[2]["projects"], [{"project_id": "123", "name": "Mock"}])
        row, = self.get("models?type=image")[2]["models"]
        self.assertEqual((row["value"], row["label"], row["platform_label"]),
                         ("gpt-image-2", "GPT Image 2", "画境 2"))
        self.assertEqual(row["max_ref_images"], 2)
        self.assertEqual(self.get("models?type=video")[2]["models"][0]["label"], "Exact video")
        self.assertEqual(self.get("projects?team=789")[2], {"page": 1, "size": 20, "total": 7,
                         "projects": [{"project_id": "456", "name": "Team", "team_id": "789"}]})
        self.assertEqual(self.get("task?id=task-one&project=123")[2]["resultUrls"],
                         ["https://cdn.example.com/out.png"])

    def test_result_download_is_bound_to_task_and_does_not_forward_credentials(self):
        image = png(2, 2, lambda x, y: b"\xff\x00\x00\xff")
        stream = BytesIO(image)
        observed = []

        class MediaConnection:
            status = 200

            def __init__(self, host, timeout):
                observed.append(host)

            def request(self, method, path, *, headers):
                observed.append((method, path, headers))

            def getresponse(self):
                return self

            def getheader(self, name):
                return str(len(image)) if name == "Content-Length" else None

            def read(self, size):
                return stream.read(size)

            def close(self):
                pass

        with patch.dict(BRIDGE, {"public_https": MediaConnection}):
            route = "result?id=task-one&project=123&index="
            self.assertEqual(self.get(route + "1")[0], 404)
            self.assertEqual(self.get("result?id=task-one&project=456")[0], 502)
            status, headers, body = self.get(route + "0")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), "image/png")
        self.assertEqual(body, image)
        self.assertEqual(observed, ["cdn.example.com", ("GET", "/out.png", {"Accept": "image/*, video/*"})])

    def test_result_downloader_rejects_private_dns_answers(self):
        socket_module = BRIDGE["socket"]
        private = [(socket_module.AF_INET, socket_module.SOCK_STREAM, 6, "", ("127.0.0.1", 443))]
        with patch.object(socket_module, "getaddrinfo", return_value=private):
            with self.assertRaises(BRIDGE["BridgeError"]):
                BRIDGE["public_https"]("cdn.example.com", 1)

    def test_result_downloader_rejects_redirect_to_private_ip(self):
        class Redirect:
            status = 302

            def __init__(self, host, timeout):
                self.host = host

            def request(self, method, path, *, headers):
                pass

            def getresponse(self):
                return self

            def getheader(self, name):
                return "https://[::ffff:127.0.0.1]/private"

            def close(self):
                pass

        with patch.dict(BRIDGE, {"public_https": Redirect}):
            status, _, result = self.get("result?id=task-one&project=123")
        self.assertEqual(status, 502)
        self.assertIn("链接无效", result["error"])

    def test_prepare_then_explicit_one_time_image_submit(self):
        draft = {"type": "image", "projectId": "123", "model": "gpt-image-2", "prompt": "--api-key=as-prompt",
                 "referenceUrls": ["https://cdn.example.com/ref.png"]}
        status, _, preview = self.post("prepare", draft)
        self.assertEqual(status, 200, preview)
        ticket = preview["ticket"]
        self.assertEqual(self.commands("generate"), [])
        self.assertEqual(self.post("submit", {"ticket": ticket, "confirmed": False})[0], 400)
        self.assertEqual(self.post("submit", {"ticket": ticket, "confirmed": True}, origin="https://example.com")[0], 403)
        with ThreadPoolExecutor(max_workers=2) as pool:
            attempts = [pool.submit(self.post, "submit", {"ticket": ticket, "confirmed": True}) for _ in range(2)]
            responses = {status: result for status, _, result in (attempt.result() for attempt in attempts)}
        self.assertEqual(sorted(responses), [200, 409])
        self.assertEqual(responses[200]["taskId"], "task-one")
        submitted, = self.commands("generate")
        self.assertIn("--prompt=--api-key=as-prompt", submitted)
        self.assertIn("--idempotency-key=" + ticket, submitted)

    def test_image_prepare_enforces_real_cli_reference_limit(self):
        draft = {"type": "image", "projectId": "123", "model": "gpt-image-2", "prompt": "test",
                 "referenceUrls": [f"https://cdn.example.com/{n}.png" for n in range(3)]}
        status, _, result = self.post("prepare", draft)
        self.assertEqual(status, 400)
        self.assertIn("最多支持 2 张", result["error"])
        self.assertEqual(self.commands("generate"), [])

    def test_cli_network_error_does_not_leak_or_resubmit(self):
        draft = {"type": "image", "projectId": "123", "model": "gpt-image-2", "prompt": "test"}
        ticket = self.post("prepare", draft)[2]["ticket"]
        with patch.dict(os.environ, {"CANVAS_TEST_CLI_NETWORK_FAILURE": "generate"}):
            status, _, failure = self.post("submit", {"ticket": ticket, "confirmed": True})
        self.assertEqual(status, 502)
        self.assertIn(ticket, failure["error"])
        self.assertNotIn("sensitive mock upstream output", failure["error"])
        self.assertEqual(self.post("submit", {"ticket": ticket, "confirmed": True})[0], 409)
        self.assertEqual(len(self.commands("generate")), 1)

    def test_video_rechecks_quote_and_refuses_price_increase(self):
        draft = {"type": "video", "projectId": "123", "model": "video-exact", "prompt": "test"}
        with patch.dict(BRIDGE, {"estimate": lambda job: 12}):
            status, _, preview = self.post("prepare", draft)
        self.assertEqual(status, 200, preview)
        self.assertEqual(preview["estimatedCredits"], 12)
        with patch.dict(BRIDGE, {"estimate": lambda job: 13}):
            status, _, _ = self.post("submit", {"ticket": preview["ticket"], "confirmed": True})
        self.assertEqual(status, 409)
        self.assertEqual(self.commands("generate"), [])

    def test_video_estimate_uses_exact_parameters_without_exposing_credentials(self):
        calls = []

        class EstimateConnection:
            def __init__(self, host, *, timeout):
                self.host = host

            def request(self, method, url, *, headers):
                calls.append((self.host, method, parse_qs(urlsplit(url).query), headers["X-Workspace"]))

            def getresponse(self):
                return self

            def read(self, size):
                return b'{"data":{"estimated_credits":9}}'

            def close(self):
                pass

            status = 200

        draft = {"type": "video", "projectId": "123", "teamId": "789", "model": "kling-v3.0-std",
                 "prompt": "test", "mode": "4k", "referenceUrls": ["https://cdn.example.com/start.png"], "audio": False}
        self.assertEqual(self.post("prepare", {**draft, "resolution": "4k"})[0], 400)
        with patch.dict(BRIDGE, {"HTTPSConnection": EstimateConnection}), patch.dict(
            os.environ, {"UPDREAM_API_KEY": "sk-fake-quote-key", "UPDREAM_BASE_URL": BRIDGE["API_URL"]},
        ):
            status, _, preview = self.post("prepare", draft)
            self.assertEqual(status, 200, preview)
            self.assertEqual(preview["estimatedCredits"], 9)
            self.assertEqual(self.post("submit", {"ticket": preview["ticket"], "confirmed": True})[0], 200)
        first, second = calls
        self.assertEqual(first, second)
        self.assertEqual(first[:2], ("www.updream.cn", "GET"))
        self.assertEqual(first[2]["generate_type"], ["i2v"])
        self.assertEqual(first[2]["has_sound"], ["0"])
        self.assertEqual(first[2]["quantity"], ["5"])
        self.assertEqual(first[2]["mode"], ["4k"])
        self.assertEqual(first[2]["quality"], ["720p"])
        self.assertEqual(first[3], "team:789")
        submitted, = self.commands("generate")
        self.assertIn('mode="4k"', submitted)
        self.assertIn("sound=false", submitted)
        self.assertFalse(any(arg.startswith("resolution=") for arg in submitted))
        self.assertFalse(any(arg.startswith("audio=") for arg in submitted))


if __name__ == "__main__":
    unittest.main(verbosity=2)
