from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from base64 import b64decode
from urllib.parse import urlsplit

OUTPUT = Path(__file__).resolve().parents[1] / "outputs"
PAGE = """<!doctype html><meta charset=utf-8><title>本地截图归档</title>
<p id=status>正在归档截图</p><script>
const params = new URLSearchParams(location.hash.slice(1));
const status = document.querySelector('#status');
const data = params.get('image');
if (data) fetch('/'+encodeURIComponent(params.get('name')), {
    method:'POST', body:data
}).then(response => {
    if (!response.ok) throw new Error(response.status);
    status.textContent = '截图已保存 '+params.get('name');
    history.replaceState(null, '', location.pathname+location.search);
}).catch(error => status.textContent = '保存失败 '+error.message);
</script>"""

class Receiver(BaseHTTPRequestHandler):
    filenames = {"tapnow-canvas.jpg", "tapnow-parameters.jpg", "tapnow-node-menu.jpg", "canvas-preview.jpg"}
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(PAGE.encode())
    def do_POST(self):
        name = urlsplit(self.path).path.lstrip("/")
        length = int(self.headers.get("Content-Length", 0))
        if name not in self.filenames or length > 6_000_000:
            self.send_error(400)
            return
        try:
            image = b64decode(self.rfile.read(length), validate=True)
        except ValueError:
            self.send_error(400)
            return
        if not image.startswith(b"\xff\xd8"):
            self.send_error(415)
            return
        (OUTPUT / name).write_bytes(image)
        self.send_response(204)
        self.end_headers()

ThreadingHTTPServer(("127.0.0.1", 47659), Receiver).serve_forever()
