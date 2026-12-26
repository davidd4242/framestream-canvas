from base64 import b64encode
import argparse
import json
from pathlib import Path

WORK = Path(__file__).resolve().parent
OUTPUT = WORK.parent / "outputs" / "infinite-canvas.html"
RUNTIME_FILES = (
    "relight-math.js", "relight-render.js", "restyle-warp.js", "restyle-detect.js", "restyle-editor.js", "runtime.js", "restyle-flow.js", "media.js", "psd.js", "repaint.js", "selection.js", "image-tools.js", "fine-matte.js", "camera-preview.js",
)

def image(name, filename, role=None):
    encoded = b64encode((WORK / filename).read_bytes()).decode("ascii")
    result = {"name": name, "dataUrl": f"data:image/webp;base64,{encoded}"}
    if role:
        result["role"] = role
    return result

demo = {
    "title": "雨夜信使",
    "fields": {
        "subject": "让 @雨衣信使 站在 @蓝调站台 的边缘，雨水漫过站台砖面，远方列车灯穿透雨幕。",
        "style": "电影胶片质感，冷青与琥珀色，柔和边缘光。",
        "expression": "眉梢微挑，神情自信，直视镜头。",
        "composition": "低机位三分构图，保留站台的纵深与光带。",
        "action": "单手插兜，侧身回眸，雨衣衣角微扬。",
    },
    "ratio": "16:9",
    "resolution": "2K",
    "references": [
        image("雨衣信使", "demo-character.webp", "角色参考"),
        image("蓝调站台", "demo-scene.webp", "构图参考"),
    ],
    "result": image("信使 · 镜头预览", "demo-result.webp"),
}

def read(file, directory=WORK):
    return (directory / file).read_text(encoding="utf-8")

parser = argparse.ArgumentParser()
parser.add_argument("--ui-dir", type=Path, default=WORK)
parser.add_argument("--output", type=Path, default=OUTPUT)
args = parser.parse_args()

html = read("shell.html", args.ui_dir)
replacements = {
    "STYLES": read("styles.css", args.ui_dir) + "\n" + read("art-coach-tools.css"),
    "DEMO": json.dumps(demo, ensure_ascii=False).replace("<", "\\u003c"),
    "GRAPH": read("graph.js"),
    "RUNTIME": "\n".join(read(name) for name in (*RUNTIME_FILES, "art-coach-tools.js")),
    "UI": read("ui.js", args.ui_dir).replace("/* RESTYLE_FLOW_UI */", read("restyle-flow-ui.js").replace("/* WARP_WORKER */ null", json.dumps(read("restyle-warp.js")).replace("<", "\\u003c"))).replace("/* IMAGE_TOOLS_UI */", read("image-tools-ui.js")).replace("/* UPDREAM_CORE_UI */", read("updream-core-ui.js")),
}
version_file = WORK.parent / "outputs" / "VERSION"
version = version_file.read_text(encoding="utf-8").strip() if version_file.exists() else ""
if "/* VERSION */" in html:
    replacements["VERSION"] = version.replace('"', "").replace("<", "").replace(">", "")
for label, contents in replacements.items():
    marker = f"/* {label} */"
    assert html.count(marker) == 1, marker
    html = html.replace(marker, contents)
temporary = args.output.with_suffix(".html.tmp")
temporary.write_text(html, encoding="utf-8")
temporary.replace(args.output)
