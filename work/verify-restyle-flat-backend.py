"""Deterministic local tests for /restyle/flat. No image model or downloads."""
import base64
from http.client import HTTPResponse
import importlib.util
from io import BytesIO
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
try:
    import numpy as np
    from PIL import Image
except ImportError:
    python = ROOT / "outputs/.art-coach-venv/bin/python"
    if python.is_file() and Path(sys.executable) != python:
        os.execv(python, [str(python), "-B", __file__])
    raise

def load(filename):
    spec = importlib.util.spec_from_file_location(filename.replace("-", "_"), ROOT / "outputs" / (filename + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

worker = load("restyle-flat")
backend = load("preview-canvas")


def input_job(rgb, labels, parts):
    height, width = labels.shape
    return {"version": 1, "source": {"dataUrl": worker.png_url(rgb), "width": width, "height": height},
            "partLabels": worker.png_url(labels), "silhouette": worker.png_url(np.uint8(labels > 0)*255),
            "parts": [{"id": name, "index": i, "kind": kind, "name": name} for name, i, kind in parts],
            "options": {"strokePx": 0}}


def decode(url):
    with Image.open(BytesIO(base64.b64decode(url.split(",", 1)[1]))) as image:
        return np.asarray(image).copy()


def http(data, origin="http://127.0.0.1:12345", length=None, endpoint="/restyle/flat"):
    body = json.dumps(data).encode()
    req = (f"POST {endpoint} HTTP/1.1\r\nHost: 127.0.0.1:12345\r\nOrigin: {origin}\r\n"
           f"Content-Type: application/json\r\nContent-Length: {length or len(body)}\r\n\r\n").encode() + body
    incoming = BytesIO(req)

    class Connection:
        def makefile(self, *args):
            return incoming

        def settimeout(self, timeout):
            pass

    handler = backend.Preview.__new__(backend.Preview)
    handler.server = SimpleNamespace(server_port=12345)
    handler.connection = Connection()
    handler.rfile = incoming
    handler.wfile = BytesIO()
    handler.client_address = ("127.0.0.1", 12345)
    handler.close_connection = True
    handler.log_message = lambda *args: None
    handler.handle_one_request()
    raw = handler.wfile.getvalue()
    reply = HTTPResponse(SimpleNamespace(makefile=lambda *args: BytesIO(raw)))
    reply.begin()
    return reply.status, json.loads(reply.read())


def synthetic():
    width, height = 65, 54
    rgb = np.full((height, width, 3), 255, dtype=np.uint8)
    labels = np.zeros((height, width), dtype=np.uint8)
    labels[6:45, 3:21] = 2
    rgb[6:45, 3:21] = [56, 114, 92]
    rgb[39:45, 3:21] = [243, 244, 249]
    labels[4:36, 26:61] = 3
    rgb[4:36, 26:61] = [84, 56, 122]
    rgb[10:26, 34:55] = [68, 49, 98]
    labels[17:21, 50:55] = 0
    gradient = [{"id": "sleeve-" + name, "index": i, "partId": "sleeve", "color": color, "locked": True}
                for i, name, color in [(20,"light","#ced3fa"),(21,"mid","#7984ba"),(22,"dark","#403e80")]]
    locked = {"id": "pin", "index": 23, "partId": "skirt", "color": "#db263a", "locked": True}
    override = np.zeros_like(labels)
    override[10:12, 11:13] = 23
    data = input_job(rgb, labels, [("skirt", 2, "cloth"), ("sleeve", 3, "sleeve")])
    data.update(materials=[*gradient, locked], regionOverrides=worker.png_url(override),
                gradients=[{"partId":"sleeve","from":[26/width,0.4],"to":[60/width,0.4],
                            "materialIds":[entry["id"] for entry in gradient]}])
    result = worker.flatten(data)
    assert result == worker.flatten(data)
    final, final_labels = decode(result["image"]["dataUrl"]), decode(result["materialLabels"])
    assert final.shape == rgb.shape and final_labels.shape == labels.shape
    assert np.all(final[39:45, 3:21] > 220), "白色褶边"
    assert np.array_equal(final[10, 11], [219,38,58]) and final_labels[10, 11] == 23, "锁定小饰件"
    assert [int(final_labels[8,x]) for x in (28,44,59)] == [20,21,22], "沿指定方向三档色阶"
    assert final_labels[18,52] == 0 and (final[18,52] == 255).all(), "镂空仍是背景"
    invalid_labels = labels.copy()
    invalid_labels[8,8] = 254
    assert http({**data,"partLabels": worker.png_url(invalid_labels)})[0] == 422
    bad_override = override.copy()
    bad_override[8,28] = 23
    assert http({**data,"regionOverrides":worker.png_url(bad_override)})[0] == 422
    assert http({**data,"partLabels":worker.png_url(np.repeat(labels[:,:,None],3,axis=2))})[0] == 422
    assert http({**data,"source":{"width":4097,"height":1}})[0] == 413
    assert http({**data,"materials":[{**locked,"color":"red"}]})[0] == 400
    assert http(data,length=backend.RESTYLE_FLAT_REQUEST_BYTES+1)[0] == 413
    assert http(data,origin="http://example.test")[0] == 403
    with patch.dict(os.environ, {"CANVAS_RESTYLE_FLAT_PYTHON": "/nonexistent/restyle-flat-python"}):
        assert http(data)[1]["code"] == "missing-dependencies"
    backend.RESTYLE_FLAT_SLOT.acquire()
    try:
        assert http(data)[0] == 429
    finally:
        backend.RESTYLE_FLAT_SLOT.release()
    assert http(data) == (200,result)
    print("通过：语义分区、白色褶边、三档色阶、镂空、锁定细饰件及 HTTP 校验。")


def phase2():
    root = Path(os.environ.get("RESTYLE_PHASE2_IMAGES", "/Volumes/A/anime-deai-project/restyle-v6-loop"))
    source, labels_path = root / "warp-char.png", root / "phase2-work/labels-warp.png"
    if not (source.is_file() and labels_path.is_file()):
        print("跳过阶段二本地对照，缺少源图或标签。")
        return
    with Image.open(source) as img, Image.open(labels_path) as index:
        rgb, labels = np.array(img.convert("RGB")), np.array(index)
    kinds = ["hair","sock","sock","sleeve","sleeve","cloth","cloth","hair","face","accessory","tail","tail"]
    data = input_job(rgb, labels, [(f"part{i}",i,kind) for i,kind in enumerate(kinds,1)])
    result = worker.flatten(data)
    material = decode(result["materialLabels"])
    assert material.shape == labels.shape and not material[labels == 0].any()
    palette = {item["index"]:item["partId"] for item in result["palette"]}
    for i in range(1, 13):
        indices = set(np.unique(material[labels == i]))
        assert indices and all(palette[index] == f"part{i}" for index in indices)
    assert len(set(material[labels == 6])) > 1, "裙部近白衣料与主体颜色分别归类"
    print("通过：阶段二 12 个部位的材质仅限各自原像素，裙部保留多种材质。")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="restyle-flat-test-") as temporary:
        backend.CACHE = Path(temporary)
        synthetic()
        phase2()
