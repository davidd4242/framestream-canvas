from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path

IMAGE = (Path(__file__).resolve().parent / "demo-result.webp").read_bytes()
ORIGIN = "http://127.0.0.1:47658"

class TestBackend(BaseHTTPRequestHandler):
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        reference = body["references"][0]
        data_ok = reference["role"] == "构图参考" and reference["dataUrl"].startswith("data:image/webp;base64,")
        success = self.path == "/generate" and data_ok and "@站台测试" in body["prompt"]
        self.send_response(200 if success else 422)
        self.cors()
        self.send_header("Content-Type", "image/webp")
        self.end_headers()
        if success:
            self.wfile.write(IMAGE)

ThreadingHTTPServer(("127.0.0.1", 47660), TestBackend).serve_forever()
