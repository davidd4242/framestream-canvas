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

    def describe(self):
        headers = (b"POST /describe-image HTTP/1.1\r\nHost: 127.0.0.1:9\r\n"
                   b"Origin: http://127.0.0.1:9\r\nContent-Type: application/octet-stream\r\n"
                   b"Content-Length: %d\r\n\r\n" % len(PNG))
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
        for sse in (True, False):
            with self.subTest(sse=sse):
                self.model_replies_with("蓝" * 24001, sse=sse)
                status, result = self.describe()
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
        for sse in (True, False):
            for socket_timeout in (False, True):
                with self.subTest(sse=sse, socket_timeout=socket_timeout):
                    self.model_replies_with("光影：侧光。", sse=sse, elapsed=180, socket_timeout=socket_timeout)
                    status, result = self.describe()
                    self.assertEqual(status, 504)
                    self.assertIn("超时", result["error"])


if __name__ == "__main__":
    unittest.main()
