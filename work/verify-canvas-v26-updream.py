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
import stat
import sys
import time
args = sys.argv[1:]
with Path(os.environ["CANVAS_TEST_CLI_CALLS"]).open("a", encoding="utf-8") as stream:
    stream.write(json.dumps(args, ensure_ascii=False) + "\n")
params_arg = next((arg for arg in args if arg.startswith("--params-json=")), None)
if params_arg is not None and os.environ.get("CANVAS_TEST_CLI_PARAMS"):
    params_path = params_arg.split("=", 1)[1]
    params_file = Path(params_path)
    raw_text = params_file.read_text(encoding="utf-8")
    record = {
        "args": args,
        "path": params_path,
        "is_abs": os.path.isabs(params_path),
        "mode": stat.S_IMODE(params_file.stat().st_mode),
        "raw": raw_text,
        "params": json.loads(raw_text),
    }
    with Path(os.environ["CANVAS_TEST_CLI_PARAMS"]).open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(record, ensure_ascii=False) + "\n")
model = {"value": "gpt-image-2", "label": "画境 2", "ratios": ["16:9"],
         "default_ratio": "16:9", "resolutions": ["1K"], "default_resolution": "1K",
         "max_reference_images": 2, "supports_transparency": False,
         "output_formats": ["png", "jpeg"], "default_output_format": "png"}
image_qual = {"value": "img-qual", "label": "Image Qual", "ratios": ["16:9"],
              "default_ratio": "16:9", "resolutions": ["1K", "2K"], "default_resolution": "1K",
              "qualities": ["low", "medium", "high"], "default_quality": "medium",
              "max_reference_images": 4}
image_qual_only = {"value": "img-qual-only", "label": "Image Qual Only", "ratios": ["1:1"],
                   "default_ratio": "1:1", "qualities": ["medium", "high"], "default_quality": "high",
                   "max_reference_images": 2}
image_plain = {"value": "img-plain", "label": "Image Plain", "ratios": ["1:1"],
               "default_ratio": "1:1", "max_reference_images": 2}
image_mj = {"value": "midjourney", "label": "Midjourney", "ratios": ["16:9"],
            "default_ratio": "16:9", "max_reference_images": 2}
image_trans_png = {
    "value": "img-trans-png", "label": "Trans PNG", "ratios": ["1:1"], "default_ratio": "1:1",
    "resolutions": ["1K"], "default_resolution": "1K",
    "supports_transparency": True, "output_formats": ["png", "webp"], "default_output_format": "png",
    "max_reference_images": 2,
}
image_trans_no_png = {
    "value": "img-trans-no-png", "label": "Trans No PNG", "ratios": ["1:1"], "default_ratio": "1:1",
    "supports_transparency": True, "output_formats": ["webp"], "max_reference_images": 2,
}
image_trans_no_formats = {
    "value": "img-trans-no-fmt", "label": "Trans No Fmt", "ratios": ["1:1"], "default_ratio": "1:1",
    "supports_transparency": True, "max_reference_images": 2,
}
image_svg = {
    "value": "img-svg", "label": "Vector SVG", "ratios": ["1:1"], "default_ratio": "1:1",
    "resolutions": ["1K"], "default_resolution": "1K",
    "supports_transparency": False, "output_formats": ["svg", "png"], "default_output_format": "svg",
    "max_reference_images": 2,
}
image_both_fmt = {
    "value": "img-both-fmt", "label": "Both Formats", "ratios": ["1:1"], "default_ratio": "1:1",
    "resolutions": ["1K"], "default_resolution": "1K",
    "supports_transparency": True, "output_formats": ["png", "svg"], "default_output_format": "png",
    "max_reference_images": 2,
}
video = {"value": "video-exact", "label": "Exact video", "durations": [5],
         "default_duration": 5, "resolutions": ["720p"], "generate_types": ["t2v", "i2v"],
         "supports_audio": True, "default_audio": True}
mode_only = {**video, "value": "kling-v3.0-std", "resolutions": [], "default_resolution": "",
             "modes": ["std", "pro", "4k"], "default_mode": "pro",
             "supports_audio": False, "supports_sound": True}
video_multi = {
    "value": "video-multi", "label": "Multi Video", "durations": [-1, 4, 8, 12],
    "default_duration": -1, "resolutions": ["720p", "1080p"], "default_resolution": "720p",
    "generate_types": ["t2v", "i2v", "firstlast", "multiframe", "ref2v"],
    "supports_audio": True, "default_audio": False, "max_total_references": 4,
    "max_ref_audios": 3, "supports_audio_url": True, "i2v_supports_ratio": False,
    "operation_constraints": {
        "first_last_frame": {"images": {"min": 1, "max": 2}},
        "multi_frame": {"images": {"min": 3, "max": 5}},
        "reference_to_video": {
            "images": {"min": 0, "max": 9}, "audios": {"min": 0, "max": 3},
            "combined_min": {"media_types": ["images", "audios", "videos"], "min": 1},
        },
    },
}
video_auto_only = {
    "value": "video-auto-only", "label": "Auto Only", "durations": [-1],
    "default_duration": -1, "resolutions": ["720p"], "generate_types": ["t2v"],
}
text_vision = {
    "value": "text-vision", "label": "Vision Text", "description": "Multimodal text",
    "supports_image": True, "max_reference_images": 2, "max_prompt_length": 10000,
}
text_plain = {
    "value": "text-plain", "label": "Plain Text",
    "supports_image": False, "max_reference_images": 0,
}
audio_tts = {
    "value": "tts-pro", "label": "TTS Pro", "supports_voice": True, "supports_emotion": True,
    "emotions": ["happy", "sad"], "speed_range": [0.5, 2.0],
    "vol_range": {"min": 0.1, "max": 10.0}, "pitch_range": [-12, 12],
    "audio_formats": ["mp3", "wav"], "default_format": "mp3",
}
audio_seed = {
    "value": "seed-audio", "label": "Seed Audio", "supports_voice": False,
    "supports_reference_audio": True, "max_reference_audios": 2,
    "supports_reference_image": True, "max_reference_images": 1,
    "audio_formats": ["wav", "mp3"], "default_format": "wav",
}
music_26 = {
    "value": "music-2.6", "label": "Music 2.6",
    "supports_instrumental": True, "supports_lyrics": True,
}
music_shrimp = {
    "value": "happyshrimp-2.0", "label": "HappyShrimp 2.0",
    "supports_instrumental": False, "supports_lyrics": True,
    "max_prompt_length": 5000, "max_lyrics_length": 5000, "max_reference_audios": 2,
}
music_mureka = {
    "value": "mureka-9.6", "label": "Mureka 9.6",
    "supports_instrumental": True, "supports_lyrics": True, "max_reference_audios": 2,
    "min_duration": 120, "max_duration": 300, "styles": ["pop", "rock", "jazz"],
}
music_cover = {"value": "music-cover", "label": "Music Cover"}
all_models = (
    model, image_qual, image_qual_only, image_plain, image_mj,
    image_trans_png, image_trans_no_png, image_trans_no_formats, image_svg, image_both_fmt,
    video, mode_only, video_multi, video_auto_only,
    text_vision, text_plain, audio_tts, audio_seed,
    music_26, music_shrimp, music_mureka, music_cover,
)
match = tuple(args[:2])
if os.environ.get("CANVAS_TEST_CLI_SLEEP") == args[0]:
    time.sleep(10)
if os.environ.get("CANVAS_TEST_CLI_ERROR_JSON"):
    print(os.environ["CANVAS_TEST_CLI_ERROR_JSON"])
    raise SystemExit(1)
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
    if "--type=video" in args:
        data = {"models": [video, mode_only, video_multi, video_auto_only]}
    elif "--type=text" in args:
        data = {"models": [text_vision, text_plain]}
    elif "--type=audio" in args:
        data = {
            "models": [audio_tts, audio_seed],
            "system_voices": [
                {"voice_id": "v-1", "label": "旁白", "lang": "zh",
                 "preview_url": "https://cdn.example.com/v1.mp3", "internal": "drop"},
                {"voice_id": "v-2", "label": "私网", "lang": "en",
                 "preview_url": "http://127.0.0.1/private.mp3"},
            ],
        }
    elif "--type=music" in args:
        data = {"models": [music_26, music_shrimp, music_mureka, music_cover]}
    else:
        data = {"models": [model]}
elif match == ("model", "get"):
    data = {"model": {row["value"]: row for row in all_models}.get(args[2])}
elif args[0] == "generate" and args[1] in ("image", "video", "text", "audio", "music"):
    data = {"task_id": "task-one"}
elif match == ("task", "get"):
    if args[2] == "task-text":
        data = {"project_id": "123", "task": {"task_id": "task-text", "status": "completed",
                "result_urls": [], "result_text": os.environ.get("CANVAS_TEST_RESULT_TEXT", "生成的文本")}}
    elif args[2] == "task-audio":
        data = {"project_id": "123", "task": {"task_id": "task-audio", "status": "completed",
                "result_urls": ["https://cdn.example.com/out.mp3"]}}
    elif args[2] == "task-svg":
        data = {"project_id": "123", "task": {"task_id": "task-svg", "status": "completed",
                "result_urls": ["https://cdn.example.com/out.svg"]}}
    else:
        data = {"project_id": "123", "task": {"task_id": args[2], "status": "completed",
                "result_urls": ["https://cdn.example.com/out.png", "http://127.0.0.1/secret"]}}
elif match == ("asset", "upload"):
    uploaded_path = Path(args[2])
    if not uploaded_path.is_file():
        raise SystemExit("Missing upload file")
    url = os.environ.get("CANVAS_TEST_UPLOAD_URL", "https://cdn.example.com/assets/u1")
    data = {"asset": {"url": url, "asset_id": "asset-99"}}
else:
    raise SystemExit("Unexpected CLI command")
print(json.dumps({"schema": "updream.cli/v1", "ok": True, "data": data}))
"""


class OfflineConnection:
    def __init__(self, host, *args, **kwargs):
        self.host = host

    def request(self, *args, **kwargs):
        raise OSError(f"Network disabled in tests: {self.host}")

    def close(self):
        pass


class UPdreamRoutes(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        directory = Path(temporary.name)
        self.home = directory
        executable = directory / "updream-mock"
        executable.write_text(f"#!{sys.executable}\n" + FAKE_CLI)
        executable.chmod(0o700)
        self.calls = directory / "calls.jsonl"
        self.params_log = directory / "params.jsonl"
        environment = patch.dict(os.environ, {
            "HOME": str(directory),
            "CANVAS_UPDREAM_BIN": str(executable),
            "CANVAS_TEST_CLI_CALLS": str(self.calls),
            "CANVAS_TEST_CLI_PARAMS": str(self.params_log),
            "UPDREAM_API_KEY": "sk-test-isolated-key",
            "UPDREAM_BASE_URL": BRIDGE["API_URL"],
        })
        environment.start()
        self.addCleanup(environment.stop)
        state = patch.dict(BRIDGE, {"TICKETS": {}, "HTTPSConnection": OfflineConnection})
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
        if not self.calls.exists():
            return []
        return [args for line in self.calls.read_text(encoding="utf-8").splitlines()
                if (args := json.loads(line))[0] == operation]

    def params_records(self):
        if not self.params_log.exists():
            return []
        return [json.loads(line) for line in self.params_log.read_text(encoding="utf-8").splitlines()]

    def last_params(self):
        return self.params_records()[-1]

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
        self.assertEqual(observed, ["cdn.example.com", ("GET", "/out.png", {"Accept": "image/*, video/*, audio/*"})])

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
        self.assertNotIn("--param", submitted)
        record = self.last_params()
        self.assertTrue(record["is_abs"])
        self.assertEqual(record["mode"], 0o600)
        self.assertFalse(Path(record["path"]).exists())
        self.assertEqual(record["params"]["reference_images"], ["https://cdn.example.com/ref.png"])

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
        record = self.last_params()
        self.assertEqual(record["mode"], 0o600)
        self.assertFalse(Path(record["path"]).exists())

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
        record = self.last_params()
        self.assertNotIn("--param", submitted)
        self.assertIn("--params-json=" + record["path"], submitted)
        self.assertTrue(record["is_abs"])
        self.assertEqual(record["mode"], 0o600)
        self.assertFalse(Path(record["path"]).exists())
        self.assertEqual(record["params"]["mode"], "4k")
        self.assertIs(type(record["params"]["mode"]), str)
        self.assertIs(record["params"]["sound"], False)
        self.assertNotIn("resolution", record["params"])
        self.assertNotIn("audio", record["params"])

    def test_catalog_new_types_fields_and_audio_voices(self):
        status, _, text_cat = self.get("models?type=text")
        self.assertEqual(status, 200)
        self.assertNotIn("voices", text_cat)
        self.assertEqual(text_cat["models"][0]["max_ref_images"], 2)
        self.assertTrue(text_cat["models"][0]["supports_image"])

        status, _, audio_cat = self.get("models?type=audio")
        self.assertEqual(status, 200)
        self.assertEqual(audio_cat["models"][1]["max_ref_images"], 1)
        self.assertEqual(audio_cat["voices"], [
            {"label": "旁白", "lang": "zh", "voice_id": "v-1", "previewUrl": "https://cdn.example.com/v1.mp3"},
            {"label": "私网", "lang": "en", "voice_id": "v-2"},
        ])

        status, _, music_cat = self.get("models?type=music")
        self.assertEqual(status, 200)
        self.assertNotIn("voices", music_cat)
        self.assertEqual(music_cat["models"][2]["styles"], ["pop", "rock", "jazz"])
        self.assertEqual(self.get("models?type=unknown")[0], 400)

    def test_video_modes_constraints_and_auto_duration_estimate(self):
        estimate_queries = []

        class EstimateConnection:
            status = 200

            def __init__(self, host, *, timeout):
                self.host = host

            def request(self, method, url, *, headers):
                estimate_queries.append(parse_qs(urlsplit(url).query))

            def getresponse(self):
                return self

            def read(self, size):
                return b'{"data":{"estimated_credits":15}}'

            def close(self):
                pass

        imgs = [f"https://cdn.example.com/i{n}.png" for n in range(5)]
        auds = [f"https://cdn.example.com/a{n}.mp3" for n in range(3)]
        base = {"type": "video", "projectId": "123", "model": "video-multi", "prompt": "motion"}
        env = {"UPDREAM_API_KEY": "sk-fake-quote-key", "UPDREAM_BASE_URL": BRIDGE["API_URL"]}

        with patch.dict(BRIDGE, {"HTTPSConnection": EstimateConnection}), patch.dict(os.environ, env):
            # Reject unsupported generateType and duplicate URLs
            self.assertEqual(self.post("prepare", {**base, "generateType": "video_edit"})[0], 400)
            self.assertEqual(self.post("prepare", {**base, "generateType": "clip2v"})[0], 400)
            self.assertEqual(self.post("prepare", {**base, "generateType": "firstlast",
                                                   "referenceUrls": [imgs[0], imgs[0]]})[0], 400)
            # firstlast requires exactly 2 images even though min=1
            self.assertEqual(self.post("prepare", {**base, "generateType": "firstlast",
                                                   "referenceUrls": [imgs[0]]})[0], 400)
            # Non-audio mode rejects audioUrls
            self.assertEqual(self.post("prepare", {**base, "generateType": "t2v", "audioUrls": [auds[0]]})[0], 400)

            # firstlast + auto duration (-1) quotes max positive duration (12) without exposing internal field
            status, _, preview = self.post("prepare", {**base, "generateType": "firstlast",
                                                       "referenceUrls": imgs[:2], "duration": -1})
            self.assertEqual(status, 200, preview)
            self.assertEqual(preview["request"]["params"]["duration"], -1)
            self.assertEqual(preview["request"]["params"]["image"], imgs[0])
            self.assertEqual(preview["request"]["params"]["last_image"], imgs[1])
            self.assertEqual(set(preview["request"].keys()),
                             {"type", "projectId", "teamId", "model", "prompt", "params"})
            self.assertEqual(estimate_queries[-1]["quantity"], ["12"])
            self.assertEqual(estimate_queries[-1]["num_ref_images"], ["2"])
            self.assertEqual(self.post("submit", {"ticket": preview["ticket"], "confirmed": True})[0], 200)
            submitted = self.commands("generate")[-1]
            record = self.last_params()
            self.assertNotIn("--param", submitted)
            self.assertIn("--params-json=" + record["path"], submitted)
            self.assertIs(type(record["params"]["duration"]), int)
            self.assertEqual(record["params"]["duration"], -1)
            self.assertEqual(record["mode"], 0o600)
            self.assertFalse(Path(record["path"]).exists())

            # Auto duration without any positive durations -> 400
            self.assertEqual(self.post("prepare", {
                "type": "video", "projectId": "123", "model": "video-auto-only", "prompt": "x", "duration": -1,
            })[0], 400)
            # Model without -1 in durations rejects -1
            self.assertEqual(self.post("prepare", {
                "type": "video", "projectId": "123", "model": "video-exact", "prompt": "x", "duration": -1,
            })[0], 400)

            # multiframe: min 3, image=img0, reference_images=rest
            self.assertEqual(self.post("prepare", {**base, "generateType": "multiframe",
                                                   "referenceUrls": imgs[:2]})[0], 400)
            status, _, mf = self.post("prepare", {**base, "generateType": "multiframe",
                                                  "referenceUrls": imgs[:4], "duration": 4})
            self.assertEqual(status, 200, mf)
            self.assertEqual(mf["request"]["params"]["image"], imgs[0])
            self.assertEqual(mf["request"]["params"]["reference_images"], imgs[1:4])
            self.assertEqual(estimate_queries[-1]["num_ref_images"], ["4"])

            # ref2v: combined_min, audio-only allowed, max_total_references=4 enforced
            self.assertEqual(self.post("prepare", {**base, "generateType": "ref2v"})[0], 400)
            self.assertEqual(self.post("prepare", {**base, "generateType": "ref2v",
                                                   "referenceUrls": imgs[:3], "audioUrls": auds[:2]})[0], 400)
            status, _, aud_only = self.post("prepare", {**base, "generateType": "ref2v",
                                                        "audioUrls": [auds[0]], "duration": 4})
            self.assertEqual(status, 200, aud_only)
            self.assertNotIn("reference_images", aud_only["request"]["params"])
            self.assertEqual(aud_only["request"]["params"]["audio_urls"], [auds[0]])
            self.assertEqual(estimate_queries[-1]["num_ref_images"], ["0"])

            status, _, both = self.post("prepare", {**base, "generateType": "ref2v",
                                                    "referenceUrls": imgs[:2], "audioUrls": auds[:2], "duration": 8})
            self.assertEqual(status, 200, both)
            self.assertEqual(both["request"]["params"]["reference_images"], imgs[:2])
            self.assertEqual(both["request"]["params"]["audio_urls"], auds[:2])
            self.assertEqual(estimate_queries[-1]["num_ref_images"], ["2"])

    def test_text_with_images_and_limits(self):
        imgs = [f"https://cdn.example.com/t{n}.png" for n in range(3)]
        status, _, preview = self.post("prepare", {
            "type": "text", "projectId": "123", "model": "text-vision",
            "prompt": "描述两张图", "referenceUrls": imgs[:2],
        })
        self.assertEqual(status, 200, preview)
        self.assertIsNone(preview["estimatedCredits"])
        self.assertEqual(preview["request"]["params"], {"reference_images": imgs[:2]})
        self.assertEqual(self.post("submit", {"ticket": preview["ticket"], "confirmed": True})[0], 200)
        submitted, = self.commands("generate")
        self.assertEqual(submitted[:2], ["generate", "text"])

        self.assertEqual(self.post("prepare", {
            "type": "text", "projectId": "123", "model": "text-vision",
            "prompt": "a" * 10001,
        })[0], 400)
        self.assertEqual(self.post("prepare", {
            "type": "text", "projectId": "123", "model": "text-vision",
            "prompt": "ok", "referenceUrls": imgs,
        })[0], 400)
        self.assertEqual(self.post("prepare", {
            "type": "text", "projectId": "123", "model": "text-plain",
            "prompt": "ok", "referenceUrls": imgs[:1],
        })[0], 400)
        self.assertEqual(self.post("prepare", {
            "type": "text", "projectId": "123", "model": "text-vision",
            "prompt": "ok", "audioUrls": ["https://cdn.example.com/a.mp3"],
        })[0], 400)

    def test_audio_tts_ranges_and_seed_mutual_exclusion(self):
        tts = {"type": "audio", "projectId": "123", "model": "tts-pro", "prompt": "你好世界"}
        self.assertEqual(self.post("prepare", tts)[0], 400)
        self.assertEqual(self.post("prepare", {**tts, "voiceId": "bad\nvoice"})[0], 400)
        self.assertEqual(self.post("prepare", {**tts, "voiceId": "custom-v", "speed": 3.0})[0], 400)
        self.assertEqual(self.post("prepare", {**tts, "voiceId": "custom-v", "speed": True})[0], 400)
        self.assertEqual(self.post("prepare", {**tts, "voiceId": "custom-v", "pitch": 1.5})[0], 400)
        self.assertEqual(self.post("prepare", {**tts, "voiceId": "custom-v", "emotion": "angry"})[0], 400)
        self.assertEqual(self.post("prepare", {**tts, "voiceId": "custom-v",
                                               "audioUrls": ["https://cdn.example.com/a.mp3"]})[0], 400)

        status, _, defaults = self.post("prepare", {
            **tts, "voiceId": "custom-voice-not-in-list", "speed": 1, "vol": 1.0, "pitch": 0, "emotion": "",
        })
        self.assertEqual(status, 200, defaults)
        self.assertIsNone(defaults["estimatedCredits"])
        self.assertEqual(defaults["request"]["params"], {"voice_id": "custom-voice-not-in-list", "audio_format": "mp3"})

        status, _, tuned = self.post("prepare", {
            **tts, "voiceId": "custom-v", "speed": 1.25, "vol": 2.5, "pitch": -3, "emotion": "happy", "format": "wav",
        })
        self.assertEqual(status, 200, tuned)
        self.assertEqual(tuned["request"]["params"], {
            "voice_id": "custom-v", "speed": 1.25, "vol": 2.5, "pitch": -3,
            "emotion": "happy", "audio_format": "wav",
        })

        seed = {"type": "audio", "projectId": "123", "model": "seed-audio", "prompt": "海浪声"}
        img = "https://cdn.example.com/scene.png"
        aud = "https://cdn.example.com/ref.wav"
        self.assertEqual(self.post("prepare", {**seed, "referenceUrls": [img], "audioUrls": [aud]})[0], 400)
        self.assertEqual(self.post("prepare", {**seed, "referenceUrls": [img, "https://cdn.example.com/2.png"]})[0], 400)
        status, _, seed_img = self.post("prepare", {**seed, "referenceUrls": [img]})
        self.assertEqual(status, 200, seed_img)
        self.assertEqual(seed_img["request"]["params"], {
            "operation": "generate", "audio_format": "wav", "reference_image": img,
        })
        status, _, seed_aud = self.post("prepare", {**seed, "audioUrls": [aud]})
        self.assertEqual(status, 200, seed_aud)
        self.assertEqual(seed_aud["request"]["params"], {
            "operation": "generate", "audio_format": "wav", "reference_audios": [aud],
        })

    def test_music_models_rules_cover_rejection_and_empty_prompt_submit(self):
        ref1 = "https://cdn.example.com/ref1.mp3"
        ref2 = "https://cdn.example.com/ref2.mp3"
        for cover in ("music-cover", "music-cover-free"):
            status, _, err = self.post("prepare", {"type": "music", "projectId": "123", "model": cover, "prompt": "x"})
            self.assertEqual(status, 400)
            self.assertEqual(err["error"], "此翻唱模型需要的参考音频参数尚未确认，暂不支持。")

        # Reject referenceUrls / audioUrls on music
        self.assertEqual(self.post("prepare", {
            "type": "music", "projectId": "123", "model": "music-2.6", "prompt": "pop",
            "lyrics": "la", "audioUrls": [ref1],
        })[0], 400)

        # music-2.6: lyrics required when not instrumental; instrumental ignores lyrics
        self.assertEqual(self.post("prepare", {
            "type": "music", "projectId": "123", "model": "music-2.6", "prompt": "pop",
        })[0], 400)
        status, _, m26_inst = self.post("prepare", {
            "type": "music", "projectId": "123", "model": "music-2.6",
            "prompt": "ambient", "lyrics": "ignored", "instrumental": True,
        })
        self.assertEqual(status, 200, m26_inst)
        self.assertEqual(m26_inst["request"]["params"], {"is_instrumental": True})

        # happyshrimp-2.0: ref_audios always present (even empty), no is_instrumental, title <= 50
        status, _, hs_empty = self.post("prepare", {
            "type": "music", "projectId": "123", "model": "happyshrimp-2.0", "prompt": "upbeat",
        })
        self.assertEqual(status, 200, hs_empty)
        self.assertEqual(hs_empty["request"]["params"], {"ref_audios": []})
        status, _, hs_ref = self.post("prepare", {
            "type": "music", "projectId": "123", "model": "happyshrimp-2.0",
            "prompt": "upbeat", "title": "夏日", "audioRefs": [{"url": ref1}],
        })
        self.assertEqual(status, 200, hs_ref)
        self.assertEqual(hs_ref["request"]["params"], {
            "ref_audios": [{"url": ref1, "tags": []}], "title": "夏日",
        })
        self.assertEqual(self.post("prepare", {
            "type": "music", "projectId": "123", "model": "happyshrimp-2.0",
            "prompt": "upbeat", "title": "长" * 51,
        })[0], 400)

        # mureka-9.6: prompt / lyrics / instrumental modes & conflicts
        mureka = {"type": "music", "projectId": "123", "model": "mureka-9.6"}
        status, _, mk_prompt = self.post("prepare", {
            **mureka, "prompt": "city pop", "styles": ["pop", "jazz"], "duration": 180,
        })
        self.assertEqual(status, 200, mk_prompt)
        self.assertEqual(mk_prompt["request"]["params"], {"duration": 180, "styles": ["pop", "jazz"]})
        self.assertEqual(self.post("prepare", {**mureka, "prompt": "x", "gender": "female"})[0], 400)
        self.assertEqual(self.post("prepare", {**mureka, "lyrics": "词", "styles": ["pop"]})[0], 400)
        self.assertEqual(self.post("prepare", {
            **mureka, "lyrics": "词", "prompt": "p", "audioRefs": [{"url": ref1, "purpose": "reference"}],
        })[0], 400)
        self.assertEqual(self.post("prepare", {
            **mureka, "lyrics": "词", "audioRefs": [
                {"url": ref1, "purpose": "melody"}, {"url": ref2, "purpose": "vocal"},
            ],
        })[0], 400)
        self.assertEqual(self.post("prepare", {
            **mureka, "prompt": "p", "duration": 180, "audioRefs": [{"url": ref1, "purpose": "vocal"}],
        })[0], 400)
        self.assertEqual(self.post("prepare", {
            **mureka, "audioRefs": [{"url": ref1, "purpose": "vocal"}],
        })[0], 400)

        status, _, mk_lyrics = self.post("prepare", {
            **mureka, "lyrics": "第一段歌词", "gender": "female",
            "audioRefs": [{"url": ref1, "purpose": "melody"}],
        })
        self.assertEqual(status, 200, mk_lyrics)
        self.assertEqual(mk_lyrics["request"]["params"], {
            "lyrics": "第一段歌词", "gender": "female",
            "ref_audios": [{"url": ref1, "purpose": "melody"}],
        })

        # Empty prompt with instrumental reference omits --prompt on submit
        self.assertEqual(self.post("prepare", {
            **mureka, "instrumental": True, "prompt": "conflict",
            "audioRefs": [{"url": ref1, "purpose": "instrumental"}],
        })[0], 400)
        status, _, mk_inst = self.post("prepare", {
            **mureka, "instrumental": True, "audioRefs": [{"url": ref1, "purpose": "instrumental"}],
        })
        self.assertEqual(status, 200, mk_inst)
        self.assertEqual(mk_inst["request"]["prompt"], "")
        self.assertEqual(self.post("submit", {"ticket": mk_inst["ticket"], "confirmed": True})[0], 200)
        submitted = self.commands("generate")[-1]
        self.assertEqual(submitted[:2], ["generate", "music"])
        self.assertFalse(any(arg.startswith("--prompt=") for arg in submitted))

    def test_task_result_text_and_audio_media_types_and_download(self):
        self.assertEqual(self.get("task?id=task-one&project=123")[2]["resultText"], "")
        self.assertEqual(self.get("task?id=task-text&project=123")[2]["resultText"], "生成的文本")

        mt = BRIDGE["media_type"]
        self.assertEqual(mt(b"\xff\xd8\xff\xe0" + b"\x00" * 16), "image/jpeg")
        self.assertEqual(mt(b"ID3\x03\x00\x00"), "audio/mpeg")
        self.assertEqual(mt(b"\xff\xfb\x90\x00"), "audio/mpeg")
        self.assertEqual(mt(b"RIFF\x24\x00\x00\x00WAVEfmt "), "audio/wav")
        self.assertEqual(mt(b"OggS\x00\x02"), "audio/ogg")
        self.assertEqual(mt(b"fLaC\x00\x00"), "audio/flac")
        self.assertEqual(mt(b"\x00\x00\x00\x20ftypM4A \x00\x00"), "audio/mp4")
        self.assertEqual(mt(b"\x00\x00\x00\x20ftypisom\x00\x00"), "video/mp4")
        self.assertEqual(mt(b"MThd\x00\x00\x00\x06"), "audio/midi")

        mp3 = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\x00" * 32
        stream = BytesIO(mp3)

        class AudioConnection:
            status = 200

            def __init__(self, host, timeout):
                pass

            def request(self, method, path, *, headers):
                self.headers = headers

            def getresponse(self):
                return self

            def getheader(self, name):
                return str(len(mp3)) if name == "Content-Length" else None

            def read(self, size):
                return stream.read(size)

            def close(self):
                pass

        with patch.dict(BRIDGE, {"public_https": AudioConnection}):
            status, headers, body = self.get("result?id=task-audio&project=123")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), "audio/mpeg")
        self.assertEqual(body, mp3)

        bad_stream = BytesIO(b"not-a-supported-media-header-123456")

        class BadConnection(AudioConnection):
            def getheader(self, name):
                return None

            def read(self, size):
                return bad_stream.read(size)

        with patch.dict(BRIDGE, {"public_https": BadConnection}):
            status, _, err = self.get("result?id=task-audio&project=123")
        self.assertEqual(status, 415)
        self.assertIn("不是受支持的图片、视频或音频", err["error"])

    def test_upload_success_validation_origin_and_cli_arguments(self):
        raw_png = png(2, 2, lambda x, y: b"\x00\xff\x00\xff")
        raw_mp3 = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\x11" * 32

        # Cross-origin rejected with 403
        self.assertEqual(self.post(
            "upload?project=123&name=a.png", raw_png,
            content_type="application/octet-stream", origin="https://example.com",
        )[0], 403)
        # Wrong Content-Type rejected with 415
        self.assertEqual(self.post(
            "upload?project=123&name=a.png", raw_png, content_type="image/png",
        )[0], 415)
        # Unsupported file content rejected with 415
        self.assertEqual(self.post(
            "upload?project=123&name=bad.txt", b"plain text content",
            content_type="application/octet-stream",
        )[0], 415)
        # Over 50 MiB Content-Length rejected with 413
        self.assertEqual(self.post(
            "upload?project=123&name=huge.mp3", b"x",
            content_type="application/octet-stream", length=50 * 1024 * 1024 + 1,
        )[0], 413)

        # Image > 20 MiB rejected with 413 by upload_asset
        oversized = CONFIG["CACHE"] / "tmp-big.bin"
        oversized.write_bytes(raw_png)
        with self.assertRaises(BRIDGE["BridgeError"]) as raised:
            BRIDGE["upload_asset"]({"project": "123", "name": "big.png"}, oversized, 20 * 1024 * 1024 + 1)
        self.assertEqual(raised.exception.status, 413)
        oversized.unlink()

        # Successful image upload strips path/control chars/ext and passes 172s HTTP timeout
        status, _, uploaded_img = self.post(
            "upload?project=123&team=789&name=C%3A%5Cdir%5C%E8%A7%92%E8%89%B2%0A%E5%9B%BE.JPEG",
            raw_png, content_type="application/octet-stream",
        )
        self.assertEqual(status, 200, uploaded_img)
        self.assertEqual(uploaded_img["type"], "image")
        self.assertEqual(uploaded_img["assetId"], "asset-99")
        self.assertEqual(uploaded_img["url"], "https://cdn.example.com/assets/u1")
        self.assertRegex(uploaded_img["name"], r"^角色图-[0-9a-f]{8}\.png$")
        cmd = self.commands("asset")[-1]
        self.assertEqual(cmd[:2], ["asset", "upload"])
        self.assertTrue(cmd[2].endswith(".png"))
        self.assertEqual(cmd[3:], [
            "--type=image", "--name=" + uploaded_img["name"], "--project=123",
            "--team=789", "--timeout-http=172s",
        ])

        # Successful audio upload with empty name falls back to 画布素材
        status, _, uploaded_aud = self.post(
            "upload?project=123&name=.mp3", raw_mp3, content_type="application/octet-stream",
        )
        self.assertEqual(status, 200, uploaded_aud)
        self.assertEqual(uploaded_aud["type"], "audio")
        self.assertRegex(uploaded_aud["name"], r"^画布素材-[0-9a-f]{8}\.mp3$")
        cmd_aud = self.commands("asset")[-1]
        self.assertTrue(cmd_aud[2].endswith(".mp3"))
        self.assertEqual(cmd_aud[3:], [
            "--type=audio", "--name=" + uploaded_aud["name"], "--project=123", "--timeout-http=172s",
        ])

        # Private returned URL -> 502; network failure -> 502 without retry
        with patch.dict(os.environ, {"CANVAS_TEST_UPLOAD_URL": "http://127.0.0.1/bad"}):
            self.assertEqual(self.post(
                "upload?project=123&name=a.png", raw_png, content_type="application/octet-stream",
            )[0], 502)
        before = len(self.commands("asset"))
        with patch.dict(os.environ, {"CANVAS_TEST_CLI_NETWORK_FAILURE": "asset"}):
            status, _, err = self.post(
                "upload?project=123&name=a.png", raw_png, content_type="application/octet-stream",
            )
        self.assertEqual(status, 502)
        self.assertIn("上传状态未确认，请重新上传", err["error"])
        self.assertEqual(len(self.commands("asset")), before + 1)

        # Concurrency limit (2) returns 429 when exhausted
        slots = BRIDGE["UPLOAD_SLOTS"]
        slots.acquire()
        slots.acquire()
        try:
            self.assertEqual(self.post(
                "upload?project=123&name=a.png", raw_png, content_type="application/octet-stream",
            )[0], 429)
        finally:
            slots.release()
            slots.release()

    def test_legacy_requests_keep_exact_cli_command_line(self):
        img_draft = {"type": "image", "projectId": "123", "model": "gpt-image-2", "prompt": "legacy image"}
        status, _, img_preview = self.post("prepare", img_draft)
        self.assertEqual(status, 200, img_preview)
        self.assertEqual(self.post("submit", {"ticket": img_preview["ticket"], "confirmed": True})[0], 200)
        img_cmd = self.commands("generate")[-1]
        img_record = self.last_params()
        self.assertEqual(img_cmd, [
            "generate", "image", "--project=123", "--prompt=legacy image", "--model=gpt-image-2",
            "--idempotency-key=" + img_preview["ticket"],
            "--params-json=" + img_record["path"], "--timeout-http=20s",
        ])
        self.assertTrue(img_record["is_abs"])
        self.assertEqual(img_record["mode"], 0o600)
        self.assertFalse(Path(img_record["path"]).exists())
        self.assertEqual(img_record["params"], {
            "num_images": 1, "ratio": "16:9", "image_resolution": "1K",
        })
        self.assertIs(type(img_record["params"]["num_images"]), int)
        self.assertIs(type(img_record["params"]["ratio"]), str)
        self.assertIs(type(img_record["params"]["image_resolution"]), str)

        vid_draft = {"type": "video", "projectId": "123", "model": "video-exact", "prompt": "legacy video"}
        with patch.dict(BRIDGE, {"estimate": lambda job: 5}):
            status, _, vid_preview = self.post("prepare", vid_draft)
            self.assertEqual(status, 200, vid_preview)
            self.assertEqual(self.post("submit", {"ticket": vid_preview["ticket"], "confirmed": True})[0], 200)
        vid_cmd = self.commands("generate")[-1]
        vid_record = self.last_params()
        self.assertEqual(vid_cmd, [
            "generate", "video", "--project=123", "--prompt=legacy video", "--model=video-exact",
            "--idempotency-key=" + vid_preview["ticket"],
            "--params-json=" + vid_record["path"], "--timeout-http=20s",
        ])
        self.assertTrue(vid_record["is_abs"])
        self.assertEqual(vid_record["mode"], 0o600)
        self.assertFalse(Path(vid_record["path"]).exists())
        self.assertEqual(vid_record["params"], {
            "duration": 5, "resolution": "720p", "generate_type": "t2v", "audio": True,
        })
        self.assertIs(type(vid_record["params"]["duration"]), int)
        self.assertIs(type(vid_record["params"]["resolution"]), str)
        self.assertIs(type(vid_record["params"]["generate_type"]), str)
        self.assertIs(vid_record["params"]["audio"], True)

    def test_cli_error_reason_formatting_and_sanitization(self):
        def call_with_error(error_obj):
            payload = json.dumps({"schema": "updream.cli/v1", "ok": False, "error": error_obj})
            with patch.dict(os.environ, {"CANVAS_TEST_CLI_ERROR_JSON": payload}):
                return self.get("projects")

        # INVALID_ARGUMENT with both message and backend_code
        status, _, result = call_with_error({
            "code": "INVALID_ARGUMENT",
            "message": "提示词包含不支持的内容",
            "details": {"backend_code": "ERR_PROMPT_01"},
        })
        self.assertEqual(status, 400)
        self.assertEqual(
            result["error"],
            "UPdream 拒绝了参数，请核对项目和模型设置。原因：提示词包含不支持的内容（ERR_PROMPT_01）",
        )

        # Only message (details is not a dict)
        status, _, result = call_with_error({
            "code": "INVALID_ARGUMENT",
            "message": "比例不合法",
            "details": "non-dict-details",
        })
        self.assertEqual(status, 400)
        self.assertEqual(result["error"], "UPdream 拒绝了参数，请核对项目和模型设置。原因：比例不合法")

        # Only backend_code (no message)
        status, _, result = call_with_error({
            "code": "INVALID_ARGUMENT",
            "details": {"backend_code": "ERR.RATIO-2"},
        })
        self.assertEqual(status, 400)
        self.assertEqual(result["error"], "UPdream 拒绝了参数，请核对项目和模型设置。原因：ERR.RATIO-2")

        # Neither message nor backend_code -> exact legacy text
        status, _, result = call_with_error({"code": "INVALID_ARGUMENT"})
        self.assertEqual(status, 400)
        self.assertEqual(result["error"], "UPdream 拒绝了参数，请核对项目和模型设置。")

        # Non-string message and non-dict details -> exact legacy text
        status, _, result = call_with_error({"code": "INVALID_ARGUMENT", "message": 42, "details": ["bad"]})
        self.assertEqual(status, 400)
        self.assertEqual(result["error"], "UPdream 拒绝了参数，请核对项目和模型设置。")

        # Sanitization: sk- key, http/https URL, home path, control chars/newlines, bad backend_code
        home_file = str(self.home / ".updream" / "cli.json")
        dirty = (
            f"  第一行\r\n\t密钥 sk-live_99.foo*bar-baz\x00 "
            f"见 https://secret.example.com/v1?k=1 和 http://127.0.0.1/x 路径 {home_file}  "
        )
        status, _, result = call_with_error({
            "code": "INVALID_ARGUMENT",
            "message": dirty,
            "details": {"backend_code": "BAD CODE WITH SPACE"},
        })
        self.assertEqual(status, 400)
        msg = result["error"]
        self.assertIn("原因：第一行 密钥 sk-*** 见 [地址] 和 [地址] 路径 ~/.updream/cli.json", msg)
        self.assertNotIn("sk-live_99", msg)
        self.assertNotIn("secret.example.com", msg)
        self.assertNotIn("127.0.0.1", msg)
        self.assertNotIn(str(self.home), msg)
        self.assertNotIn("\n", msg)
        self.assertNotIn("\r", msg)
        self.assertNotIn("\t", msg)
        self.assertNotIn("\x00", msg)
        self.assertNotIn("BAD CODE", msg)

        # Length cap (300 chars) and backend_code length cap (80 chars)
        base = BRIDGE["CLI_ERRORS"]["PERMISSION_DENIED"][1]
        status, _, result = call_with_error({
            "code": "PERMISSION_DENIED",
            "message": "长" * 400,
            "details": {"backend_code": "A" * 81},
        })
        self.assertEqual(status, 403)
        self.assertEqual(result["error"], base + "原因：" + ("长" * 300))

        # Other allowed detail codes preserve HTTP status; non-detail codes keep fixed message
        for code, expected_status in (("INSUFFICIENT_CREDIT", 402), ("NOT_FOUND", 404), ("CONFLICT", 409)):
            status, _, result = call_with_error({
                "code": code, "message": "具体原因", "details": {"backend_code": "CODE_1"},
            })
            self.assertEqual(status, expected_status)
            self.assertEqual(result["error"], BRIDGE["CLI_ERRORS"][code][1] + "原因：具体原因（CODE_1）")

        status, _, result = call_with_error({
            "code": "UPSTREAM_ERROR", "message": "should not appear", "details": {"backend_code": "E500"},
        })
        self.assertEqual(status, 502)
        self.assertEqual(result["error"], BRIDGE["CLI_ERRORS"]["UPSTREAM_ERROR"][1])

    def test_image_estimate_query_parameters_and_midjourney_skip(self):
        calls = []

        class EstimateConnection:
            status = 200

            def __init__(self, host, *, timeout):
                self.host = host

            def request(self, method, url, *, headers):
                parsed = urlsplit(url)
                calls.append((self.host, method, parsed.path, parse_qs(parsed.query), headers))

            def getresponse(self):
                return self

            def read(self, size):
                return b'{"data":{"estimated_credits":6}}'

            def close(self):
                pass

        with patch.dict(BRIDGE, {"HTTPSConnection": EstimateConnection}):
            # Both image_resolution and image_quality + 2 reference images + teamId
            status, _, preview = self.post("prepare", {
                "type": "image", "projectId": "123", "teamId": "789", "model": "img-qual",
                "prompt": "portrait", "resolution": "1K", "quality": "medium",
                "referenceUrls": ["https://cdn.example.com/r1.png", "https://cdn.example.com/r2.png"],
            })
            self.assertEqual(status, 200, preview)
            self.assertEqual(preview["estimatedCredits"], 6)
            host, method, path, query, headers = calls[-1]
            self.assertEqual((host, method, path), ("www.updream.cn", "GET", "/api/credit/estimate"))
            self.assertEqual(headers["X-Workspace"], "team:789")
            self.assertEqual(query, {
                "service_type": ["IMAGE"],
                "model_name": ["img-qual"],
                "quantity": ["1"],
                "quality": ["1K/medium"],
                "num_ref_images": ["2"],
                "has_sound": ["0"],
                "has_ref_video": ["0"],
            })

            # Only image_resolution (no image_quality)
            status, _, preview = self.post("prepare", {
                "type": "image", "projectId": "123", "model": "gpt-image-2", "prompt": "landscape",
            })
            self.assertEqual(status, 200, preview)
            self.assertEqual(calls[-1][3], {
                "service_type": ["IMAGE"],
                "model_name": ["gpt-image-2"],
                "quantity": ["1"],
                "quality": ["1K"],
                "num_ref_images": ["0"],
                "has_sound": ["0"],
                "has_ref_video": ["0"],
            })

            # Only image_quality (no image_resolution)
            status, _, preview = self.post("prepare", {
                "type": "image", "projectId": "123", "model": "img-qual-only", "prompt": "icon",
            })
            self.assertEqual(status, 200, preview)
            self.assertEqual(calls[-1][3], {
                "service_type": ["IMAGE"],
                "model_name": ["img-qual-only"],
                "quantity": ["1"],
                "quality": ["high"],
                "num_ref_images": ["0"],
                "has_sound": ["0"],
                "has_ref_video": ["0"],
            })

            # Neither image_resolution nor image_quality -> fallback 720p
            status, _, preview = self.post("prepare", {
                "type": "image", "projectId": "123", "model": "img-plain", "prompt": "sketch",
            })
            self.assertEqual(status, 200, preview)
            self.assertEqual(calls[-1][3], {
                "service_type": ["IMAGE"],
                "model_name": ["img-plain"],
                "quantity": ["1"],
                "quality": ["720p"],
                "num_ref_images": ["0"],
                "has_sound": ["0"],
                "has_ref_video": ["0"],
            })

            # Explicit num_images and missing num_images fallback to 1
            BRIDGE["estimate"]({
                "type": "image", "teamId": "", "model": "img-plain", "params": {"num_images": 4},
            })
            self.assertEqual(calls[-1][3]["quantity"], ["4"])
            BRIDGE["estimate"]({
                "type": "image", "teamId": "", "model": "img-plain", "params": {},
            })
            self.assertEqual(calls[-1][3]["quantity"], ["1"])

            # midjourney must not send any estimate request on prepare or submit
            before = len(calls)
            status, _, mj = self.post("prepare", {
                "type": "image", "projectId": "123", "model": "midjourney", "prompt": "dream",
            })
            self.assertEqual(status, 200, mj)
            self.assertIsNone(mj["estimatedCredits"])
            self.assertEqual(self.post("submit", {"ticket": mj["ticket"], "confirmed": True})[0], 200)
            self.assertEqual(len(calls), before)

    def test_image_estimate_failure_allows_prepare_and_submit_rechecks_price(self):
        # Default OfflineConnection causes estimate 502 -> image prepare still succeeds with None
        draft = {"type": "image", "projectId": "123", "model": "gpt-image-2", "prompt": "fallback"}
        status, _, preview = self.post("prepare", draft)
        self.assertEqual(status, 200, preview)
        self.assertIsNone(preview["estimatedCredits"])
        self.assertEqual(self.post("submit", {"ticket": preview["ticket"], "confirmed": True})[0], 200)
        self.assertEqual(len(self.commands("generate")), 1)

        # 401 from missing credentials still raises 401 on image prepare
        with patch.dict(os.environ, {"UPDREAM_API_KEY": ""}):
            status, _, err = self.post("prepare", draft)
        self.assertEqual(status, 401)
        self.assertIn("图片积分", err["error"])

        # 401 from estimate endpoint still raises 401 on image prepare
        class UnauthorizedConnection:
            status = 401

            def __init__(self, host, *, timeout):
                pass

            def request(self, method, url, *, headers):
                pass

            def getresponse(self):
                return self

            def close(self):
                pass

        with patch.dict(BRIDGE, {"HTTPSConnection": UnauthorizedConnection}):
            self.assertEqual(self.post("prepare", draft)[0], 401)

        # Image price increase before submit returns 409 without calling generate
        before_gen = len(self.commands("generate"))
        with patch.dict(BRIDGE, {"estimate": lambda job: 5}):
            status, _, quoted = self.post("prepare", draft)
        self.assertEqual(status, 200, quoted)
        self.assertEqual(quoted["estimatedCredits"], 5)
        with patch.dict(BRIDGE, {"estimate": lambda job: 6}):
            status, _, err = self.post("submit", {"ticket": quoted["ticket"], "confirmed": True})
        self.assertEqual(status, 409)
        self.assertIn("图片报价", err["error"])
        self.assertEqual(len(self.commands("generate")), before_gen)

        # Image quote recheck failure (502) returns 409 with 图片报价 without calling generate
        with patch.dict(BRIDGE, {"estimate": lambda job: 5}):
            quoted2 = self.post("prepare", draft)[2]
        status, _, err = self.post("submit", {"ticket": quoted2["ticket"], "confirmed": True})
        self.assertEqual(status, 409)
        self.assertIn("图片报价", err["error"])
        self.assertEqual(len(self.commands("generate")), before_gen)

    def test_video_estimate_query_parameters_unchanged(self):
        queries = []

        class EstimateConnection:
            status = 200

            def __init__(self, host, *, timeout):
                pass

            def request(self, method, url, *, headers):
                queries.append(parse_qs(urlsplit(url).query))

            def getresponse(self):
                return self

            def read(self, size):
                return b'{"data":{"estimated_credits":10}}'

            def close(self):
                pass

        # Video prepare fails when estimate fails (unlike image)
        vid_draft = {"type": "video", "projectId": "123", "model": "video-exact", "prompt": "clip"}
        status, _, err = self.post("prepare", vid_draft)
        self.assertEqual(status, 502)
        self.assertIn("视频积分", err["error"])

        with patch.dict(BRIDGE, {"HTTPSConnection": EstimateConnection}):
            status, _, preview = self.post("prepare", vid_draft)
            self.assertEqual(status, 200, preview)
            self.assertEqual(queries[-1], {
                "service_type": ["VIDEO"],
                "model_name": ["video-exact"],
                "quantity": ["5"],
                "quality": ["720p"],
                "generate_type": ["t2v"],
                "num_ref_images": ["0"],
                "has_sound": ["1"],
                "has_ref_video": ["0"],
                "ref_video_seconds": ["0"],
            })

            mode_draft = {
                "type": "video", "projectId": "123", "model": "kling-v3.0-std",
                "prompt": "clip", "mode": "pro", "audio": False,
                "referenceUrls": ["https://cdn.example.com/frame.png"],
            }
            status, _, preview2 = self.post("prepare", mode_draft)
            self.assertEqual(status, 200, preview2)
            self.assertEqual(queries[-1], {
                "service_type": ["VIDEO"],
                "model_name": ["kling-v3.0-std"],
                "quantity": ["5"],
                "quality": ["720p"],
                "generate_type": ["i2v"],
                "num_ref_images": ["1"],
                "has_sound": ["0"],
                "has_ref_video": ["0"],
                "ref_video_seconds": ["0"],
                "mode": ["pro"],
            })

        # Video price increase error text stays 视频报价
        with patch.dict(BRIDGE, {"estimate": lambda job: 11}):
            status, _, err = self.post("submit", {"ticket": preview["ticket"], "confirmed": True})
        self.assertEqual(status, 409)
        self.assertIn("视频报价", err["error"])
        self.assertEqual(self.commands("generate"), [])

    def test_image_output_format_fields_params_validation_and_defaults(self):
        # Catalog exposes transparency and output format metadata
        row, = self.get("models?type=image")[2]["models"]
        self.assertIs(row["supports_transparency"], False)
        self.assertEqual(row["output_formats"], ["png", "jpeg"])
        self.assertEqual(row["default_output_format"], "png")

        estimate_queries = []

        class EstimateConnection:
            status = 200

            def __init__(self, host, *, timeout):
                pass

            def request(self, method, url, *, headers):
                estimate_queries.append(parse_qs(urlsplit(url).query))

            def getresponse(self):
                return self

            def read(self, size):
                return b'{"data":{"estimated_credits":4}}'

            def close(self):
                pass

        with patch.dict(BRIDGE, {"HTTPSConnection": EstimateConnection}):
            # Default (omitted and "") sends neither transparent_background nor output_format
            for extra in ({}, {"outputFormat": ""}):
                status, _, default_preview = self.post("prepare", {
                    "type": "image", "projectId": "123", "model": "img-both-fmt",
                    "prompt": "sticker", **extra,
                })
                self.assertEqual(status, 200, default_preview)
                self.assertEqual(default_preview["request"]["params"], {
                    "num_images": 1, "ratio": "1:1", "image_resolution": "1K",
                })
                self.assertEqual(self.post("submit", {"ticket": default_preview["ticket"], "confirmed": True})[0], 200)
                cmd = self.commands("generate")[-1]
                record = self.last_params()
                self.assertEqual(cmd, [
                    "generate", "image", "--project=123", "--prompt=sticker", "--model=img-both-fmt",
                    "--idempotency-key=" + default_preview["ticket"],
                    "--params-json=" + record["path"], "--timeout-http=20s",
                ])
                self.assertEqual(record["params"], {
                    "num_images": 1, "ratio": "1:1", "image_resolution": "1K",
                })
                self.assertEqual(record["mode"], 0o600)
                self.assertFalse(Path(record["path"]).exists())
            base_query = estimate_queries[-1]

            # transparent with png in output_formats sets both transparent_background and output_format=png
            status, _, trans_png = self.post("prepare", {
                "type": "image", "projectId": "123", "model": "img-trans-png",
                "prompt": "sticker", "outputFormat": "transparent",
            })
            self.assertEqual(status, 200, trans_png)
            self.assertEqual(trans_png["request"]["params"], {
                "num_images": 1, "ratio": "1:1", "image_resolution": "1K",
                "transparent_background": True, "output_format": "png",
            })
            self.assertEqual(estimate_queries[-1], {**base_query, "model_name": ["img-trans-png"]})
            self.assertEqual(self.post("submit", {"ticket": trans_png["ticket"], "confirmed": True})[0], 200)
            submitted = self.commands("generate")[-1]
            record = self.last_params()
            self.assertNotIn("--param", submitted)
            self.assertIn("--params-json=" + record["path"], submitted)
            self.assertIs(record["params"]["transparent_background"], True)
            self.assertEqual(record["params"]["output_format"], "png")
            self.assertIs(type(record["params"]["output_format"]), str)
            self.assertEqual(record["mode"], 0o600)
            self.assertFalse(Path(record["path"]).exists())

            # transparent without png in output_formats (or missing output_formats) omits output_format
            for model_id in ("img-trans-no-png", "img-trans-no-fmt"):
                status, _, trans_only = self.post("prepare", {
                    "type": "image", "projectId": "123", "model": model_id,
                    "prompt": "cutout", "outputFormat": "transparent",
                })
                self.assertEqual(status, 200, trans_only)
                self.assertEqual(trans_only["request"]["params"], {
                    "num_images": 1, "ratio": "1:1", "transparent_background": True,
                })

            # svg sets output_format=svg and never passes transparent_background (even if model supports both)
            for model_id in ("img-svg", "img-both-fmt"):
                status, _, svg_preview = self.post("prepare", {
                    "type": "image", "projectId": "123", "model": model_id,
                    "prompt": "logo", "outputFormat": "svg",
                })
                self.assertEqual(status, 200, svg_preview)
                self.assertEqual(svg_preview["request"]["params"], {
                    "num_images": 1, "ratio": "1:1", "image_resolution": "1K",
                    "output_format": "svg",
                })
                self.assertNotIn("transparent_background", svg_preview["request"]["params"])
                self.assertEqual(estimate_queries[-1], {**base_query, "model_name": [model_id]})
                self.assertEqual(self.post("submit", {"ticket": svg_preview["ticket"], "confirmed": True})[0], 200)
                submitted = self.commands("generate")[-1]
                record = self.last_params()
                self.assertNotIn("--param", submitted)
                self.assertIn("--params-json=" + record["path"], submitted)
                self.assertEqual(record["params"]["output_format"], "svg")
                self.assertIs(type(record["params"]["output_format"]), str)
                self.assertNotIn("transparent_background", record["params"])
                self.assertEqual(record["mode"], 0o600)
                self.assertFalse(Path(record["path"]).exists())

        # Unsupported models rejected with exact messages
        for model_id in ("gpt-image-2", "img-svg", "img-plain"):
            status, _, err = self.post("prepare", {
                "type": "image", "projectId": "123", "model": model_id,
                "prompt": "x", "outputFormat": "transparent",
            })
            self.assertEqual(status, 400)
            self.assertEqual(err["error"], "此 UPdream 模型不支持透明背景。")

        for model_id in ("gpt-image-2", "img-trans-png", "img-plain"):
            status, _, err = self.post("prepare", {
                "type": "image", "projectId": "123", "model": model_id,
                "prompt": "x", "outputFormat": "svg",
            })
            self.assertEqual(status, 400)
            self.assertEqual(err["error"], "此 UPdream 模型不支持 SVG 输出。")

        # Invalid outputFormat values (including non-strings) rejected with 400
        for bad in ("png", "jpeg", "SVG", "TRANSPARENT", " svg", 123, 0, True, False, [], {}):
            status, _, _ = self.post("prepare", {
                "type": "image", "projectId": "123", "model": "img-both-fmt",
                "prompt": "x", "outputFormat": bad,
            })
            self.assertEqual(status, 400, f"expected 400 for outputFormat={bad!r}")

        # Non-image types reject non-empty outputFormat (and accept empty)
        non_image_drafts = (
            {"type": "video", "projectId": "123", "model": "video-exact", "prompt": "clip"},
            {"type": "text", "projectId": "123", "model": "text-plain", "prompt": "hi"},
            {"type": "audio", "projectId": "123", "model": "tts-pro", "prompt": "hi", "voiceId": "v-1"},
            {"type": "music", "projectId": "123", "model": "music-2.6", "prompt": "pop", "lyrics": "la"},
        )
        for draft in non_image_drafts:
            for bad in ("transparent", "svg", "png", 123, False):
                self.assertEqual(self.post("prepare", {**draft, "outputFormat": bad})[0], 400)
        self.assertEqual(self.post("prepare", {**non_image_drafts[1], "outputFormat": ""})[0], 200)

    def test_svg_download_sniffing_headers_limits_and_upload_rejection(self):
        def make_connection(payload, *, content_length="auto", max_chunk=None):
            stream = BytesIO(payload)
            length_header = str(len(payload)) if content_length == "auto" else content_length

            class FakeMediaConnection:
                status = 200

                def __init__(self, host, timeout):
                    pass

                def request(self, method, path, *, headers):
                    pass

                def getresponse(self):
                    return self

                def getheader(self, name):
                    return length_header if name == "Content-Length" else None

                def read(self, size):
                    step = min(size, max_chunk) if max_chunk else size
                    return stream.read(step)

                def close(self):
                    pass

            return FakeMediaConnection

        # media_type itself stays unchanged and does not recognize SVG
        self.assertIsNone(BRIDGE["media_type"](b'<svg xmlns="http://www.w3.org/2000/svg"></svg>'))

        # Valid SVGs: plain, self-closing, BOM + XML declaration + comments + DOCTYPE, short reads
        valid_svgs = (
            b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
            b"<svg/>",
            b"<svg\nwidth='4'></svg>",
            (
                b"\xef\xbb\xbf  \n"
                b'<?xml version="1.0" encoding="UTF-8"?>\n'
                b"<!-- generated by tool -->\n"
                b'<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" '
                b'"http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n'
                b"<!-- second comment -->\n"
                b'<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="4"/></svg>'
            ),
            b'<!DOCTYPE svg [<!ENTITY x "1">]><svg><rect/></svg>',
        )
        for idx, payload in enumerate(valid_svgs):
            conn = make_connection(payload, max_chunk=7 if idx == 3 else None)
            with patch.dict(BRIDGE, {"public_https": conn}):
                status, headers, body = self.get("result?id=task-svg&project=123")
            self.assertEqual(status, 200, payload[:40])
            self.assertEqual(headers.get_content_type(), "image/svg+xml")
            self.assertEqual(headers.get("Content-Security-Policy"), "sandbox; default-src 'none'")
            self.assertEqual(headers.get_all("X-Content-Type-Options"), ["nosniff"])
            self.assertEqual(body, payload)

        # Truncated SVG with mismatched Content-Length fails with 502
        short_svg = b'<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'
        with patch.dict(BRIDGE, {"public_https": make_connection(short_svg, content_length=str(len(short_svg) + 10), max_chunk=5)}):
            self.assertEqual(self.get("result?id=task-svg&project=123")[0], 502)

        # Non-SVG PNG result does not receive SVG CSP header
        raw_png = png(2, 2, lambda x, y: b"\xff\x00\x00\xff")
        with patch.dict(BRIDGE, {"public_https": make_connection(raw_png, max_chunk=5)}):
            status, headers, body = self.get("result?id=task-one&project=123")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), "image/png")
        self.assertIsNone(headers.get("Content-Security-Policy"))
        self.assertEqual(headers.get_all("X-Content-Type-Options"), ["nosniff"])
        self.assertEqual(body, raw_png)

        # HTML masquerading as SVG and invalid tags rejected with 415
        fake_svgs = (
            b"<!DOCTYPE html><html><body><svg></svg></body></html>",
            b"<html><body><svg></svg></body></html>",
            b"<!DOCTYPE html><svg></svg>",
            b"<!-- <svg> --><html></html>",
            b"<svgfoo></svgfoo>",
            b"<SVG></SVG>",
            b"<script>alert(1)</script><svg></svg>",
            b'<?xml version="1.0"?><html><svg/></html>',
            b"<svg",
        )
        for fake in fake_svgs:
            with patch.dict(BRIDGE, {"public_https": make_connection(fake, content_length=None)}):
                status, _, _ = self.get("result?id=task-svg&project=123")
            self.assertEqual(status, 415, f"expected 415 for {fake!r}")

        # SVG size limits: 4 MiB exact passes, 4 MiB + 1 fails (both with and without Content-Length), and respects limit
        svg_prefix = b'<svg xmlns="http://www.w3.org/2000/svg"><!--'
        svg_suffix = b"--></svg>"
        svg_4mib = svg_prefix + b"a" * (4 * 1024 * 1024 - len(svg_prefix) - len(svg_suffix)) + svg_suffix
        self.assertEqual(len(svg_4mib), 4 * 1024 * 1024)
        with patch.dict(BRIDGE, {"public_https": make_connection(svg_4mib)}):
            status, headers, body = self.get("result?id=task-svg&project=123")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), "image/svg+xml")
        self.assertEqual(len(body), 4 * 1024 * 1024)

        svg_over = svg_4mib[:-len(svg_suffix)] + b"a" + svg_suffix
        self.assertEqual(len(svg_over), 4 * 1024 * 1024 + 1)
        for cl in ("auto", None):
            with patch.dict(BRIDGE, {"public_https": make_connection(svg_over, content_length=cl)}):
                self.assertEqual(self.get("result?id=task-svg&project=123")[0], 413)

        # Caller-provided limit < 4 MiB is also enforced for SVG
        medium_svg = b'<svg xmlns="http://www.w3.org/2000/svg">' + b"x" * 200 + b"</svg>"
        target = CONFIG["CACHE"] / "small-limit.svg"
        with patch.dict(BRIDGE, {"public_https": make_connection(medium_svg, content_length=None)}):
            with self.assertRaises(BRIDGE["BridgeError"]) as raised:
                BRIDGE["download_media"]("https://cdn.example.com/out.svg", target, 100)
        self.assertEqual(raised.exception.status, 413)

        # upload_asset must continue rejecting SVG with 415
        for payload in (valid_svgs[0], valid_svgs[3]):
            status, _, _ = self.post(
                "upload?project=123&name=vector.svg", payload,
                content_type="application/octet-stream",
            )
            self.assertEqual(status, 415)

    def test_submit_params_json_types_permissions_cleanup_and_write_failure(self):
        # 检查 JSON 各类值（无多余引号的字符串、数字、布尔、数组）、0600 权限与成功后清理。
        img_draft = {
            "type": "image", "projectId": "123", "model": "img-trans-png",
            "prompt": "sticker", "outputFormat": "transparent",
            "referenceUrls": ["https://cdn.example.com/r1.png", "https://cdn.example.com/r2.png"],
        }
        img_preview = self.post("prepare", img_draft)[2]
        self.assertEqual(self.post("submit", {"ticket": img_preview["ticket"], "confirmed": True})[0], 200)
        cmd = self.commands("generate")[-1]
        record = self.last_params()
        self.assertNotIn("--param", cmd)
        self.assertIn("--params-json=" + record["path"], cmd)
        self.assertTrue(record["is_abs"])
        self.assertEqual(record["mode"], 0o600)
        self.assertFalse(Path(record["path"]).exists())
        params = record["params"]
        self.assertEqual(params, {
            "num_images": 1,
            "ratio": "1:1",
            "image_resolution": "1K",
            "reference_images": ["https://cdn.example.com/r1.png", "https://cdn.example.com/r2.png"],
            "transparent_background": True,
            "output_format": "png",
        })
        self.assertIs(type(params["image_resolution"]), str)
        self.assertFalse(params["image_resolution"].startswith('"'))
        self.assertIs(type(params["num_images"]), int)
        self.assertIs(params["transparent_background"], True)
        self.assertIs(type(params["reference_images"]), list)

        # 检查浮点数与非 ASCII 字符按 UTF-8（ensure_ascii=False）写入。
        tts_preview = self.post("prepare", {
            "type": "audio", "projectId": "123", "model": "tts-pro", "prompt": "你好",
            "voiceId": "custom-v", "speed": 1.25, "pitch": -3, "emotion": "happy",
        })[2]
        self.assertEqual(self.post("submit", {"ticket": tts_preview["ticket"], "confirmed": True})[0], 200)
        tts_record = self.last_params()
        self.assertIs(type(tts_record["params"]["speed"]), float)
        self.assertEqual(tts_record["params"]["speed"], 1.25)
        self.assertIs(type(tts_record["params"]["pitch"]), int)
        self.assertEqual(tts_record["params"]["pitch"], -3)
        self.assertFalse(Path(tts_record["path"]).exists())

        music_preview = self.post("prepare", {
            "type": "music", "projectId": "123", "model": "happyshrimp-2.0",
            "prompt": "upbeat", "title": "夏日",
            "audioRefs": [{"url": "https://cdn.example.com/a1.mp3"}],
        })[2]
        self.assertEqual(self.post("submit", {"ticket": music_preview["ticket"], "confirmed": True})[0], 200)
        music_record = self.last_params()
        self.assertIn('"夏日"', music_record["raw"])
        self.assertEqual(music_record["params"]["title"], "夏日")
        self.assertEqual(music_record["mode"], 0o600)
        self.assertFalse(Path(music_record["path"]).exists())

        # params 为空时不传 --params-json，也不写入临时文件。
        before_params = len(self.params_records())
        text_preview = self.post("prepare", {
            "type": "text", "projectId": "123", "model": "text-plain", "prompt": "纯文本",
        })[2]
        self.assertEqual(text_preview["request"]["params"], {})
        self.assertEqual(self.post("submit", {"ticket": text_preview["ticket"], "confirmed": True})[0], 200)
        text_cmd = self.commands("generate")[-1]
        self.assertNotIn("--param", text_cmd)
        self.assertFalse(any(arg.startswith("--params-json=") for arg in text_cmd))
        self.assertEqual(len(self.params_records()), before_params)

        # CLI 失败后删除临时文件，且字符串值（如 "2K"）不含多余引号。
        qual_draft = {
            "type": "image", "projectId": "123", "model": "img-qual",
            "prompt": "hi", "resolution": "2K",
        }
        err_payload = json.dumps({
            "schema": "updream.cli/v1", "ok": False,
            "error": {"code": "INVALID_ARGUMENT", "message": "bad param"},
        })
        fail_ticket = self.post("prepare", qual_draft)[2]["ticket"]
        with patch.dict(os.environ, {"CANVAS_TEST_CLI_ERROR_JSON": err_payload}):
            status, _, _ = self.post("submit", {"ticket": fail_ticket, "confirmed": True})
        self.assertEqual(status, 400)
        fail_record = self.last_params()
        self.assertTrue(fail_record["is_abs"])
        self.assertEqual(fail_record["mode"], 0o600)
        self.assertEqual(fail_record["params"]["image_resolution"], "2K")
        self.assertFalse(Path(fail_record["path"]).exists())

        # CLI 超时后删除临时文件、保留 504 提示，且确认凭证仍为一次性。
        timeout_ticket = self.post("prepare", qual_draft)[2]["ticket"]
        orig_cli = BRIDGE["cli"]
        with patch.dict(os.environ, {"CANVAS_TEST_CLI_SLEEP": "generate"}), patch.dict(
            BRIDGE, {"cli": lambda *a, **kw: orig_cli(*a, timeout=2)},
        ):
            status, _, timeout_err = self.post(
                "submit", {"ticket": timeout_ticket, "confirmed": True}, timeout=10,
            )
        self.assertEqual(status, 504)
        self.assertIn(timeout_ticket, timeout_err["error"])
        timeout_record = self.last_params()
        self.assertTrue(timeout_record["is_abs"])
        self.assertEqual(timeout_record["mode"], 0o600)
        self.assertEqual(timeout_record["params"]["image_resolution"], "2K")
        self.assertFalse(Path(timeout_record["path"]).exists())
        self.assertEqual(self.post("submit", {"ticket": timeout_ticket, "confirmed": True})[0], 409)

        # 临时文件创建失败或写入失败时返回 503 中文提示，不得调用 CLI，也不遗留文件。
        write_fail_ticket = self.post("prepare", qual_draft)[2]["ticket"]
        before_gen = len(self.commands("generate"))

        def fail_create(*args, **kwargs):
            raise OSError("disk full")

        with patch.dict(BRIDGE, {"NamedTemporaryFile": fail_create}):
            status, _, write_err = self.post("submit", {"ticket": write_fail_ticket, "confirmed": True})
        self.assertEqual(status, 503)
        self.assertIn("临时文件", write_err["error"])
        self.assertEqual(len(self.commands("generate")), before_gen)
        self.assertEqual(self.post("submit", {"ticket": write_fail_ticket, "confirmed": True})[0], 409)

        created_paths = []
        real_ntf = BRIDGE["NamedTemporaryFile"]

        class FailingWriteFile:
            def __init__(self, *args, **kwargs):
                self._inner = real_ntf(*args, **kwargs)
                self.name = self._inner.name
                created_paths.append(Path(self.name))

            def __enter__(self):
                return self

            def write(self, data):
                raise OSError("no space left")

            def __exit__(self, *exc):
                self._inner.close()

        partial_ticket = self.post("prepare", qual_draft)[2]["ticket"]
        with patch.dict(BRIDGE, {"NamedTemporaryFile": FailingWriteFile}):
            status, _, partial_err = self.post("submit", {"ticket": partial_ticket, "confirmed": True})
        self.assertEqual(status, 503)
        self.assertIn("临时文件", partial_err["error"])
        self.assertEqual(len(self.commands("generate")), before_gen)
        self.assertEqual(len(created_paths), 1)
        self.assertFalse(created_paths[0].exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
