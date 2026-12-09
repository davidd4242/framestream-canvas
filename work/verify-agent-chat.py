"""Offline unit tests for the Canvas Agent routes. All Codex processes are mocked."""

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


if __name__ == "__main__":
    unittest.main()
