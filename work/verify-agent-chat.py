"""Offline unit tests for the Canvas Agent chat route. All Codex processes are mocked."""

import base64
from contextlib import ExitStack
from email.message import Message
import json
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch


PREVIEW = runpy.run_path(str(Path(__file__).resolve().parents[1] / "outputs" / "preview-canvas.py"))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=")
IMAGE = {"name": "参考图", "dataUrl": "data:image/png;base64," + base64.b64encode(PNG).decode()}
CATALOG = {"defaultModel": "mock-model", "models": [
    {"id": "mock-model", "defaultEffort": "medium", "efforts": ["medium", "high"]},
]}


def chat_request(**changes):
    return {
        "messages": [{"role": "assistant", "text": "可以试试夜景"}, {"role": "user", "text": "创建镜头"}],
        "canvas": {
            "selected": ["gen"],
            "nodes": [
                {"id": "gen", "type": "generate", "name": "镜头", "prompt": "   "},
                {"id": "ref", "type": "reference", "name": "站台"},
            ],
        },
        "references": [],
        **changes,
    }


class AgentChatTests(unittest.TestCase):
    def setUp(self):
        contexts = ExitStack()
        self.addCleanup(contexts.close)
        directory = contexts.enter_context(TemporaryDirectory())
        self.directory = Path(directory)
        self.catalog = Mock(return_value=CATALOG)
        contexts.enter_context(patch.dict(CONFIG, {
            "CACHE": self.directory,
            "agent_model_catalog": self.catalog,
            "agent_codex_command": lambda: ("/mock/codex-never-executed", {}, [
                "--disable", "shell_tool", "--disable", "image_generation",
            ]),
        }))
        self.popen = contexts.enter_context(patch.object(subprocess, "Popen", side_effect=AssertionError("必须先设定 Codex 模拟响应")))

    def request(self, data, *, path="/agent-chat", origin="http://127.0.0.1:9"):
        raw = json.dumps(data).encode() if not isinstance(data, bytes) else data
        handler = Mock()
        handler.local_host.return_value = "127.0.0.1:9"
        handler.path = path
        handler.headers = Message()
        handler.headers["Host"] = "127.0.0.1:9"
        handler.headers["Origin"] = origin
        handler.read_media_length.return_value = len(raw)
        handler.read_media_file.side_effect = lambda destination, _length: destination.write_bytes(raw)
        PREVIEW.do_POST(handler)
        return handler

    def assert_input_error(self, data, status, pattern):
        with self.assertRaises(CONFIG["MediaError"]) as failure:
            CONFIG["agent_chat_input"](data, self.directory)
        self.assertEqual(failure.exception.status, status)
        self.assertRegex(str(failure.exception), pattern)

    def respond_as_codex(self, response, inspect=None):
        def launch(command, **options):
            self.assertEqual(command[0], "/mock/codex-never-executed")
            self.assertEqual(command[command.index("--sandbox") + 1], "read-only")
            self.assertIn('web_search="disabled"', command)
            process = Mock(returncode=0)
            manager = Mock()
            manager.__enter__ = Mock(return_value=process)
            manager.__exit__ = Mock(return_value=False)

            def communicate(*, input, timeout):
                self.assertEqual(timeout, CONFIG["GENERATION_TIMEOUT"])
                schema = Path(command[command.index("--output-schema") + 1])
                if inspect:
                    inspect(command, json.loads(schema.read_text()), input.decode(), options)
                output = Path(command[command.index("--output-last-message") + 1])
                output.write_text(json.dumps(response))
            process.communicate.side_effect = communicate
            return manager

        self.popen.side_effect = launch

    def test_input_rejects_invalid_messages_canvas_and_references_before_codex(self):
        for value in ([], {"role": "user"}, [{"role": "system", "text": "指令"}],
                      [{"role": "user", "text": "\0"}], [{"role": "user", "text": " "}],
                      [{"role": "user", "text": "\ud800"}]):
            with self.subTest(value=value):
                self.assert_input_error(chat_request(messages=value), 400, "消息")
        self.assert_input_error(chat_request(canvas={"selected": ["gen"], "nodes": [{"id": "gen"}]}), 400, "节点")
        self.assert_input_error(chat_request(canvas={"selected": [123], "nodes": []}), 400, "节点编号")
        self.assert_input_error(chat_request(references=[{"name": "参考", "dataUrl": "https://invalid.invalid"}]), 415, "位图")
        self.catalog.assert_not_called()
        self.popen.assert_not_called()

    def test_input_enforces_count_and_combined_context_limits(self):
        message = {"role": "user", "text": "镜头"}
        self.assert_input_error(chat_request(messages=[message] * 41), 413, "40 条")
        self.assert_input_error(chat_request(references=[IMAGE] * 17), 413, "16 张")
        limit = CONFIG["GENERATION_PROMPT_LIMIT"]
        self.assert_input_error(chat_request(messages=[{"role": "user", "text": "夜" * limit}]), 413, "上下文过长")
        with patch.dict(CONFIG, {"generation_bitmap": Mock(return_value=("png", 1, 1, None))}):
            context, model, effort, paths = CONFIG["agent_chat_input"](
                chat_request(messages=[message] * 40, references=[IMAGE] * 16, model="mock-model", effort="high"),
                self.directory,
            )
        self.assertEqual((len(context["messages"]), len(context["images"]), len(paths)), (40, 16, 16))
        self.assertEqual((model, effort), ("mock-model", "high"))
        self.assertEqual(paths[-1].read_bytes(), PNG)
        self.assert_input_error(chat_request(effort="max"), 400, "推理强度")
        self.popen.assert_not_called()

    def test_route_uses_output_schema_and_filters_actions(self):
        allowed = [
            {"type": "create-text", "name": "说明", "text": "外景"},
            {"type": "create-generate", "name": "镜头", "prompt": "雨天", "resolution": "2K", "referenceIds": ["ref"]},
            {"type": "set-prompt", "nodeId": "gen", "prompt": ""},
        ]
        actions = [allowed[0], {**allowed[1], "ratio": None}, allowed[2],
                   {"type": "generate", "prompt": "禁止"},
                   {"type": "create-text", "name": "", "text": "无名称"},
                   {"type": "create-text", "name": "无效", "text": "\ud800"},
                   {"type": "create-generate", "name": "坏编号", "prompt": "坏", "referenceIds": [3]},
                   {"type": "create-generate", "name": "坏比例", "prompt": "坏", "ratio": "0:0"},
                   {"type": "set-prompt", "nodeId": "gen", "prompt": "坏", "execute": True}]

        def inspect(command, schema, instructions, options):
            self.assertIn("image_generation", command)
            self.assertIn("shell_tool", command)
            self.assertIn("--image", command)
            image_path = Path(command[command.index("--image") + 1])
            self.assertEqual(image_path.read_bytes(), PNG)
            self.assertEqual(image_path.parent, options["cwd"])
            self.assertTrue(options["start_new_session"])
            self.assertEqual(schema["required"], ["text", "actions"])
            variants = schema["properties"]["actions"]["items"]["anyOf"]
            self.assertEqual([row["properties"]["type"]["enum"][0] for row in variants],
                             ["create-text", "create-generate", "set-prompt"])
            self.assertTrue(all(not row["additionalProperties"] for row in variants))
            self.assertIn("Do not run commands", instructions)
            context = json.loads(instructions.split("\n\n", 1)[1])
            self.assertEqual(context["canvas"]["selected"], ["gen"])
            self.assertEqual(context["messages"][-1]["text"], "创建镜头")
            self.assertEqual(context["images"], [{"number": 1, "name": "参考图"}])

        self.respond_as_codex({"text": "建议", "actions": actions}, inspect)
        with patch.dict(CONFIG, {"generation_bitmap": Mock(return_value=("png", 1, 1, None))}):
            handler = self.request(chat_request(references=[IMAGE]))
        handler.read_media_length.assert_called_once_with(CONFIG["GENERATION_REQUEST_BYTES"], "application/json")
        handler.send_json.assert_called_once_with({"text": "建议", "actions": allowed})
        self.popen.assert_called_once()

    def test_route_rejects_malformed_input_wrong_origin_and_query(self):
        for path, origin, data, expected in [
            ("/agent-chat", "https://invalid.invalid", chat_request(), 403),
            ("/agent-chat?unknown=1", "http://127.0.0.1:9", chat_request(), 400),
            ("/agent-chat", "http://127.0.0.1:9", b"{", 400),
        ]:
            with self.subTest(status=expected):
                args = self.request(data, path=path, origin=origin).send_json.call_args.args
                self.assertEqual(args[1], expected)
                self.assertRegex(args[0]["error"], "[一-龥]")
        self.popen.assert_not_called()

    def test_malformed_codex_envelope_returns_chinese_502(self):
        for response in ({"text": "缺少动作"}, {"text": " ", "actions": []},
                         {"text": "建议", "actions": {}}):
            with self.subTest(response=response):
                self.respond_as_codex(response)
                self.request(chat_request()).send_json.assert_called_once_with(
                    {"error": "Codex 未返回有效的 Agent 对话结果，请重试。"}, 502,
                )

    def test_timeout_terminates_mock_process_group_and_releases_agent_slot(self):
        manager = self.popen.return_value
        self.popen.side_effect = None
        process = Mock(pid=123)
        manager.__enter__ = Mock(return_value=process)
        manager.__exit__ = Mock(return_value=False)
        process.communicate.side_effect = [subprocess.TimeoutExpired("假 Codex", 300), (None, None)]
        with patch.object(CONFIG["os"], "killpg") as kill:
            self.request(chat_request()).send_json.assert_called_once_with(
                {"error": "Codex Agent 运行超时，请重试。"}, 504,
            )
            kill.assert_called_once_with(123, CONFIG["signal"].SIGKILL)
        self.assertEqual(process.communicate.call_count, 2)
        self.respond_as_codex({"text": "建议", "actions": []})
        self.request(chat_request()).send_json.assert_called_once_with({"text": "建议", "actions": []})

    def test_legacy_agent_route_still_returns_text_only(self):
        def inspect(_command, schema, instructions, _options):
            self.assertEqual(schema["required"], ["text"])
            self.assertEqual(json.loads(instructions.split("\n\n", 1)[1])["instruction"], "写标题")

        self.respond_as_codex({"text": " 雨夜 "}, inspect)
        self.request({"instruction": "写标题"}, path="/run-agent").send_json.assert_called_once_with({"text": " 雨夜 "})


if __name__ == "__main__":
    unittest.main()
