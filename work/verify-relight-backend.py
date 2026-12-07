"""Offline HTTP contract tests for relight and its browser QA mock."""

from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPResponse
from io import BytesIO
import json
from pathlib import Path
import runpy
import struct
import subprocess
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore, Event, Lock
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import zlib


WORK = Path(__file__).resolve().parent
PREVIEW = runpy.run_path(str(WORK.parent / "outputs" / "preview-canvas.py"))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
QA = runpy.run_path(str(WORK / "qa-backend.py"))["TestBackend"]
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
HOST = "127.0.0.1:9"
ORIGIN = f"http://{HOST}"
PROMPT = "目标光照：从画面右前方斜上方照射。\n- 光质：硬光，投影边缘清晰。"
SOFT_PROMPT = "目标光照：从画面右前方斜上方照射。\n- 光质：柔光，几乎没有清晰投影。"


def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def rgb_png(width, height, pixel):
    row = b"\0" + bytes(channel for x in range(width) for channel in pixel(x))
    return (PNG_SIGNATURE + png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + png_chunk(b"IDAT", zlib.compress(row * height)) + png_chunk(b"IEND", b""))


SOURCE = rgb_png(100, 80, lambda x: (x, 100, 200))
LIGHTING = rgb_png(12, 8, lambda x: (2 * x, 60, 20))
MODEL = rgb_png(160, 80, lambda x: (0, 255, 0) if 20 <= x < 140 else (255, 0, 0))
BAD_CRC_LIGHTING = LIGHTING[:-13] + bytes([LIGHTING[-13] ^ 1]) + LIGHTING[-12:]


def image(data):
    return {"dataUrl": "data:image/png;base64," + b64encode(data).decode("ascii")}


def request_body(**changes):
    return {"version": 1, "source": image(SOURCE), "lighting": image(LIGHTING), "prompt": PROMPT,
            "processing": {"denoise": False}, **changes}


def pixels(image_data):
    return subprocess.check_output(
        [CONFIG["find_ffmpeg"](), "-v", "error", "-protocol_whitelist", "pipe", "-f", "png_pipe",
         "-i", "pipe:0", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"],
        input=image_data, timeout=10,
    )


def http_request(data, *, handler=PREVIEW, server=None, method="POST", path="/relight",
                 host=HOST, origin=ORIGIN, content_type="application/json", length=None):
    body = data if isinstance(data, bytes) else json.dumps(data).encode()
    headers = [f"{method} {path} HTTP/1.1", f"Host: {host}", f"Content-Type: {content_type}",
               f"Content-Length: {len(body) if length is None else length}"]
    if origin is not None:
        headers.append(f"Origin: {origin}")
    connection = Mock()
    connection.makefile.return_value = BytesIO("\r\n".join(headers).encode() + b"\r\n\r\n" + body)
    received = bytearray()
    connection.sendall.side_effect = received.extend
    handler(connection, ("127.0.0.1", 12345), server or SimpleNamespace(server_port=9))
    reply_socket = Mock()
    reply_socket.makefile.return_value = BytesIO(received)
    with HTTPResponse(reply_socket) as response:
        response.begin()
        content_type = response.headers.get_content_type()
        content = json.load(response) if content_type == "application/json" else response.read()
        return response.status, content_type, content


class RelightBackendTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.model = Mock(side_effect=self.model_image)
        self.network = Mock(side_effect=AssertionError("测试不允许连接 Magpie"))
        config = patch.dict(CONFIG, {
            "CACHE": self.directory, "request_model_image": self.model,
            "MAGPIE_MCP_PORT": 0, "HTTPConnection": self.network,
            "GENERATION_SLOT": BoundedSemaphore(1), "converter_process": self.convert,
        })
        config.start()
        self.addCleanup(config.stop)

    def tearDown(self):
        self.network.assert_not_called()
        self.assertEqual(list(self.directory.iterdir()), [])

    def convert(self, command, timeout, directory, capture=False):
        self.assertIn(command[0], (CONFIG["find_ffmpeg"](), "/usr/bin/sips"))
        if command[0] != "/usr/bin/sips":
            self.assertEqual(command[command.index("-protocol_whitelist") + 1], "file,pipe")
        return subprocess.run(command, cwd=directory, timeout=timeout, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, check=False)

    def model_image(self, directory, prompt, width, height, references, *, background):
        self.assertEqual((width, height, background), (100, 80, "opaque"))
        self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
        self.assertEqual(Path(references[0]).read_bytes(), SOURCE)
        self.assertTrue(prompt.endswith("\n\n" + PROMPT))
        output = directory / "generated.png"
        output.write_bytes(MODEL)
        return output

    def assert_png(self, response):
        status, mime, data = response
        self.assertEqual((status, mime), (200, "image/png"), response[:2])
        self.assertTrue(data.startswith(PNG_SIGNATURE))
        self.assertEqual(struct.unpack_from(">II", data, 16), (100, 80))
        return data

    def assert_error(self, data, status, message, **options):
        self.assertEqual(http_request(data, **options), (status, "application/json", {"error": message}))

    def assert_lighting_guardrails(self, prompt):
        for instruction in (
            "必须保持不变：角色身份、脸型与五官比例、表情、眼睛形状与颜色、发型与发色、服装款式、"
            "图案与固有色、配饰、姿势、构图、取景与画幅、线稿、画风与上色方式、角色轮廓。",
            "必须整体重做光照。不要只在原有阴影上轻微加减明暗。",
            "原图光影方向与目标光向不一致时，抹去原有光影，按目标光向重新绘制。",
            "按目标光向与角色形体确定投影落点，例如头发在脸和颈上的投影、衣褶与身体之间的遮挡投影。",
            "以任务末尾文字描述中的「光质」为准。硬光下，将亮部、半调、暗部画成分层的色块，"
            "明暗交界线（terminator）要清晰锐利，投影与暗部边缘要硬而干净。",
            "呈现动漫赛璐璐或厚涂的硬阴影质感，禁止用平滑渐变模糊明暗交界。",
            "中等光质只允许投影边缘略柔。只有柔光才允许用渐变表现明暗过渡。",
        ):
            self.assertIn(instruction, prompt)

    def test_v1_preamble_still_accepts_lighting_placeholder(self):
        preamble = CONFIG["RELIGHT_PREAMBLE_V1"]
        guide = "测试光照参考。"
        self.assertEqual(preamble.count("{lighting}"), 1)
        self.assertIn("。" + guide + "\n以附件 1 为底图", preamble.format(lighting=guide))
        self.assertIn("。\n以附件 1 为底图", preamble.format(lighting=""))
        self.assertNotIn("必须整体重做光照", preamble)

    def test_crops_model_output_and_sends_guardrails_with_lighting(self):
        def inspect_references(directory, prompt, width, height, references, *, background):
            self.assertEqual([Path(path).parent for path in references], [directory, directory])
            self.assertEqual([Path(path).read_bytes() for path in references], [SOURCE, LIGHTING])
            self.assert_lighting_guardrails(prompt)
            self.assertIn("附件 2 是光照参考：中性灰石膏头像与灰球在目标光照下的样子，只用来说明光", prompt)
            self.assertIn("照着附件 2 复现明暗交界线（terminator）的位置、形状与锐利程度，"
                          "并将光影对应到附件 1 的角色形体。", prompt)
            self.assertIn("若参考图与文字描述的光质不同，边缘的软硬以文字光质为准。", prompt)
            self.assertIn("不要照抄参考物的形体，不要把石膏头、灰球或深色背景画进结果。", prompt)
            return self.model_image(directory, prompt, width, height, references, background=background)

        self.model.side_effect = inspect_references
        result = self.assert_png(http_request(request_body()))
        self.assertEqual(pixels(result), bytes((0, 255, 0)) * (100 * 80))
        self.model.assert_called_once()

    def test_text_only_scales_within_two_percent_and_denoises(self):
        def nearby_output(directory, prompt, width, height, references, *, background):
            self.assertEqual(len(references), 1)
            self.assertNotIn("附件 2", prompt)
            self.assert_lighting_guardrails(prompt)
            self.assertTrue(prompt.endswith("\n\n" + SOFT_PROMPT))
            self.assertEqual((width, height, background), (100, 80, "opaque"))
            target = directory / "generated.png"
            target.write_bytes(rgb_png(102, 80, lambda x: (255, 0, 0) if x in (0, 101) else (0, 255, 0)))
            return target

        self.model.side_effect = nearby_output
        job = request_body(prompt=SOFT_PROMPT, processing={"denoise": True})
        del job["lighting"]
        with patch.dict(CONFIG, {"denoise_generated_image": Mock(wraps=CONFIG["denoise_generated_image"])}) as config:
            result = self.assert_png(http_request(job))
            config["denoise_generated_image"].assert_called_once()
            converted, width, height, mime = config["denoise_generated_image"].call_args.args
            self.assertEqual((converted.name, width, height, mime), ("result.png", 100, 80, "image/png"))
        result_pixels = pixels(result)
        self.assertGreater(result_pixels[0], 220)
        self.assertGreater(result_pixels[99 * 3], 220)
        self.model.assert_called_once()

    def test_converts_jpeg_model_output_with_default_processing(self):
        jpeg = subprocess.check_output(
            [CONFIG["find_ffmpeg"](), "-v", "error", "-protocol_whitelist", "pipe", "-f", "png_pipe",
             "-i", "pipe:0", "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1"],
            input=SOURCE, timeout=10,
        )
        long_prompt = "光" * 12000

        def jpeg_output(directory, prompt, *_args, **_kwargs):
            self.assertTrue(prompt.endswith("\n\n" + long_prompt))
            target = directory / "generated.jpg"
            target.write_bytes(jpeg)
            return target

        self.model.side_effect = jpeg_output
        job = request_body(prompt=long_prompt)
        del job["processing"]
        with patch.dict(CONFIG, {"denoise_generated_image": Mock()}) as config:
            self.assert_png(http_request(job))
            config["denoise_generated_image"].assert_not_called()
        self.model.assert_called_once()

    def test_validates_http_and_payload_before_the_model(self):
        cases = [
            (b"{", 400, "请从画布提交有效的重新打光任务。", {}),
            (request_body(version=True), 400, "重新打光任务的版本必须为整数 1。", {}),
            (request_body(version=1.0), 400, "重新打光任务的版本必须为整数 1。", {}),
            (request_body(version=2), 400, "重新打光任务的版本必须为整数 1。", {}),
            (request_body(prompt=" \n"), 400, "请填写有效的光照描述。", {}),
            (request_body(prompt="昏\0暗"), 400, "请填写有效的光照描述。", {}),
            (request_body(prompt="\ud800"), 400, "光照描述包含无效字符。", {}),
            (request_body(prompt="光" * 12001), 413, "光照描述最多支持 12000 个字符。", {}),
            (request_body(processing={"denoise": 1}), 400, "自动降噪设置必须为布尔值。", {}),
            (request_body(source={}), 400, "请提供打光源图。", {}),
            (request_body(lighting=None), 400, "请提供光照参考图。", {}),
            (request_body(source={"dataUrl": "data:image/jpeg;base64,AAAA"}),
             415, "打光源图必须是内嵌 PNG 图片。", {}),
            (request_body(lighting=image(b"JPEG")), 415, "光照参考图的实际内容必须是 PNG。", {}),
            (request_body(source={"dataUrl": "data:image/png;base64,???"}),
             400, "打光源图的 Base64 数据无效。", {}),
            (request_body(lighting=image(LIGHTING[:33])), 400, "光照参考图的 PNG 数据已损坏。", {}),
            (request_body(lighting=image(BAD_CRC_LIGHTING)), 400, "光照参考图的 PNG 数据无法解码。", {}),
            (request_body(source=image(rgb_png(2049, 1, lambda _: (0, 0, 0)))),
             413, "打光源图的长边不能超过 2048 像素。", {}),
            (request_body(lighting=image(rgb_png(1, 1025, lambda _: (0, 0, 0)))),
             413, "光照参考图的长边不能超过 1024 像素。", {}),
            (request_body(source=image(rgb_png(4, 1, lambda _: (0, 0, 0)))),
             400, "打光源图的宽高比必须在 1:3 至 3:1 之间。", {}),
            (request_body(), 415, "上传请求必须使用 application/json。", {"content_type": "text/plain"}),
            (request_body(), 400, "重新打光接口无需查询参数。", {"path": "/relight?unexpected=1"}),
            (request_body(), 413, "请选择不超过 33 MiB 的文件。",
             {"length": CONFIG["RELIGHT_REQUEST_BYTES"] + 1}),
            (request_body(), 403, "此接口仅供当前本机画布使用。", {"host": "other.invalid"}),
            (request_body(), 403, "此接口仅供当前本机画布使用。", {"origin": "http://other.invalid"}),
            (request_body(), 403, "此接口仅供当前本机画布使用。", {"origin": None}),
        ]
        for data, status, message, options in cases:
            with self.subTest(message=message):
                self.assert_error(data, status, message, **options)
        self.model.assert_not_called()

    def test_encoded_and_decoded_upload_limits(self):
        with patch.dict(CONFIG, {"RELIGHT_LIGHTING_BYTES": 3}):
            self.assert_error(request_body(), 413, "光照参考图超过 0 MiB，请缩小后重试。")
        with patch.dict(CONFIG, {"RELIGHT_SOURCE_BYTES": 2}):
            self.assert_error(request_body(source=image(b"123")), 413,
                              "打光源图超过 0 MiB，请缩小后重试。")
        self.model.assert_not_called()

    def test_model_errors_reuse_chinese_messages_and_never_retry(self):
        for text, http_status, route_status in (
            ("content policy", 400, 422), ("", 429, 429), ("unauthorized", 401, 503),
            ("timeout", 504, 504), ("unexpected failure", 500, 503), ("transparency unsupported", 400, 422),
        ):
            with self.subTest(status=route_status, model_message=text):
                self.model.reset_mock()
                failure = CONFIG["model_failure"](text, http_status)
                self.model.side_effect = failure
                self.assertRegex(str(failure), r"[\u4e00-\u9fff]")
                self.assert_error(request_body(), route_status, str(failure))
                self.model.assert_called_once()
        self.model.side_effect = self.model_image
        self.assert_png(http_request(request_body()))

    def test_invalid_model_image(self):
        def invalid_image(directory, *_args, **_kwargs):
            target = directory / "generated.png"
            target.write_bytes(b"not a PNG")
            return target

        self.model.side_effect = invalid_image
        self.assert_error(request_body(), 503, "打光模型未返回有效的图片，请检查 Magpie 后重试。")
        self.model.assert_called_once()

    def test_relight_holds_the_shared_generation_slot(self):
        entered, release = Event(), Event()

        def slow_model(*args, **kwargs):
            entered.set()
            if not release.wait(10):
                raise AssertionError("test did not release the stubbed model")
            return self.model_image(*args, **kwargs)

        self.model.side_effect = slow_model
        with ThreadPoolExecutor() as executor:
            first = executor.submit(http_request, request_body())
            try:
                self.assertTrue(entered.wait(5))
                for path in ("/relight", "/generate", "/repaint"):
                    self.assert_error(request_body(), 429, "已有图片正在生成，请等待当前任务完成后重试。", path=path)
            finally:
                release.set()
            self.assert_png(first.result(timeout=5))
        self.model.assert_called_once()


class RelightMockTests(unittest.TestCase):
    def test_qa_modes_and_request_log(self):
        server = SimpleNamespace(origin=ORIGIN, relight_mode="ok", relight_requests=[],
                                 relight_lock=Lock(), relight_delay=2)

        def qa(body, **options):
            return http_request(body, handler=QA, server=server, **options)

        job = request_body()
        for mode in ("ok", "slow", "fail", "drift"):
            with self.subTest(mode=mode):
                self.assertEqual(qa({"mode": mode}, path="/relight/mock")[0], 200)
                with patch.dict(QA.post_relight.__globals__, {"sleep": Mock()}) as config:
                    status, mime, data = qa(job)
                    if mode == "slow":
                        config["sleep"].assert_called_once_with(2)
                    else:
                        config["sleep"].assert_not_called()
                if mode == "fail":
                    self.assertEqual((status, mime, data), (422, "application/json",
                                                           {"error": "打光模型未接受这次请求（测试）。"}))
                else:
                    self.assertEqual((status, mime), (200, "image/png"))
                    if mode == "drift":
                        self.assertEqual(struct.unpack_from(">II", data, 16), (100, 80))
                        row = pixels(data)[:300]
                        self.assertEqual(row[30:], bytes(channel for x in range(90) for channel in (x, 100, 200)))
                    else:
                        self.assertEqual(data, SOURCE)
        self.assertEqual(qa(b"", method="GET", path="/relight/mock"),
                         (200, "application/json", {"mode": "drift", "count": 4, "requests": [job] * 4}))


if __name__ == "__main__":
    unittest.main()
