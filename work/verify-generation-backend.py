"""Substitute-only contracts for the Canvas generation route."""

import argparse
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import runpy
import struct
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch
import zlib


WORK = Path(__file__).resolve().parent
SOURCE = WORK.parent / "outputs" / "preview-canvas.py"
PREVIEW = runpy.run_path(str(SOURCE))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
PORTRAIT = (WORK / "qa-portrait.png").read_bytes()
REFERENCE = (WORK / "demo-character.webp").read_bytes()
JOB_ID = "4ceeeccc-d7b4-4e9a-8bff-d257ca7de345"


def synthetic_png(color):
    """Make an RGB fixture without reading reference art or requiring Pillow."""
    def chunk(kind, payload):
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload))

    header = struct.pack(">IIBBBBB", 16, 24, 8, 2, 0, 0, 0)
    rows = (b"\0" + bytes(color) * 16) * 24
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def check_restyle_model_input():
    flat_rgb, style_rgb, result_rgb = (200, 30, 60), (70, 80, 200), (130, 100, 75)
    flat, style, rendered = map(synthetic_png, (flat_rgb, style_rgb, result_rgb))
    near_rgb = (195, 33, 64)
    near = synthetic_png(near_rgb)
    design_text = "服装保留方形衣扣，双脚完整。"
    style_text = "使用冷灰紫细描线，重绘面部光影。"

    def image_reference(name, role, image):
        return {"name": name, "role": role, "dataUrl": "data:image/png;base64," + base64.b64encode(image).decode()}

    job = {
        "prompt": f"角色设计要求：{design_text}\n画法提示：{style_text}",
        "references": [image_reference("平涂设计图", "构图参考", flat), image_reference("S1", "画风参考", style)],
        "processing": {"denoise": False},
    }
    calls = []

    class ImageSubstitute:
        def __init__(self, directory):
            self.directory = directory

        def connect(self):
            pass

        def call(self, tool, arguments):
            assert tool == "generate_image"
            assert arguments["n"] == 1
            assert design_text in arguments["prompt"] and style_text in arguments["prompt"]
            assert "参考图 1：@平涂设计图（构图参考）\n参考图 2：@S1（画风参考）" in arguments["prompt"]
            paths = list(map(Path, arguments["reference_images"]))
            assert all(path.parent == self.directory for path in paths)
            assert [path.read_bytes() for path in paths] == [flat, style]
            assert Path(arguments["path"]) not in paths
            calls.append((arguments.get("background"), "全新绘制" in arguments["prompt"]))
            Path(arguments["path"]).write_bytes(model_output)
            return None, "finished"

    class RequestSubstitute:
        def __init__(self, payload):
            self.payload = json.dumps(payload, ensure_ascii=False).encode()
            self.reply = None

        def read_media_length(self, limit, content_type):
            assert len(self.payload) < limit and content_type == "application/json"
            return len(self.payload)

        def read_media_file(self, target, length):
            assert length == len(self.payload)
            target.write_bytes(self.payload)

        def send_media_file(self, target, content_type, transparency, *, extra_headers=None):
            self.reply = target.read_bytes(), content_type, transparency, extra_headers or {}

        def send_json(self, result, status, **kwargs):
            raise AssertionError((result, status, kwargs))

    def bitmap_substitute(path):
        width, height = struct.unpack(">II", path.read_bytes()[16:24])
        return "png", width, height, None

    def converter_substitute(command, timeout, directory):
        source = Path(command[command.index("-i") + 1])
        assert source.parent == directory and source.name == "generated.png"
        Path(command[-1]).write_bytes(source.read_bytes())
        return True

    def color_sample_substitute(ffmpeg, source, image_format, side, scaler):
        color = {flat: flat_rgb, style: style_rgb, rendered: result_rgb, near: near_rgb}[source.read_bytes()]
        return [(255, 255, 255, 255)] * (side * (side - 1)) + [(*color, 255)] * side

    opaque_png = {"format": "png", "background": "opaque"}
    with TemporaryDirectory(prefix="canvas-restyle-contract-") as temporary:
        with patch.dict(CONFIG, {"CACHE": Path(temporary), "MagpieImageClient": ImageSubstitute,
                                 "generation_bitmap": bitmap_substitute, "run_converter": converter_substitute,
                                 "generation_color_sample": color_sample_substitute,
                                 "find_ffmpeg": lambda: "mock-ffmpeg"}):
            for restyle, options, model_output in ((False, {}, rendered), (False, opaque_png, rendered),
                                                  (True, opaque_png, rendered), (True, opaque_png, flat),
                                                  (True, opaque_png, near)):
                payload = job | {"output": {"width": 16, "height": 24, **options}}
                if restyle:
                    payload["flowChecklist"] = design_text
                handler = RequestSubstitute(payload)
                PREVIEW.post_generation(handler, "")
                image, content_type, transparency, headers = handler.reply
                assert content_type == "image/png" and transparency is None
                assert image == model_output
                warning = {"X-Canvas-Generation-Warning": "flat-reference-too-similar"}
                assert headers == (warning if model_output in (flat, near) else {})
                assert not list(Path(temporary).iterdir())
    assert calls == [(None, False), ("opaque", False)] + [(None, True)] * 3
    print("Verified prompt sections, ordered reference bytes and roles, model output forwarding, and copy warning without retry.")


class MockMagpie(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        message = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        method = message.get("method")
        if method == "initialize":
            assert self.path == CONFIG["MAGPIE_MCP_PATH"]
            assert self.headers["Accept"] == "application/json, text/event-stream"
            return self.reply({"id": message["id"], "result": {"protocolVersion": "2025-03-26"}},
                              {"Mcp-Session-Id": "mock-session"})
        assert self.headers["Mcp-Session-Id"] == "mock-session"
        assert self.headers["MCP-Protocol-Version"] == "2025-03-26"
        if method == "notifications/initialized":
            return self.reply(None)
        if "result" in message:
            root_uri = message["result"]["roots"][0]["uri"]
            assert root_uri == self.server.target.parent.as_uri()
            self.server.root_delivered = True
            return self.reply(None)
        call = message["params"]
        name, arguments = call["name"], call["arguments"]
        self.server.calls.append(name)
        if name == "magpie-image__generate_image":
            assert arguments["size"] == "2880x2880" and arguments["n"] == 1
            assert arguments["model"] == "codex/gpt-image-2"
            assert "参考图 1：@金色 花（画风参考）" in arguments["prompt"]
            assert "给 @金色 花 加背景" in arguments["prompt"]
            self.server.target = Path(arguments["path"])
            ref = Path(arguments["reference_images"][0])
            assert ref.parent == self.server.target.parent and ref.read_bytes() == REFERENCE
            assert self.server.target.parent.stat().st_mode & 0o777 == 0o700
            roots = {"jsonrpc": "2.0", "id": "server_roots", "method": "roots/list"}
            pending = {"id": message["id"], "result": {"content": [
                {"type": "text", "text": f"Still running. Call generation_result with id: `{JOB_ID}`."},
            ]}}
            return self.events(roots, pending)
        assert name == "magpie-image__generation_result" and arguments == {"id": JOB_ID}
        assert self.server.root_delivered
        self.server.target.write_bytes(PORTRAIT)
        return self.reply({"id": message["id"], "result": {"content": [{"type": "text", "text": "finished"}]}})

    def events(self, *messages):
        body = b"".join(b"event: message\r\ndata: " + json.dumps(m).encode() + b"\r\n\r\n" for m in messages)
        self.reply(body, {"Content-Type": "text/event-stream"})

    def reply(self, body, headers=None):
        if body is None:
            self.send_response(202)
            self.end_headers()
            return
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(200)
        for field, value in ({"Content-Type": "application/json"} | (headers or {})).items():
            self.send_header(field, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def start_server(handler):
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    Thread(target=server.serve_forever, daemon=True).start()
    return server


def post(origin, job, origin_header=None):
    request = Request(origin + "/generate", data=json.dumps(job).encode(),
                      headers={"Origin": origin_header or origin, "Content-Type": "application/json"})
    try:
        return urlopen(request, timeout=35)
    except HTTPError as error:
        return error


def check_route(mock, preview, directory):
    origin = f"http://127.0.0.1:{preview.server_port}"
    reference = {"name": "金色 花", "role": "画风参考", "width": 760, "height": 380,
                 "dataUrl": "data:image/webp;base64," + base64.b64encode(REFERENCE).decode()}
    job = {"version": 1, "prompt": "给 @金色 花 加背景", "references": [reference],
           "output": {"width": 4000, "height": 4000, "ratio": "custom", "resolution": "4K"}}
    with post(origin, job, "http://example.com") as response:
        assert response.status == 403
    with post(origin, job | {"output": {"width": True, "height": 200}}) as response:
        assert response.status == 400
    with post(origin, job | {"references": [reference | {"dataUrl": "data:image/png;base64,???"}]}) as response:
        assert response.status == 400 and "参考图" in json.load(response)["error"]
    with post(origin, job) as response:
        data = response.read()
        assert response.status == 200 and response.headers.get_content_type() == "image/png", (response.status, data[:250])
        assert data[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II", data[16:24]) == (4000, 4000)
    assert mock.calls == ["magpie-image__generate_image", "magpie-image__generation_result"], mock.calls
    deadline = monotonic() + 1
    while list(directory.iterdir()) and monotonic() < deadline:
        sleep(0.01)
    assert not list(directory.iterdir())


def main():
    with TemporaryDirectory(prefix="mock-canvas-", dir=WORK) as temporary:
        directory = Path(temporary)
        CONFIG["CACHE"] = directory
        mock = start_server(MockMagpie)
        mock.calls = []
        CONFIG["MAGPIE_MCP_PORT"] = mock.server_port
        preview = start_server(PREVIEW)
        try:
            check_route(mock, preview, directory)
        finally:
            preview.shutdown()
            mock.shutdown()
            preview.server_close()
            mock.server_close()
    for width, height in ((1024, 1024), (4000, 4000), (3840, 2160), (3840, 1646),
                          (2160, 3840), (1, 1), (1, 8192), (8192, 1), (2000, 1234)):
        mw, mh = map(int, CONFIG["model_image_size"](width, height).split("x"))
        assert 655360 <= mw * mh <= 8294400 and mw % 16 == mh % 16 == 0 and max(mw, mh) <= 3840
        assert max(mw, mh) <= 3 * min(mw, mh)
    print("Verified POST gate, validation, ordered refs, private files, JSON-RPC, SSE roots, pending "
          "poll, exact 4000×4000 PNG, cleanup, and model size constraints.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="skip tests requiring a loopback HTTP listener")
    arguments = parser.parse_args()
    check_restyle_model_input()
    if not arguments.offline:
        main()
