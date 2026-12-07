"""Loopback fixtures for browser QA. GET /relight/mock returns the mode, count and bodies.

POST /relight/mock with a mode of ok, slow, fail, or drift changes it without clearing the log.
Pass --html to serve a test build on the same origin as the mock routes.
"""

import argparse
from base64 import b64decode
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from struct import unpack_from
import subprocess
from threading import Lock
from time import sleep

IMAGE = (Path(__file__).resolve().parent / "demo-result.webp").read_bytes()
ORIGIN = "http://127.0.0.1:47658"
RELIGHT_MODES = ("ok", "slow", "fail", "drift")


def shifted_png(source):
    width = unpack_from(">I", source, 16)[0]
    shift = max(1, round(width / 10))
    return subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-protocol_whitelist", "pipe", "-f", "image2pipe",
         "-c:v", "png", "-i", "pipe:0", "-frames:v", "1", "-vf",
         f"format=rgb24,pad=iw+{shift}:ih:{shift}:0:color=gray,crop={width}:ih:0:0:exact=1",
         "-c:v", "png", "-f", "image2pipe", "pipe:1"],
        input=source, stdout=subprocess.PIPE, check=True, timeout=10,
    ).stdout


class TestBackend(BaseHTTPRequestHandler):
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", self.server.origin)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def reply(self, status, content_type, body):
        self.send_response(status)
        self.cors()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        try:
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def reply_json(self, status, body):
        self.reply(status, "application/json", json.dumps(body, ensure_ascii=False).encode())

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self):
        path = self.path.partition("?")[0]
        if path == "/relight/mock":
            with self.server.relight_lock:
                requests = self.server.relight_requests.copy()
                mode = self.server.relight_mode
            self.reply_json(200, {"mode": mode, "count": len(requests), "requests": requests})
        elif path in ("/", "/infinite-canvas.html") and self.server.html:
            self.reply(200, "text/html; charset=utf-8", self.server.html.read_bytes())
        else:
            self.send_error(404)

    def post_relight(self, body):
        with self.server.relight_lock:
            self.server.relight_requests.append(body)
            mode = self.server.relight_mode
        if mode == "fail":
            return self.reply_json(422, {"error": "打光模型未接受这次请求（测试）。"})
        if mode == "slow":
            sleep(self.server.relight_delay)
        try:
            header, _, encoded = body["source"]["dataUrl"].partition(",")
            if header != "data:image/png;base64":
                raise ValueError
            image = b64decode(encoded, validate=True)
            if not image.startswith(b"\x89PNG\r\n\x1a\n") or len(image) < 33:
                raise ValueError
        except (AttributeError, KeyError, TypeError, ValueError):
            return self.reply_json(400, {"error": "打光测试需要有效的源图 PNG。"})
        if mode == "drift":
            try:
                image = shifted_png(image)
            except (OSError, subprocess.SubprocessError):
                return self.reply_json(503, {"error": "无法制作打光漂移测试图，请检查 FFmpeg。"})
        self.reply(200, "image/png", image)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        if self.path == "/relight":
            return self.post_relight(body)
        if self.path == "/relight/mock":
            mode = body.get("mode") if isinstance(body, dict) else None
            if mode not in RELIGHT_MODES:
                return self.reply_json(400, {"error": "未知的打光测试模式。"})
            with self.server.relight_lock:
                self.server.relight_mode = mode
            return self.reply_json(200, {"mode": mode})
        reference = body["references"][0]
        data_ok = reference["role"] == "构图参考" and reference["dataUrl"].startswith("data:image/webp;base64,")
        success = self.path == "/generate" and data_ok and "@站台测试" in body["prompt"]
        self.send_response(200 if success else 422)
        self.cors()
        self.send_header("Content-Type", "image/webp")
        self.end_headers()
        if success:
            self.wfile.write(IMAGE)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=47660)
    parser.add_argument("--origin", default=ORIGIN)
    parser.add_argument("--html", type=Path)
    parser.add_argument("--relight-mode", choices=RELIGHT_MODES, default="ok")
    parser.add_argument("--relight-delay", type=float, default=2)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), TestBackend) as server:
        server.origin = args.origin
        server.html = args.html
        server.relight_mode = args.relight_mode
        server.relight_delay = args.relight_delay
        server.relight_requests = []
        server.relight_lock = Lock()
        server.serve_forever()


if __name__ == "__main__":
    main()
