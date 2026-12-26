"""Offline unit tests for the Canvas Agent routes. All Codex and Claude processes are mocked."""

import base64
from contextlib import ExitStack
from email.message import Message
from io import BytesIO
import json
import os
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from unittest.mock import Mock, patch


PREVIEW = runpy.run_path(str(Path(__file__).resolve().parents[1] / "outputs" / "preview-canvas.py"))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
REAL_AGENT_MODEL_CATALOG = CONFIG["agent_model_catalog"]
REAL_AGENT_CLAUDE_COMMAND = CONFIG["agent_claude_command"]
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2IoAAAAASUVORK5CYII=")
IMAGE = {"name": "参考图", "dataUrl": "data:image/png;base64," + base64.b64encode(PNG).decode()}
CATALOG = {"defaultModel": "mock-model", "models": [
    {"id": "mock-model", "defaultEffort": "medium", "efforts": ["medium", "high"]},
]}
ACTION_FIELDS = {
    "create-text": "ref name text x y",
    "create-generate": "ref name prompt ratio resolution referenceIds x y",
    "create-agent": "ref name instruction x y",
    "create-restyle": "ref name x y",
    "connect": "sourceId targetId role",
    "disconnect": "sourceId targetId",
    "set-prompt": "nodeId prompt",
    "set-params": "nodeId ratio resolution count",
    "set-text": "nodeId text",
    "move": "nodeId x y",
    "arrange": "nodeIds mode",
    "focus": "nodeId",
    "delete": "nodeId",
    "run-generate": "nodeId",
    "run-vision": "nodeId",
    "run-agent": "nodeId",
}
NULLABLE_FIELDS = {"ref", "x", "y", "ratio", "resolution", "referenceIds", "role", "count"}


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

    def test_chat_route_accepts_all_canvas_types_geometry_and_edges(self):
        kinds = ("reference", "generate", "result", "text", "vision", "agent", "layers", "relight", "restyle")
        nodes = [{"id": kind, "type": kind, "name": kind} for kind in kinds]
        nodes[1].update(x=-20.5, y=0, w=320, h=220, ratio="16:9", resolution="2K", count=4, status="idle")
        nodes[7]["lighting"] = "左上方暖光"
        canvas = {"selected": ["relight"], "nodes": nodes,
                  "edges": [{"source": "reference", "target": "relight", "role": "打光输入"}]}

        def inspect(_command, _schema, instructions, _options):
            self.assertEqual(json.loads(instructions.split("\n\n", 1)[1])["canvas"], canvas)

        self.respond_as_codex({"text": "聚焦打光", "actions": [{"type": "focus", "nodeId": "relight"}]}, inspect)
        self.request(chat_request(canvas=canvas)).send_json.assert_called_once_with(
            {"text": "聚焦打光", "actions": [{"type": "focus", "nodeId": "relight"}]},
        )

    def test_chat_input_rejects_invalid_canvas_fields_and_counts_edge_text(self):
        request = chat_request()
        canvas = request["canvas"]
        node, *rest = canvas["nodes"]
        for field, value in [("x", True), ("y", float("inf")), ("w", "10"), ("h", float("nan")),
                             ("ratio", 1), ("resolution", None), ("status", []), ("count", 1.5),
                             ("count", False)]:
            with self.subTest(field=field, value=value):
                self.assert_input_error({**request, "canvas": {**canvas, "nodes": [{**node, field: value}, *rest]}},
                                        400, "节点")
        for edges in (None, {}, [{"source": "ref", "target": "gen"}],
                      [{"source": "ref", "target": 2, "role": "参考"}]):
            with self.subTest(edges=edges):
                self.assert_input_error({**request, "canvas": {**canvas, "edges": edges}}, 400, "连线")
        huge_edge = {"source": "ref", "target": "gen", "role": "图" * CONFIG["GENERATION_PROMPT_LIMIT"]}
        self.assert_input_error({**request, "canvas": {**canvas, "edges": [huge_edge]}}, 413, "上下文过长")
        self.catalog.assert_not_called()

    def test_route_uses_output_schema_and_filters_actions(self):
        allowed = [
            {"type": "create-text", "name": "说明", "text": "外景"},
            {"type": "create-generate", "name": "镜头", "prompt": "雨天", "resolution": "2K", "referenceIds": ["ref"]},
            {"type": "set-prompt", "nodeId": "gen", "prompt": ""},
        ]
        actions = [{**allowed[0], "ref": None, "x": None, "y": None},
                   {**allowed[1], "ref": None, "x": None, "y": None, "ratio": None}, allowed[2],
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
            self.assertFalse(schema["additionalProperties"])
            self.assertEqual(set(schema["properties"]), set(schema["required"]))
            variants = schema["properties"]["actions"]["items"]["anyOf"]
            self.assertEqual(len(variants), len(ACTION_FIELDS))
            self.assertEqual({row["properties"]["type"]["enum"][0] for row in variants}, set(ACTION_FIELDS))
            for row in variants:
                properties = row["properties"]
                kind, = properties["type"]["enum"]
                with self.subTest(schema_branch=kind):
                    self.assertEqual(row["type"], "object")
                    self.assertFalse(row["additionalProperties"])
                    expected = {"type", *ACTION_FIELDS[kind].split()}
                    self.assertEqual(set(properties), expected)
                    self.assertCountEqual(row["required"], expected)
                    self.assertEqual({field for field, spec in properties.items() if "null" in spec["type"]},
                                     expected & NULLABLE_FIELDS)
            self.assertIn("commands or use tools", instructions)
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

    def test_all_action_types_accept_valid_fields_and_discard_invalid_fields(self):
        cases = [
            ({"type": "create-text", "name": "文案", "text": "", "ref": "$1", "x": 0, "y": 0}, {"text": False}),
            ({"type": "create-generate", "name": "图", "prompt": "雨天", "ref": "$2", "ratio": "1:1",
              "resolution": "4K", "referenceIds": ["ref"], "x": -1_000_000, "y": 1_000_000}, {"ratio": "坏比例"}),
            ({"type": "create-agent", "name": "助手", "instruction": "写标题", "ref": "$3", "x": 0, "y": 0},
             {"instruction": None}),
            ({"type": "create-restyle", "name": "换风格", "ref": "$4", "x": 0, "y": 0}, {"x": 1_000_001}),
            ({"type": "connect", "sourceId": "ref", "targetId": "gen", "role": "风格参考"}, {"role": 0}),
            ({"type": "disconnect", "sourceId": "ref", "targetId": "gen"}, {"sourceId": "missing"}),
            ({"type": "set-prompt", "nodeId": "gen", "prompt": ""}, {"nodeId": None}),
            ({"type": "set-params", "nodeId": "gen", "ratio": "9:16", "resolution": "2K", "count": 8}, {"count": 9}),
            ({"type": "set-text", "nodeId": "text", "text": "新文案"}, {"text": "\0"}),
            ({"type": "move", "nodeId": "ref", "x": 0, "y": -2.5}, {"y": float("inf")}),
            ({"type": "arrange", "nodeIds": ["ref", "gen"], "mode": "row"}, {"mode": "diagonal"}),
            ({"type": "focus", "nodeId": "ref"}, {"nodeId": []}),
            ({"type": "delete", "nodeId": "ref"}, {"nodeId": "missing"}),
            ({"type": "run-generate", "nodeId": "gen"}, {"nodeId": "missing"}),
            ({"type": "run-vision", "nodeId": "vision"}, {"nodeId": "missing"}),
            ({"type": "run-agent", "nodeId": "agent"}, {"nodeId": "$99"}),
        ]
        actions = CONFIG["agent_chat_actions"]
        existing = {"ref", "gen", "text", "vision", "agent"}
        self.assertEqual({action["type"] for action, _ in cases}, set(ACTION_FIELDS))
        for action, bad in cases:
            with self.subTest(kind=action["type"]):
                self.assertEqual(actions([action], existing), [action])
                self.assertEqual(actions([{**action, **bad}], existing), [])

    def test_action_ids_must_already_exist_or_come_from_an_accepted_earlier_action(self):
        create = {"type": "create-text", "name": "文案", "text": "夜景"}
        first = {**create, "ref": "$1"}
        second = {"type": "create-generate", "name": "新镜头", "prompt": "夜景", "ref": "$2",
                  "referenceIds": ["ref", "$1"]}
        connect = {"type": "connect", "sourceId": "$1", "targetId": "$2"}
        move = {"type": "move", "nodeId": "$1", "x": 2}
        arrange = {"type": "arrange", "nodeIds": ["gen", "$2"], "mode": "column"}
        candidates = [connect, move, arrange, second, {**first, "ref": "$3", "name": ""},
                      {**move, "nodeId": "$3"}, first, {**first, "name": "重复"},
                      {**first, "ref": "$９"}, {**first, "ref": "3"}, {**first, "ref": "$"},
                      {**first, "ref": "$0"}, {**second, "referenceIds": ["missing"]},
                      {**second, "referenceIds": ["$2"]}, second, {**connect, "role": None}, move, arrange]
        self.assertEqual(CONFIG["agent_chat_actions"](candidates, {"ref", "gen", "$0"}),
                         [first, second, connect, move, arrange])

    def test_action_boundaries_nullable_fields_and_truncation(self):
        filter_actions = CONFIG["agent_chat_actions"]
        existing = {"gen", "ref"}
        params = {"type": "set-params", "nodeId": "gen", "ratio": None, "resolution": None}
        move = {"type": "move", "nodeId": "gen", "x": None, "y": None}
        arrange = {"type": "arrange", "nodeIds": ["gen", "ref"], "mode": "left"}
        for count in (0, -1, 9, 1.0, True, "1"):
            with self.subTest(count=count):
                self.assertEqual(filter_actions([{**params, "count": count}], existing), [])
        for coordinate in (-1_000_001, 10 ** 400, float("nan"), float("-inf"), True, "0"):
            with self.subTest(coordinate=coordinate):
                self.assertEqual(filter_actions([{**move, "x": coordinate}], existing), [])
        for node_ids in (["gen"], [], ["gen", "missing"], ["gen", 5], "gen"):
            with self.subTest(node_ids=node_ids):
                self.assertEqual(filter_actions([{**arrange, "nodeIds": node_ids}], existing), [])
        self.assertEqual(filter_actions([{**params, "count": None}, {**params, "count": 1}, move], existing), [
            {"type": "set-params", "nodeId": "gen"}, {"type": "set-params", "nodeId": "gen", "count": 1},
            {"type": "move", "nodeId": "gen"},
        ])
        valid = [{"type": "move", "nodeId": "gen", "x": index} for index in range(45)]
        self.assertEqual(filter_actions([{**move, "nodeId": "missing"}, *valid], existing), valid[:40])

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
            self.assertEqual(json.loads(instructions.split("\n\n", 1)[1]),
                             {"instruction": "写标题", "texts": [], "images": []})

        self.respond_as_codex({"text": " 雨夜 "}, inspect)
        self.request({"instruction": "写标题"}, path="/run-agent").send_json.assert_called_once_with({"text": " 雨夜 "})

    def test_run_agent_route_forwards_canvas_and_numbered_images(self):
        canvas = {"self": "agent", "nodes": [
            {"id": "agent", "type": "agent", "name": "助手"},
            {"id": "ref", "type": "reference", "name": "参考图", "linked": True, "text": "相连"},
            {"id": "restyle", "type": "restyle", "name": "换造型", "linked": False, "prompt": "概览"},
        ], "edges": [{"source": "ref", "target": "agent", "role": "Agent 参考图"}]}
        images = [{**IMAGE, "role": "Agent 参考图"}, {**IMAGE, "name": "画布：换造型", "role": "Agent 参考图"}]
        texts = [{"name": "标题", "text": "夜景"}]

        def inspect(command, _schema, instructions, _options):
            self.assertIn("linked=true", instructions)
            self.assertIn("画布：", instructions)
            paths = command[command.index("--image") + 1:command.index("--")]
            self.assertEqual([Path(path).read_bytes() for path in paths], [PNG, PNG])
            self.assertEqual(json.loads(instructions.split("\n\n", 1)[1]), {
                "instruction": "介绍画布", "texts": texts, "canvas": canvas,
                "images": [{"number": 1, "name": "参考图"}, {"number": 2, "name": "画布：换造型"}],
            })

        self.respond_as_codex({"text": "已读画布"}, inspect)
        with patch.dict(CONFIG, {"generation_bitmap": Mock(return_value=("png", 1, 1, None))}):
            response = self.request({"instruction": "介绍画布", "canvas": canvas, "texts": texts,
                                     "references": images}, path="/run-agent")
        response.send_json.assert_called_once_with({"text": "已读画布"})

    def test_run_agent_canvas_limits_and_malformed_input(self):
        node = {"id": "ref", "type": "reference", "name": "图"}
        edge = {"source": "ref", "target": "agent", "role": "输入"}
        canvas = {"self": "agent", "nodes": [node], "edges": [edge]}
        limit = CONFIG["GENERATION_PROMPT_LIMIT"]
        cases = [
            ({"canvas": {**canvas, "nodes": [node] * 121}}, 413, "120 个节点"),
            ({"canvas": {**canvas, "edges": [edge] * 401}}, 413, "400 条连线"),
            ({"canvas": {**canvas, "edges": [{**edge, "role": "图" * limit}]}}, 413, "上下文过长"),
            ({"canvas": {**canvas, "nodes": [{**node, "prompt": "图" * 500}]},
              "texts": [{"name": "文", "text": "图" * (limit - 250)}]}, 413, "上下文过长"),
            ({"canvas": None}, 400, "画布"),
            ({"canvas": {"self": "agent", "nodes": []}}, 400, "画布"),
            ({"canvas": {**canvas, "self": 1}}, 400, "节点编号"),
            ({"canvas": {**canvas, "nodes": [{**node, "linked": 1}]}}, 400, "布尔值"),
            ({"canvas": {**canvas, "nodes": [{**node, "type": "unknown"}]}}, 400, "节点"),
            ({"canvas": {**canvas, "edges": [{**edge, "role": []}]}}, 400, "连线用途"),
            ({"references": [IMAGE] * 17}, 413, "16 张"),
        ]
        for changes, status, pattern in cases:
            with self.subTest(status=status, pattern=pattern):
                sent = self.request({"instruction": "描述画布", "canvas": canvas, **changes}, path="/run-agent")
                payload, actual = sent.send_json.call_args.args
                self.assertEqual(actual, status)
                self.assertRegex(payload["error"], pattern)
        self.catalog.assert_not_called()
        self.popen.assert_not_called()
        full = {**canvas, "nodes": [{**node, "id": f"ref-{index}"} for index in range(120)], "edges": [edge] * 400}
        context, *_ = CONFIG["agent_input"]({"instruction": "描述画布", "canvas": full}, self.directory)
        self.assertEqual(context["canvas"], full)


JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
JPEG_IMAGE = {"name": "照片参考", "dataUrl": "data:image/jpeg;base64," + base64.b64encode(JPEG).decode()}
BOTH_CATALOG = {
    "defaultModel": "claude-opus-5-5",
    "models": [
        {"id": "mock-codex", "label": "Mock Codex", "efforts": ["low", "medium", "high"],
         "defaultEffort": "medium", "provider": "codex"},
        {"id": "claude-opus-5-5", "label": "Claude Opus 5.5",
         "efforts": ["low", "medium", "high", "xhigh", "max"], "defaultEffort": "high", "provider": "claude"},
        {"id": "claude-sonnet-5-6", "label": "Claude Sonnet 5.6",
         "efforts": ["low", "medium", "high", "xhigh", "max"], "defaultEffort": "high", "provider": "claude"},
        {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5",
         "efforts": ["low", "medium", "high", "xhigh", "max"], "defaultEffort": "high", "provider": "claude"},
    ],
    "providers": {
        "codex": {"available": True, "error": ""},
        "claude": {"available": True, "error": ""},
    },
}


class ClaudeAgentTests(unittest.TestCase):
    def setUp(self):
        contexts = ExitStack()
        self.addCleanup(contexts.close)
        directory = contexts.enter_context(TemporaryDirectory())
        self.directory = Path(directory)
        self.catalog = Mock(return_value=BOTH_CATALOG)
        contexts.enter_context(patch.dict(CONFIG, {
            "CACHE": self.directory,
            "AGENT_MODEL_CACHE": (0, None),
            "agent_model_catalog": self.catalog,
            "agent_codex_command": lambda: ("/mock/codex-never-executed", {}, [
                "--disable", "shell_tool", "--disable", "image_generation",
            ]),
            "agent_claude_command": lambda: ("/mock/claude-never-executed", {"PATH": "/usr/bin"}),
        }))
        self.popen = contexts.enter_context(
            patch.object(subprocess, "Popen", side_effect=AssertionError("必须先设定 CLI 模拟响应"))
        )

    def request_post(self, data, *, path="/agent-chat", origin="http://127.0.0.1:9"):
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

    def request_get(self, path="/agent-models"):
        handler = Mock()
        handler.local_host.return_value = "127.0.0.1:9"
        handler.path = path
        handler.headers = Message()
        handler.headers["Host"] = "127.0.0.1:9"
        PREVIEW.do_GET(handler)
        return handler

    def request_optimizer(self, data, *, path="/optimize-prompt", origin="http://127.0.0.1:9"):
        raw = json.dumps(data).encode() if not isinstance(data, bytes) else data
        handler = Mock()
        handler.local_host.return_value = "127.0.0.1:9"
        handler.path = path
        handler.headers = Message()
        handler.headers["Host"] = "127.0.0.1:9"
        handler.headers["Origin"] = origin
        handler.headers["Content-Length"] = str(len(raw))
        handler.headers["Content-Type"] = "application/json"
        handler.rfile = BytesIO(raw)
        handler.read_optimizer_input.side_effect = lambda: PREVIEW.read_optimizer_input(handler)
        PREVIEW.do_POST(handler)
        return handler

    def respond_as_claude(self, events, *, returncode=0, inspect=None, raw_stdout=None):
        def launch(command, **options):
            self.assertEqual(command[0], "/mock/claude-never-executed")
            process = Mock(returncode=returncode, pid=456)
            manager = Mock()
            manager.__enter__ = Mock(return_value=process)
            manager.__exit__ = Mock(return_value=False)

            def communicate(*, input, timeout):
                if inspect:
                    inspect(command, input.decode("utf-8"), timeout, options)
                stdout = options["stdout"]
                if raw_stdout is not None:
                    stdout.write(raw_stdout)
                else:
                    for event in events:
                        stdout.write((json.dumps(event, ensure_ascii=False) + "\n").encode("utf-8"))
                stdout.flush()
                return (None, None)

            process.communicate.side_effect = communicate
            return manager

        self.popen.side_effect = launch

    def test_catalog_merges_codex_and_claude_in_parallel(self):
        barrier = Barrier(2, timeout=2)
        codex_reply = {
            "models": [{"id": "gpt-5", "label": "GPT-5", "efforts": ["low", "high"],
                        "defaultEffort": "high", "provider": "codex"}],
            "defaultModel": "gpt-5",
        }
        claude_reply = {
            "models": [dict(item, efforts=list(item["efforts"])) for item in CONFIG["CLAUDE_MODELS"]],
            "defaultModel": "claude-opus-5-5",
        }

        def read_codex():
            barrier.wait()
            return codex_reply

        def read_claude():
            barrier.wait()
            return claude_reply

        with patch.dict(CONFIG, {
            "AGENT_MODEL_CACHE": (0, None),
            "agent_model_catalog": REAL_AGENT_MODEL_CATALOG,
            "read_agent_models": read_codex,
            "read_claude_models": read_claude,
        }):
            handler = self.request_get("/agent-models")
        payload, = handler.send_json.call_args.args
        self.assertEqual([item["id"] for item in payload["models"]], [
            "gpt-5", "claude-opus-5-5", "claude-sonnet-5-6", "claude-haiku-5-5",
        ])
        self.assertEqual([item["provider"] for item in payload["models"]], [
            "codex", "claude", "claude", "claude",
        ])
        for claude_model in payload["models"][1:]:
            self.assertEqual(claude_model["efforts"], ["low", "medium", "high", "xhigh", "max"])
            self.assertEqual(claude_model["defaultEffort"], "high")
        self.assertEqual(payload["defaultModel"], "claude-opus-5-5")
        self.assertEqual(payload["providers"], {
            "codex": {"available": True, "error": ""},
            "claude": {"available": True, "error": ""},
        })

    def test_catalog_handles_single_provider_failure_dual_failure_and_short_cache(self):
        media_error = CONFIG["MediaError"]
        codex_reply = {
            "models": [{"id": "gpt-5", "label": "GPT-5", "efforts": ["high"],
                        "defaultEffort": "high", "provider": "codex"}],
            "defaultModel": "gpt-5",
        }
        claude_reply = {
            "models": [dict(item, efforts=list(item["efforts"])) for item in CONFIG["CLAUDE_MODELS"]],
            "defaultModel": "claude-opus-5-5",
        }

        now = [100.0]
        codex_probe = Mock(side_effect=media_error(503, "请先在本机登录 Codex 后再使用 Agent。"))
        claude_probe = Mock(return_value=claude_reply)
        with patch.dict(CONFIG, {
            "AGENT_MODEL_CACHE": (0, None),
            "agent_model_catalog": REAL_AGENT_MODEL_CATALOG,
            "monotonic": lambda: now[0],
            "read_agent_models": codex_probe,
            "read_claude_models": claude_probe,
        }):
            # 1. Codex fails, Claude succeeds -> defaultModel is claude-opus-5-5, cached ~10s.
            first = REAL_AGENT_MODEL_CATALOG()
            self.assertEqual(first["defaultModel"], "claude-opus-5-5")
            self.assertEqual([m["id"] for m in first["models"]], [
                "claude-opus-5-5", "claude-sonnet-5-6", "claude-haiku-5-5",
            ])
            self.assertFalse(first["providers"]["codex"]["available"])
            self.assertIn("Codex", first["providers"]["codex"]["error"])
            self.assertTrue(first["providers"]["claude"]["available"])

            now[0] = 105.0
            self.assertEqual(REAL_AGENT_MODEL_CATALOG(), first)
            self.assertEqual(codex_probe.call_count, 1)
            self.assertEqual(claude_probe.call_count, 1)

            now[0] = 111.0
            REAL_AGENT_MODEL_CATALOG()
            self.assertEqual(codex_probe.call_count, 2)
            self.assertEqual(claude_probe.call_count, 2)

            # 2. Codex succeeds, Claude fails -> Codex models returned, defaultModel stays claude-opus-5-5.
            codex_probe.side_effect = None
            codex_probe.return_value = codex_reply
            claude_probe.side_effect = media_error(503, "本机未找到 Claude CLI。")
            CONFIG["AGENT_MODEL_CACHE"] = (0, None)
            now[0] = 150.0
            codex_only = REAL_AGENT_MODEL_CATALOG()
            self.assertEqual(codex_only["defaultModel"], "claude-opus-5-5")
            self.assertEqual([m["id"] for m in codex_only["models"]], ["gpt-5"])
            self.assertTrue(codex_only["providers"]["codex"]["available"])
            self.assertFalse(codex_only["providers"]["claude"]["available"])
            self.assertIn("Claude", codex_only["providers"]["claude"]["error"])

            # 3. Both succeed -> cached for 90s.
            claude_probe.side_effect = None
            claude_probe.return_value = claude_reply
            CONFIG["AGENT_MODEL_CACHE"] = (0, None)
            now[0] = 200.0
            full = REAL_AGENT_MODEL_CATALOG()
            self.assertEqual(full["defaultModel"], "claude-opus-5-5")
            now[0] = 250.0
            self.assertEqual(REAL_AGENT_MODEL_CATALOG(), full)
            self.assertEqual(codex_probe.call_count, 4)
            now[0] = 291.0
            REAL_AGENT_MODEL_CATALOG()
            self.assertEqual(codex_probe.call_count, 5)

            # 4. Both fail -> 503 with both reasons, not cached.
            codex_probe.side_effect = media_error(503, "Codex 未登录")
            claude_probe.side_effect = media_error(503, "Claude 未登录")
            CONFIG["AGENT_MODEL_CACHE"] = (0, None)
            now[0] = 300.0
            handler = self.request_get("/agent-models")
            payload, status = handler.send_json.call_args.args
            self.assertEqual(status, 503)
            self.assertIn("Codex 未登录", payload["error"])
            self.assertIn("Claude 未登录", payload["error"])
            now[0] = 301.0
            with self.assertRaises(media_error):
                REAL_AGENT_MODEL_CATALOG()
            self.assertEqual(codex_probe.call_count, 7)

    def test_read_claude_models_checks_auth_status_and_distinct_errors(self):
        # 1. Not installed.
        with patch.dict(CONFIG, {"agent_claude_command": REAL_AGENT_CLAUDE_COMMAND}), \
                patch.object(CONFIG["shutil"], "which", return_value=None):
            with self.assertRaises(CONFIG["MediaError"]) as missing:
                CONFIG["read_claude_models"]()
        self.assertEqual(missing.exception.status, 503)

        # 2. Logged in via claude.ai.
        def mock_auth(stdout_bytes, returncode=0, timeout=False):
            def launch(command, **options):
                self.assertEqual(command, ["/mock/claude-never-executed", "--setting-sources", "", "auth", "status"])
                self.assertTrue(options["start_new_session"])
                self.assertEqual(options["stderr"], subprocess.DEVNULL)
                process = Mock(returncode=returncode, pid=789)
                manager = Mock()
                manager.__enter__ = Mock(return_value=process)
                manager.__exit__ = Mock(return_value=False)
                if timeout:
                    process.communicate.side_effect = [subprocess.TimeoutExpired(command, 15), (b"", None)]
                else:
                    def communicate(*, timeout):
                        self.assertEqual(timeout, CONFIG["AGENT_MODEL_TIMEOUT"])
                        return (stdout_bytes, None)
                    process.communicate.side_effect = communicate
                return manager
            self.popen.side_effect = launch

        mock_auth(json.dumps({"loggedIn": True, "authMethod": "claude.ai"}).encode())
        models_result = CONFIG["read_claude_models"]()
        self.assertEqual(models_result["defaultModel"], "claude-opus-5-5")
        self.assertEqual(len(models_result["models"]), 3)

        # 3. Not logged in / wrong authMethod (e.g. api_key or loggedIn=False).
        for body, code in (
            ({"loggedIn": False, "authMethod": "none"}, 1),
            ({"loggedIn": True, "authMethod": "api_key"}, 0),
        ):
            mock_auth(json.dumps(body).encode(), returncode=code)
            with self.assertRaises(CONFIG["MediaError"]) as unauth:
                CONFIG["read_claude_models"]()
            self.assertEqual(unauth.exception.status, 503)
            self.assertIn("终端", str(unauth.exception))
            self.assertIn("Claude", str(unauth.exception))

        # 4. Timeout.
        mock_auth(b"", timeout=True)
        with patch.object(CONFIG["os"], "killpg") as kill, self.assertRaises(CONFIG["MediaError"]) as timed_out:
            CONFIG["read_claude_models"]()
        self.assertEqual(timed_out.exception.status, 504)
        kill.assert_called_once_with(789, CONFIG["signal"].SIGKILL)

        # All three error messages must be distinct.
        self.assertEqual(len({str(missing.exception), str(unauth.exception), str(timed_out.exception)}), 3)

    def test_claude_environment_strips_proxy_and_nested_vars_and_preserves_path(self):
        dirty = {
            "PATH": "/custom/bin",
            "HOME": "/tmp/fakehome",
            "LANG": "zh_CN.UTF-8",
            "KEEP_ME": "yes",
            "ANTHROPIC_API_KEY": "sk-ant-secret",
            "ANTHROPIC_BASE_URL": "https://proxy.example.invalid",
            "ANTHROPIC_AUTH_TOKEN": "tok",
            "CLAUDE_CODE_USE_BEDROCK": "1",
            "CLAUDE_CODE_OAUTH_TOKEN": "oauth",
            "CLAUDE_AGENT_SESSION": "abc",
            "CLAUDECODE": "1",
            "CLAUDE_EFFORT": "high",
            "CLAUDE_PID": "999",
        }
        with patch.dict(os.environ, dirty, clear=True):
            cleaned = CONFIG["claude_environment"]()
            opt_env = CONFIG["optimizer_environment"]()
        for removed in (
            "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN",
            "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_AGENT_SESSION",
            "CLAUDECODE", "CLAUDE_EFFORT", "CLAUDE_PID",
        ):
            self.assertNotIn(removed, cleaned)
        self.assertEqual(cleaned["KEEP_ME"], "yes")
        self.assertEqual(cleaned["LANG"], "zh_CN.UTF-8")
        self.assertEqual(cleaned["PATH"], opt_env["PATH"])

    def test_claude_chat_command_args_no_user_content_and_success_parsing(self):
        secret_user_text = "用户私密内容_USER_ONLY_MARKER_999"
        captured = {}

        def inspect(command, stdin_text, timeout, options):
            captured["command"] = command
            captured["stdin"] = stdin_text
            captured["timeout"] = timeout
            captured["options"] = options

        events = [
            {"type": "system", "subtype": "init"},
            {"type": "result", "subtype": "success", "is_error": False,
             "structured_output": {"text": "旧结果", "actions": []}},
            {"type": "result", "subtype": "success", "is_error": False,
             "structured_output": {
                 "text": "已创建文案节点",
                 "actions": [
                     {"type": "create-text", "ref": "$1", "name": "说明", "text": "夜景", "x": None, "y": None},
                     {"type": "delete", "nodeId": "missing-id"},
                 ],
             }},
        ]
        self.respond_as_claude(events, inspect=inspect)
        request_body = chat_request(
            model="claude-opus-5-5",
            effort="xhigh",
            messages=[{"role": "user", "text": secret_user_text}],
        )
        handler = self.request_post(request_body, path="/agent-chat")
        handler.send_json.assert_called_once_with({
            "text": "已创建文案节点",
            "actions": [{"type": "create-text", "ref": "$1", "name": "说明", "text": "夜景"}],
        })

        command = captured["command"]
        self.assertIn("-p", command)
        self.assertIn("--safe-mode", command)
        self.assertEqual(command[command.index("--setting-sources") + 1], "")
        self.assertIn("--strict-mcp-config", command)
        self.assertEqual(command[command.index("--tools") + 1], "")
        self.assertIn("--no-session-persistence", command)
        self.assertEqual(command[command.index("--model") + 1], "claude-opus-5-5")
        self.assertEqual(command[command.index("--effort") + 1], "xhigh")
        self.assertEqual(command[command.index("--system-prompt") + 1], CONFIG["AGENT_CHAT_INSTRUCTIONS"])
        self.assertEqual(json.loads(command[command.index("--json-schema") + 1]), CONFIG["AGENT_CHAT_OUTPUT_SCHEMA"])
        self.assertEqual(command[command.index("--input-format") + 1], "stream-json")
        self.assertEqual(command[command.index("--output-format") + 1], "stream-json")
        self.assertIn("--verbose", command)
        # User content must never appear in command-line arguments.
        for argument in command:
            self.assertNotIn(secret_user_text, argument)
            self.assertNotIn("镜头", argument)
        # Stdin must be a single JSON line with text block containing canvas context.
        self.assertTrue(captured["stdin"].endswith("\n"))
        self.assertEqual(captured["stdin"].count("\n"), 1)
        envelope = json.loads(captured["stdin"])
        self.assertEqual(envelope["type"], "user")
        self.assertEqual(envelope["message"]["role"], "user")
        content = envelope["message"]["content"]
        self.assertEqual(len(content), 1)
        self.assertEqual(content[0]["type"], "text")
        context = json.loads(content[0]["text"])
        self.assertEqual(context["messages"][0]["text"], secret_user_text)
        self.assertEqual(captured["timeout"], CONFIG["GENERATION_TIMEOUT"])
        self.assertTrue(captured["options"]["start_new_session"])
        self.assertEqual(captured["options"]["stderr"], subprocess.DEVNULL)
        self.assertEqual(Path(captured["options"]["stdout"].name).parent, captured["options"]["cwd"])

    def test_claude_image_order_and_media_types(self):
        captured = {}

        def inspect(_command, stdin_text, _timeout, _options):
            captured["envelope"] = json.loads(stdin_text)

        self.respond_as_claude([
            {"type": "result", "subtype": "success", "is_error": False,
             "structured_output": {"text": "收到两张图"}},
        ], inspect=inspect)

        def fake_bitmap(path):
            return ("jpeg", 120, 80, None) if Path(path).suffix == ".jpeg" else ("png", 64, 64, None)

        with patch.dict(CONFIG, {"generation_bitmap": fake_bitmap}):
            handler = self.request_post({
                "instruction": "对比两张参考图",
                "model": "claude-sonnet-5-6",
                "effort": "high",
                "references": [
                    {**IMAGE, "role": "Agent 参考图"},
                    {**JPEG_IMAGE, "role": "Agent 参考图"},
                ],
            }, path="/run-agent")
        handler.send_json.assert_called_once_with({"text": "收到两张图"})
        blocks = captured["envelope"]["message"]["content"]
        self.assertEqual([block["type"] for block in blocks], ["image", "image", "text"])
        self.assertEqual(blocks[0]["source"]["media_type"], "image/png")
        self.assertEqual(base64.b64decode(blocks[0]["source"]["data"]), PNG)
        self.assertEqual(blocks[1]["source"]["media_type"], "image/jpeg")
        self.assertEqual(base64.b64decode(blocks[1]["source"]["data"]), JPEG)

    def test_claude_oversized_images_resize_and_413_limits(self):
        # 1. Long side > 8000 triggers sips -Z 2000 JPEG resize and succeeds.
        big_side = self.directory / "tall.png"
        big_side.write_bytes(PNG)
        sips_calls = []

        def fake_converter(command, timeout, directory):
            sips_calls.append((command, timeout, directory))
            target = Path(command[command.index("--out") + 1])
            target.write_bytes(JPEG)
            return True

        with patch.dict(CONFIG, {
            "generation_bitmap": Mock(return_value=("png", 9000, 1200, None)),
            "run_converter": fake_converter,
        }):
            blocks = CONFIG["claude_image_blocks"](self.directory, [big_side])
        self.assertEqual(len(sips_calls), 1)
        self.assertIn("/usr/bin/sips", sips_calls[0][0])
        self.assertIn("jpeg", sips_calls[0][0])
        self.assertIn("2000", sips_calls[0][0])
        self.assertEqual(blocks[0]["source"]["media_type"], "image/jpeg")
        self.assertEqual(base64.b64decode(blocks[0]["source"]["data"]), JPEG)

        # 2. Single image > 5 MB base64 and resize still > 5 MB -> 413.
        over_single = self.directory / "huge.png"
        over_single.write_bytes(b"\x00" * (4 * 1024 * 1024))

        def still_huge_converter(command, _timeout, _directory):
            target = Path(command[command.index("--out") + 1])
            target.write_bytes(b"\x01" * (4 * 1024 * 1024))
            return True

        with patch.dict(CONFIG, {
            "generation_bitmap": Mock(return_value=("png", 2000, 2000, None)),
            "run_converter": still_huge_converter,
        }), self.assertRaises(CONFIG["MediaError"]) as single_413:
            CONFIG["claude_image_blocks"](self.directory, [over_single])
        self.assertEqual(single_413.exception.status, 413)

        # 3. Multiple images each <= 5 MB base64, but total > 20 MB -> shrinks or 413.
        medium_paths = []
        for index in range(6):
            path = self.directory / f"med-{index}.png"
            path.write_bytes(b"\x02" * (3 * 1024 * 1024))  # 4 MB base64 each -> 24 MB total
            medium_paths.append(path)

        with patch.dict(CONFIG, {
            "generation_bitmap": Mock(return_value=("png", 2000, 2000, None)),
            "run_converter": fake_converter,
        }):
            shrunk_blocks = CONFIG["claude_image_blocks"](self.directory, medium_paths)
        self.assertEqual(len(shrunk_blocks), 6)
        self.assertLessEqual(sum(len(b["source"]["data"]) for b in shrunk_blocks), CONFIG["CLAUDE_TOTAL_IMAGE_BASE64"])

        with patch.dict(CONFIG, {
            "generation_bitmap": Mock(return_value=("png", 2000, 2000, None)),
            "run_converter": Mock(return_value=False),
        }), self.assertRaises(CONFIG["MediaError"]) as total_413:
            CONFIG["claude_image_blocks"](self.directory, medium_paths)
        self.assertEqual(total_413.exception.status, 413)

    def test_claude_failure_mappings_do_not_leak_raw_cli_output(self):
        cases = [
            # Login expired (non-zero exit code, assistant error) -> 503 with re-login prompt.
            (1, [
                {"type": "assistant", "error": "authentication_failed"},
                {"type": "result", "subtype": "success", "is_error": True, "result": "RAW_TOKEN_LEAK_123"},
            ], 503, "重新登录官方 Claude"),
            # Rate limit (non-zero exit code) -> 429.
            (1, [
                {"type": "assistant", "error": "rate_limit"},
                {"type": "result", "subtype": "success", "is_error": True, "result": "RAW_RATE_LEAK_456"},
            ], 429, "频繁|额度"),
            # Billing error -> 429.
            (1, [
                {"type": "assistant", "error": "billing_error"},
                {"type": "result", "subtype": "success", "is_error": True, "result": "RAW_BILLING_LEAK"},
            ], 429, "频繁|额度"),
            # Structured output retry failure -> 502 with Claude label.
            (1, [
                {"type": "result", "subtype": "error_max_structured_output_retries", "is_error": True},
            ], 502, "Claude 未返回有效的 Agent 对话结果"),
            # Invalid structured_output type on exit 0 -> 502 with Claude label.
            (0, [
                {"type": "result", "subtype": "success", "is_error": False, "structured_output": "bad"},
            ], 502, "Claude 未返回有效的 Agent 对话结果"),
            # Blank text fails existing validation -> 502 with Claude label.
            (0, [
                {"type": "result", "subtype": "success", "is_error": False,
                 "structured_output": {"text": "   ", "actions": []}},
            ], 502, "Claude 未返回有效的 Agent 对话结果"),
            # Generic non-zero failure -> 503.
            (1, [
                {"type": "result", "subtype": "error_during_execution", "is_error": True,
                 "result": "RAW_INTERNAL_TRACEBACK"},
            ], 503, "Claude 暂时不可用"),
        ]
        for returncode, events, expected_status, expected_pattern in cases:
            with self.subTest(returncode=returncode, expected_status=expected_status, events=events):
                self.respond_as_claude(events, returncode=returncode)
                handler = self.request_post(chat_request(model="claude-opus-5-5"), path="/agent-chat")
                payload, status = handler.send_json.call_args.args
                self.assertEqual(status, expected_status)
                self.assertRegex(payload["error"], expected_pattern)
                self.assertNotIn("RAW_", payload["error"])

        # Timeout kills process group and returns 504.
        def launch_timeout(command, **options):
            process = Mock(pid=654)
            manager = Mock()
            manager.__enter__ = Mock(return_value=process)
            manager.__exit__ = Mock(return_value=False)
            process.communicate.side_effect = [subprocess.TimeoutExpired(command, 300), (None, None)]
            return manager

        self.popen.side_effect = launch_timeout
        with patch.object(CONFIG["os"], "killpg") as kill:
            handler = self.request_post(chat_request(model="claude-haiku-5-5"), path="/agent-chat")
        payload, status = handler.send_json.call_args.args
        self.assertEqual(status, 504)
        self.assertIn("超时", payload["error"])
        kill.assert_called_once_with(654, CONFIG["signal"].SIGKILL)

    def test_does_not_silently_switch_provider_when_selected_provider_unavailable(self):
        # Codex available, Claude unavailable -> choosing Claude returns Claude's error, never runs Codex.
        codex_only = {
            "defaultModel": "claude-opus-5-5",
            "models": [BOTH_CATALOG["models"][0]],
            "providers": {
                "codex": {"available": True, "error": ""},
                "claude": {"available": False, "error": "请在终端登录官方 Claude 账号后再使用 Claude。"},
            },
        }
        self.catalog.return_value = codex_only
        handler = self.request_post(chat_request(model="claude-opus-5-5"), path="/agent-chat")
        payload, status = handler.send_json.call_args.args
        self.assertEqual(status, 503)
        self.assertIn("官方 Claude 账号", payload["error"])
        self.popen.assert_not_called()

        # Claude available, Codex unavailable -> choosing Codex model returns Codex's error, never runs Claude.
        claude_only = {
            "defaultModel": "claude-opus-5-5",
            "models": BOTH_CATALOG["models"][1:],
            "providers": {
                "codex": {"available": False, "error": "请先在本机登录 Codex 后再使用 Agent。"},
                "claude": {"available": True, "error": ""},
            },
        }
        self.catalog.return_value = claude_only
        handler = self.request_post(chat_request(model="mock-codex"), path="/agent-chat")
        payload, status = handler.send_json.call_args.args
        self.assertEqual(status, 503)
        self.assertIn("登录 Codex", payload["error"])
        self.popen.assert_not_called()

        # Both available, unknown model -> 400 without Codex-only wording.
        self.catalog.return_value = BOTH_CATALOG
        handler = self.request_post(chat_request(model="does-not-exist"), path="/agent-chat")
        payload, status = handler.send_json.call_args.args
        self.assertEqual(status, 400)
        self.assertNotIn("Codex", payload["error"])
        self.popen.assert_not_called()

    def test_auto_model_fails_with_claude_reason_without_starting_codex_when_claude_unavailable(self):
        media_error = CONFIG["MediaError"]
        codex_reply = {
            "models": [{"id": "gpt-5", "label": "GPT-5", "efforts": ["high"],
                        "defaultEffort": "high", "provider": "codex"}],
            "defaultModel": "gpt-5",
        }
        claude_reason = "请在终端登录官方 Claude 账号后再使用 Claude。"
        with patch.dict(CONFIG, {
            "AGENT_MODEL_CACHE": (0, None),
            "agent_model_catalog": REAL_AGENT_MODEL_CATALOG,
            "read_agent_models": Mock(return_value=codex_reply),
            "read_claude_models": Mock(side_effect=media_error(503, claude_reason)),
        }), patch.object(CONFIG["shutil"], "which", return_value="/mock/codex-never-executed"):
            for case, handler in (
                ("agent-chat omitted", self.request_post(chat_request(), path="/agent-chat")),
                ("agent-chat empty", self.request_post(chat_request(model=""), path="/agent-chat")),
                ("run-agent omitted", self.request_post({"instruction": "写标题"}, path="/run-agent")),
                ("run-agent empty", self.request_post({"instruction": "写标题", "model": ""}, path="/run-agent")),
                ("optimize-prompt omitted", self.request_optimizer({"prompt": "画猫"})),
                ("optimize-prompt empty", self.request_optimizer({"prompt": "画猫", "model": ""})),
            ):
                with self.subTest(case=case):
                    payload, status = handler.send_json.call_args.args
                    self.assertEqual(status, 503)
                    self.assertEqual(payload["error"], claude_reason)
        self.popen.assert_not_called()

    def test_optimize_prompt_three_paths_and_validation(self):
        # Reject extra keys and non-string model.
        for bad in ({"prompt": "画猫", "extra": 1}, {"prompt": "画猫", "model": 123}, {"prompt": "画猫", "model": None}):
            with self.subTest(bad=bad):
                handler = self.request_optimizer(bad)
                payload, status = handler.send_json.call_args.args
                self.assertEqual(status, 400)
                self.assertIn("error", payload)
        self.catalog.assert_not_called()
        self.popen.assert_not_called()

        # Path 1: No model and empty model string -> validate via catalog and use CLAUDE_DEFAULT_MODEL.
        captured = {}

        def inspect_claude_opt(command, stdin_text, timeout, _options):
            captured["command"] = command
            captured["stdin"] = stdin_text
            captured["timeout"] = timeout

        with patch.object(CONFIG["shutil"], "which", return_value="/mock/codex-never-executed"):
            for payload in ({"prompt": "请帮我画一只 @小猫 在雨夜"}, {"prompt": "请帮我画一只 @小猫 在雨夜", "model": ""}):
                captured.clear()
                self.respond_as_claude([
                    {"type": "result", "subtype": "success", "is_error": False,
                     "structured_output": {"prompt": "雨夜中的 @小猫，画面清晰自然"}},
                ], inspect=inspect_claude_opt)
                handler = self.request_optimizer(payload)
                handler.send_json.assert_called_once_with({"prompt": "雨夜中的 @小猫，画面清晰自然"})
                self.assertEqual(captured["command"][captured["command"].index("--model") + 1], "claude-opus-5-5")
                self.assertEqual(captured["command"][captured["command"].index("--effort") + 1], "low")
                self.assertEqual(json.loads(captured["command"][captured["command"].index("--json-schema") + 1]),
                                 CONFIG["OPTIMIZER_SCHEMA"])
                self.assertEqual(captured["command"][captured["command"].index("--system-prompt") + 1],
                                 CONFIG["OPTIMIZER_INSTRUCTIONS"])
                self.assertEqual(captured["timeout"], CONFIG["OPTIMIZER_TIMEOUT"])
                for argument in captured["command"]:
                    self.assertNotIn("@小猫", argument)
                self.assertEqual(json.loads(json.loads(captured["stdin"])["message"]["content"][0]["text"]),
                                 {"prompt": "请帮我画一只 @小猫 在雨夜"})
            self.assertEqual(self.catalog.call_count, 2)

            # Path 2: Specific Codex model -> validates via catalog and adds --model.
            def mock_codex_optimizer(expected_model, rewritten_text):
                def launch(command, **options):
                    self.assertEqual(command[0], "/mock/codex-never-executed")
                    self.assertEqual(command[command.index("--model") + 1], expected_model)
                    self.assertIn('model_reasoning_effort="low"', command)
                    process = Mock(returncode=0)
                    manager = Mock()
                    manager.__enter__ = Mock(return_value=process)
                    manager.__exit__ = Mock(return_value=False)

                    def communicate(*, input, timeout):
                        self.assertEqual(timeout, CONFIG["OPTIMIZER_TIMEOUT"])
                        output = Path(command[command.index("--output-last-message") + 1])
                        output.write_text(json.dumps({"prompt": rewritten_text}), encoding="utf-8")
                        return (None, None)

                    process.communicate.side_effect = communicate
                    return manager
                self.popen.side_effect = launch

            mock_codex_optimizer("mock-codex", "雨夜中的 @小猫，光影细腻")
            handler = self.request_optimizer({"prompt": "请帮我画一只 @小猫 在雨夜", "model": "mock-codex"})
            handler.send_json.assert_called_once_with({"prompt": "雨夜中的 @小猫，光影细腻"})
            self.assertEqual(self.catalog.call_count, 3)

        # Path 3: Claude model -> uses claude_agent_response with OPTIMIZER_SCHEMA, low effort, OPTIMIZER_TIMEOUT.
        captured.clear()
        self.respond_as_claude([
            {"type": "result", "subtype": "success", "is_error": False,
             "structured_output": {"prompt": "雨夜街头站立的 @小猫，电影质感"}},
        ], inspect=inspect_claude_opt)
        handler = self.request_optimizer({"prompt": "请帮我画一只 @小猫 在雨夜", "model": "claude-sonnet-5-6"})
        handler.send_json.assert_called_once_with({"prompt": "雨夜街头站立的 @小猫，电影质感"})
        self.assertEqual(captured["command"][captured["command"].index("--model") + 1], "claude-sonnet-5-6")
        self.assertEqual(captured["command"][captured["command"].index("--effort") + 1], "low")
        self.assertEqual(json.loads(captured["command"][captured["command"].index("--json-schema") + 1]),
                         CONFIG["OPTIMIZER_SCHEMA"])
        self.assertEqual(captured["command"][captured["command"].index("--system-prompt") + 1],
                         CONFIG["OPTIMIZER_INSTRUCTIONS"])
        self.assertEqual(captured["timeout"], CONFIG["OPTIMIZER_TIMEOUT"])
        for argument in captured["command"]:
            self.assertNotIn("@小猫", argument)
        self.assertEqual(json.loads(json.loads(captured["stdin"])["message"]["content"][0]["text"]),
                         {"prompt": "请帮我画一只 @小猫 在雨夜"})

        # Claude rewrite dropping @mention fails validate_rewrite -> 502 OptimizerError.
        self.respond_as_claude([
            {"type": "result", "subtype": "success", "is_error": False,
             "structured_output": {"prompt": "雨夜街头站立的小猫"}},
        ])
        handler = self.request_optimizer({"prompt": "请帮我画一只 @小猫 在雨夜", "model": "claude-sonnet-5-6"})
        payload, status = handler.send_json.call_args.args
        self.assertEqual(status, 502)
        self.assertIn("Claude 未返回有效的改写", payload["error"])

        # Unknown model -> 400 OptimizerError; unavailable provider -> 503 OptimizerError.
        self.popen.reset_mock()
        self.popen.side_effect = AssertionError("不应启动 CLI")
        handler = self.request_optimizer({"prompt": "画猫", "model": "unknown-model"})
        _, status = handler.send_json.call_args.args
        self.assertEqual(status, 400)

        self.catalog.return_value = {
            "defaultModel": "claude-opus-5-5",
            "models": [BOTH_CATALOG["models"][0]],
            "providers": {
                "codex": {"available": True, "error": ""},
                "claude": {"available": False, "error": "请在终端登录官方 Claude 账号后再使用 Claude。"},
            },
        }
        with patch.object(CONFIG["shutil"], "which", return_value="/mock/codex-never-executed"):
            for req in (
                {"prompt": "画猫", "model": "claude-opus-5-5"},
                {"prompt": "画猫"},
                {"prompt": "画猫", "model": ""},
            ):
                with self.subTest(unavailable=req):
                    handler = self.request_optimizer(req)
                    payload, status = handler.send_json.call_args.args
                    self.assertEqual(status, 503)
                    self.assertIn("官方 Claude 账号", payload["error"])
        self.popen.assert_not_called()


if __name__ == "__main__":
    unittest.main()
