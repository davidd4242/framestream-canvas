"""Offline loopback contract test for the Canvas generation route."""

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


WORK = Path(__file__).resolve().parent
SOURCE = WORK.parent / "outputs" / "preview-canvas.py"
PREVIEW = runpy.run_path(str(SOURCE))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
PORTRAIT = (WORK / "qa-portrait.png").read_bytes()
REFERENCE = (WORK / "demo-character.webp").read_bytes()
JOB_ID = "4ceeeccc-d7b4-4e9a-8bff-d257ca7de345"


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
    main()
