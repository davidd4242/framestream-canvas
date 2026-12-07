"""Offline tests for /describe-image using in-memory HTTP and model responses."""

from base64 import b64decode
from http.client import HTTPResponse
from io import BytesIO
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


PREVIEW = runpy.run_path(str(Path(__file__).resolve().parents[1] / "outputs" / "preview-canvas.py"))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
PNG = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=")


def http_response(raw):
    connection = Mock()
    connection.makefile.return_value = BytesIO(raw)
    response = HTTPResponse(connection)
    response.begin()
    return response


class DescribeImageTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.http = Mock()
        self.timer = Mock()
        self.now = 0
        config = patch.dict(CONFIG, {
            "CACHE": self.directory,
            "HTTPConnection": self.http,
            "Timer": self.timer,
            "compile_text_helper": lambda: self.directory / "mock-text-helper",
            "converter_process": self.convert,
            "monotonic": lambda: self.now,
        })
        config.start()
        self.addCleanup(config.stop)

    def convert(self, command, _timeout, _directory):
        self.assertEqual(command[1], "describe")
        self.assertEqual(Path(command[2]).read_bytes(), PNG)
        Path(command[3]).write_bytes(PNG)
        return SimpleNamespace(returncode=0)

    def model_replies_with(self, text, *, sse=True, elapsed=0, handshake_elapsed=0, socket_timeout=False):
        initialize = json.dumps({"id": 1, "result": {"protocolVersion": CONFIG["MAGPIE_MCP_VERSION"]}}).encode()
        result = json.dumps({"id": 2, "result": {"structuredContent": {"text": text}}}, ensure_ascii=not sse).encode()
        response_body = (b"Content-Type: text/event-stream\r\n\r\ndata: " + result + b"\n\n" if sse
                         else b"Content-Type: application/json\r\n\r\n" + result)
        replies = iter(enumerate((
            b"HTTP/1.0 200 OK\r\nContent-Type: application/json\r\n\r\n" + initialize,
            b"HTTP/1.0 202 Accepted\r\nContent-Length: 0\r\n\r\n",
            b"HTTP/1.0 200 OK\r\n" + response_body,
        )))

        def getresponse():
            index, reply = next(replies)
            if index == 0:
                self.now += handshake_elapsed
            if index == 2 and socket_timeout:
                raise TimeoutError
            response = http_response(reply)
            if index == 2 and elapsed:
                method = "readline" if sse else "read"
                read = getattr(response, method)

                def delayed_read(size):
                    self.now += elapsed
                    setattr(response, method, read)
                    return read(size)

                setattr(response, method, delayed_read)
            return response

        self.http.return_value.getresponse.side_effect = getresponse

    def describe(self, query="", *, host="127.0.0.1:9", origin="http://127.0.0.1:9"):
        headers = (f"POST /describe-image{query} HTTP/1.1\r\nHost: {host}\r\n"
                   f"Origin: {origin}\r\nContent-Type: application/octet-stream\r\n"
                   f"Content-Length: {len(PNG)}\r\n\r\n").encode("ascii")
        connection = Mock()
        connection.makefile.return_value = BytesIO(headers + PNG)
        received = bytearray()
        connection.sendall.side_effect = received.extend
        PREVIEW(connection, ("127.0.0.1", 12345), SimpleNamespace(server_port=9))
        with http_response(received) as response:
            return response.status, json.load(response)

    def test_sends_detailed_prompt_to_vision_model(self):
        self.model_replies_with("整体：暖色插画。")
        self.assertEqual(self.describe(), (200, {"text": "整体：暖色插画。"}))
        method, path, body, _headers = self.http.return_value.request.call_args.args
        self.assertEqual((method, path), ("POST", CONFIG["MAGPIE_VISION_PATH"]))
        params = json.loads(body)["params"]
        self.assertEqual(params["name"], "analyze_image")
        prompt = params["arguments"]["prompt"]
        self.assertEqual(prompt, CONFIG["DESCRIBE_IMAGE_PROMPT"])
        for keyword in ("五官", "瞳孔", "嘴巴", "刘海", "后发", "侧发", "服装", "装饰物",
                        "身体比例", "上色风格", "光影", "高光", "色彩", "位置与对应关系", "不少于 3000 字"):
            with self.subTest(keyword=keyword):
                self.assertIn(keyword, prompt)
        parameter_start = prompt.index("参数化要求")
        length_requirement = prompt.index("总字数不少于 3000 字")
        self.assertLess(prompt.index("十、位置与对应关系"), parameter_start)
        self.assertLess(parameter_start, length_requirement)
        parameter_requirements = prompt[parameter_start:length_requirement]
        for keyword in ("十六进制", "参数：", "头身比", "百分比", "角度", "名称=数值", "；"):
            with self.subTest(parameter_keyword=keyword):
                self.assertIn(keyword, parameter_requirements)

    def test_empty_query_still_uses_the_detailed_prompt(self):
        self.model_replies_with("整体：暖色插画。")
        self.assertEqual(self.describe("?"), (200, {"text": "整体：暖色插画。"}))
        body = self.http.return_value.request.call_args.args[2]
        self.assertEqual(json.loads(body)["params"]["arguments"]["prompt"], CONFIG["DESCRIBE_IMAGE_PROMPT"])

    def test_style_mode_sends_a_technique_only_prompt(self):
        text = "线稿：用细的同色系深色线。线宽 2/5，线色深度 2/5\n本图没有：纯黑粗描边。"
        self.model_replies_with(text)
        self.assertEqual(self.describe("?mode=style"), (200, {"text": text}))
        body = self.http.return_value.request.call_args.args[2]
        params = json.loads(body)["params"]
        self.assertEqual(params["name"], "analyze_image")
        prompt = params["arguments"]["prompt"]
        self.assertEqual(prompt, CONFIG["DESCRIBE_STYLE_PROMPT"])
        self.assertNotEqual(prompt, CONFIG["DESCRIBE_IMAGE_PROMPT"])
        forbidden_content = prompt.split("禁止描述任何画面内容", 1)[1].split("。", 1)[0]
        for keyword in ("人物身份", "发型款式", "服装", "动物耳", "尾巴", "光环", "姿势", "道具", "背景物", "文字", "水印"):
            with self.subTest(forbidden=keyword):
                self.assertIn(keyword, forbidden_content)
        self.assertEqual([line.split("：")[0] for line in prompt.splitlines() if "：<" in line],
                         ["线稿", "阴影", "高光", "配色", "皮肤", "眼睛", "头发", "质感", "本图没有"])
        for keyword in ("线宽 N/5", "线色深度 N/5", "反差 N/5", "边缘硬度 N/5", "层数 N", "强度 N/5",
                        "饱和度 N/5", "对比 N/5", "3/5", "白底常见商业二次元立绘", "忽略背景色",
                        "纯黑、深灰、深棕、同色系深色、彩色线", "本图没有", "无法判断", "纯文本", "不超过 1200 字"):
            with self.subTest(required=keyword):
                self.assertIn(keyword, prompt)

    def describe_points(self, text):
        with patch.dict(CONFIG, {"MagpieVisionClient": Mock()}) as config:
            factory = config["MagpieVisionClient"]
            client = factory.return_value
            client.call.return_value = ({"text": text}, "")
            response = self.describe("?mode=points")
            factory.assert_called_once()
            client.connect.assert_called_once_with()
            client.call.assert_called_once_with("analyze_image", {
                "image": str(factory.call_args.args[0] / "model-input.png"),
                "prompt": CONFIG["DESCRIBE_POINTS_PROMPT"],
            })
        self.http.assert_not_called()
        return response

    def test_points_mode_returns_normalized_points_without_text(self):
        names = (
            "headTop", "chin", "faceL", "faceR", "eyeLOut", "eyeLIn", "eyeLTop", "eyeLBottom",
            "eyeROut", "eyeRIn", "eyeRTop", "eyeRBottom", "mouth", "neck", "shoulderL", "shoulderR",
            "hipL", "hipR", "kneeL", "kneeR", "footL", "footR",
        )
        for name in names:
            with self.subTest(name=name):
                self.assertIn(name, CONFIG["DESCRIBE_POINTS_PROMPT"])
        payload = {"points": {"headTop": [0.4, 0.1], "footR": [1.2, -0.1], "chin": None},
                   "pose": "standing", "turned": True, "bodyVisible": True}
        expected = payload | {"points": dict.fromkeys(names) | payload["points"] | {"footR": [1, 0]}}
        for text in (json.dumps(payload), f" \n```json\n{json.dumps(payload)}\n``` \n"):
            with self.subTest(text=text):
                self.assertEqual(self.describe_points(text), (200, expected))

    def test_points_mode_discards_invalid_points_and_flags(self):
        text = json.dumps({
            "points": {"headTop": ["0.4", 0.1], "chin": [float("nan"), 0.2], "faceL": [0.1, 0.2, 0.3],
                       "faceR": [True, 0.2], "mouth": [0.3, float("inf")], "unknown": [0.4, 0.5]},
            "pose": "sitting", "turned": "true", "bodyVisible": 1,
        })
        status, result = self.describe_points(text)
        self.assertEqual(status, 200)
        self.assertEqual(result, {"points": dict.fromkeys(CONFIG["DESCRIBE_POINT_NAMES"]),
                                  "pose": "other", "turned": False, "bodyVisible": False})

    def test_points_mode_rejects_invalid_model_json(self):
        for text in ("我无法识别关键点。", "[]", '{"points": []}', '{"points":'):
            with self.subTest(text=text):
                status, result = self.describe_points(text)
                self.assertEqual(status, 502)
                self.assertIn("未返回有效的关键点", result["error"])

    def test_rejects_invalid_or_repeated_modes_before_calling_the_model(self):
        for query in ("?mode=landmarks", "?mode=STYLE", "?mode=", "?mode", "?mode=style&mode=style",
                      "?mode=style&mode=", "?mode=&mode=style", "?mode=style&%6Dode=style", "?mode=style&other=1",
                      "?mode=points&mode=style", "?mode=points&mode=points", "?mode=points&", "?other=1"):
            with self.subTest(query=query):
                self.assertEqual(self.describe(query),
                                 (400, {"error": "图片识别仅支持单个 mode=style 或 mode=points 查询参数。"}))
        self.http.assert_not_called()

    def test_style_mode_reuses_host_origin_validation_and_the_description_slot(self):
        for headers in ({"host": "localhost:9"}, {"origin": "http://localhost:9"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.describe("?mode=style", **headers),
                                 (403, {"error": "此接口仅供当前本机画布使用。"}))
        with CONFIG["DESCRIBE_IMAGE_SLOT"]:
            self.assertEqual(self.describe("?mode=style"),
                             (429, {"error": "已有图片正在识别，请等待当前识别完成后重试。"}))
        self.http.assert_not_called()

    def test_accepts_long_descriptions_through_the_limit(self):
        self.assertEqual(CONFIG["DESCRIBE_IMAGE_TEXT_LIMIT"], 24000)
        for sse in (True, False):
            for length in (4001, 15000, 24000):
                with self.subTest(sse=sse, length=length):
                    text = " \n" + "蓝" * (length - 5) + "🌙\n "
                    self.assertEqual(len(text), length)
                    self.model_replies_with(text, sse=sse)
                    self.assertEqual(self.describe(), (200, {"text": text}))

    def test_returns_502_above_the_limit(self):
        for query in ("", "?mode=style"):
            for sse in (True, False):
                with self.subTest(query=query, sse=sse):
                    self.model_replies_with("蓝" * 24001, sse=sse)
                    status, result = self.describe(query)
                    self.assertEqual(status, 502)
                    self.assertIn("未返回有效描述", result["error"])

    def test_uses_180_second_socket_timeout_and_accepts_sse_after_120_seconds(self):
        self.assertEqual(CONFIG["DESCRIBE_IMAGE_TIMEOUT"], 180)
        self.model_replies_with("光影：侧光。", elapsed=179)
        self.assertEqual(self.describe(), (200, {"text": "光影：侧光。"}))
        self.assertEqual([call.kwargs["timeout"] for call in self.http.call_args_list], [180] * 3)
        self.assertEqual([call.args[0] for call in self.timer.call_args_list], [180] * 3)
        self.assertEqual(self.timer.return_value.start.call_count, 3)
        self.assertEqual(self.timer.return_value.cancel.call_count, 3)

    def test_handshake_uses_the_same_deadline_as_the_model_response(self):
        self.model_replies_with("光影：侧光。", elapsed=175, handshake_elapsed=5)
        status, result = self.describe()
        self.assertEqual(status, 504)
        self.assertIn("超时", result["error"])
        self.assertEqual([call.kwargs["timeout"] for call in self.http.call_args_list], [180, 175, 175])
        self.assertEqual([call.args[0] for call in self.timer.call_args_list], [180, 175, 175])

    def test_returns_504_at_the_deadline_or_on_socket_timeout(self):
        for query in ("", "?mode=style"):
            for sse in (True, False):
                for socket_timeout in (False, True):
                    with self.subTest(query=query, sse=sse, socket_timeout=socket_timeout):
                        self.model_replies_with("光影：侧光。", sse=sse, elapsed=180, socket_timeout=socket_timeout)
                        status, result = self.describe(query)
                        self.assertEqual(status, 504)
                        self.assertIn("超时", result["error"])


if __name__ == "__main__":
    unittest.main()
