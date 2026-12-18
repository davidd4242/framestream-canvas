"""Schema and isolated execution for the pinned Anime Art Coach release."""

import argparse
import base64
import contextlib
from http.client import HTTPConnection, HTTPException
import json
import math
from pathlib import Path
import re
import sys
from time import monotonic

HERE = Path(__file__).resolve().parent
VENDOR = HERE / "vendor" / "anime-art-coach-v26"
MODELS = HERE / "models" / "art-coach-v26"
sys.path[:0] = [str(VENDOR / "scripts"), str(VENDOR / "tools")]

import character
from PIL import Image
import run_daily

GROUPS = {
    "精修与线稿": {
        "redraw": "日常精修与光影分解", "ink": "内描线修整", "smooth": "透明轮廓去锯齿",
        "studio": "Studio 分层与局部精修", "repair": "异色修复与 SVG 回贴",
    },
    "修色与校准": {
        "scan-colour": "扫描异色", "fix-spills": "整图串色修复", "localize-colour": "定位局部色差",
        "fix-colour": "修复选定色块", "colour-cards": "准备颜色观察卡", "judge-colour": "复核颜色成因",
        "color-key": "提取原稿色卡", "color-prompt": "按色卡生成修改提示词",
        "calibrate": "校色与赛璐珞限色", "polish-cel": "优化限色图轮廓",
    },
    "原稿与画法": {
        "protect": "建立角色保护区", "read-style": "读取画法", "transfer": "比例与画法参考",
        "restyle": "画法迁移指导图", "refit": "重新采样比例", "replay": "核验采样映射",
        "colors": "查询原稿色号", "verify": "核验角色素材包", "check": "检查生成图",
        "review": "复核生成图细节", "balance": "平衡明暗与饱和度",
    },
    "读图与衣褶": {
        "inspect": "原稿结构与笔触分析", "inspect-point": "查询原图位置", "verify-inspection": "核对读图记录",
        "fold-directions": "估算衣褶方向", "verify-folds": "核对衣褶与受力", "paint-stability": "对照半尺寸分色",
        "review-reading": "复核部位与笔触", "review-lights": "复核异常亮纹",
    },
    "分层与遮挡": {
        "read-layers": "分离可见部件", "review-boundaries": "复核图层交界", "verify-layers": "核验可见图层",
        "semantic-cards": "制作局部复核卡", "semantic-vote": "本机视觉判读", "review-semantics": "按观察重分割",
        "scene-guide": "整图观察模板", "scene-profile": "本机整图观察", "read-scene": "整图识别与纠错",
        "review-occlusion": "核对遮挡方向", "advise-occlusion": "交界建议", "layers": "按观察分层",
        "transport": "迁移层序标注",
    },
    "定位与局部修复": {
        "locate": "按描述或圈图定位", "confirm-location": "确认精确选区", "mask": "生成重绘裁片",
        "apply": "回贴局部结果", "restore": "从原稿取回细节", "recheck": "复查回贴结果",
        "cycle-streak": "修复已确认的孤立白线",
    },
}
LABELS = {
    "input": "原图", "source": "源图", "style": "画法参考图", "reference": "标准参考图",
    "character": "角色原稿", "generated": "生成图", "shot": "定位截图", "before": "修复前原图",
    "inspection": "读图任务", "half_inspection": "半尺寸读图任务", "audit": "检查记录",
    "layer_map": "分层工程", "layers": "可见图层", "edit_lock": "保护蒙版", "protect": "保护范围",
    "review": "颜色判读记录", "proposal": "局部定位提案", "candidate": "候选编号",
    "study": "画法分析记录", "ref_study": "参考图分析记录", "cards": "观察卡", "answers": "判读答案",
    "scene": "场景观察", "vision": "细节观察", "guard": "保护记录", "change": "本轮修改要求",
    "calibration": "校色任务", "color_key": "原稿色卡", "key": "色卡任务", "patch": "裁片任务",
    "hex": "十六进制色号", "fit": "采样映射", "brief": "迁移指导记录", "package": "角色素材包",
    "location": "定位任务", "selection": "已确认选区", "request": "裁片任务", "repair": "回贴任务",
    "verdict": "判读结论", "observations": "层序观察", "repaint": "重绘后的图", "registration": "配准记录",
    "studio": "Studio 任务", "guide": "画法指导记录", "previous": "上版分层任务", "profile": "观察记录",
    "folds": "衣褶任务", "model": "模型", "method": "方法", "amount": "幅度", "strength": "强度",
    "protect_eyes": "保护眼睛", "preset": "精修预设", "highlight": "高光", "blush": "腮红",
    "detail_protect": "细节保护", "inner_line": "内描线强度", "mask": "蒙版", "detail_mask": "细节蒙版",
    "auto_skin_ridges": "皮肤亮纹", "protect_repeated_print": "保护重复印花", "protect_metal_links": "保护金属链",
    "denoise": "预降噪", "denoise_amount": "降噪强度", "denoise_device": "降噪设备", "ora": "导出 Krita ORA",
    "colors": "限色色数", "point": "坐标点", "box": "局部范围", "kind": "问题类别", "donor": "供色点",
    "receiver": "受染面取色点", "compare": "比较修复方法", "space": "色彩空间", "keep_fringe": "保留边缘色",
    "count": "色盘大小", "mode": "校准方法", "limit": "数量上限", "budget": "图卡上限", "radius": "半径",
    "batch_images": "同批校色的其他图片", "passes": "精修遍数", "protect_job": "上一轮保护记录",
    "all_cards": "全部候选", "local_vision": "本机视觉模型及标签", "offline": "离线判读", "text": "定位描述",
    "filter": "平滑方法", "boost": "色彩增强", "sigma": "平滑参数", "nearest": "最近邻比例",
    "grid": "网格", "detect": "用本机模型识别分区", "samples": "取色记录",
    "replay": "视觉重放记录", "mechanics": "衣料受力分析", "support_accel": "支点加速度",
    "compare_loads": "比较不同载荷", "strict_only": "仅严格限色", "cel_mode": "限色方式", "lock_hue": "锁定色相",
    "require_profile": "要求色彩配置", "keep_layer": "保留指定层", "reuse": "复用色盘", "pair": "对照点",
    "surface": "部件编号", "priority": "提问顺序", "focus": "复核区域", "magnify": "放大原生像素",
    "review_boundaries": "继续复核交界", "single_look": "单次视觉观察", "verifier": "本机复核模型",
    "replay_feedback": "上次复核记录", "risks": "风险位置数", "junctions": "三叉交界", "bank": "交界与前后侧",
    "screen_size": "截图尺寸", "circle": "圆形区域", "ellipse": "椭圆区域", "window": "截图内容范围",
    "viewport": "原稿视口", "marked": "带圈截图", "confirm_light_mark": "确认孤立亮纹",
    "study_only": "只分析", "native_patch": "原尺寸回贴", "detail": "结构线细节量", "tone_strength": "明暗参考权重",
    "reserve": "保留图层编号", "form_study": "比例与衣褶分析", "form_guide": "明暗笔触参考",
    "auto_form": "自动形体笔触", "auto_paint": "自动分区上色", "colour_only": "只修异色",
    "pale_insets": "检查浅色发束", "shadow_style": "阴影风格", "fix": "动作和区域", "auto_eyes": "自动定位眼睛",
    "part_guide": "部件参考", "eye_box": "眼部范围", "padding": "区域边距", "clothing_models": "使用衣物分区模型",
}
JOBS = {
    "inspection": ["inspect", "read-scene", "cycle-streak", "recheck"], "folds": ["fold-directions", "inspect"],
    "selection": ["confirm-location", "mask"], "location": ["locate"], "review": ["judge-colour"],
    "protect_job": ["recheck", "cycle-streak"],
    "proposal": ["localize-colour"], "key": ["color-key"], "color_key": ["color-key"],
    "calibration": ["calibrate", "check"], "package": ["protect", "transfer"], "patch": ["mask", "confirm-location"],
    "guide": ["restyle"], "brief": ["restyle"], "studio": ["studio", "repair"],
    "request": ["mask", "confirm-location"], "repair": ["apply", "cycle-streak"], "fit": ["refit"],
    "study": ["read-style", "check", "transfer", "restyle"], "ref_study": ["read-style", "transfer", "restyle"],
    "layers": ["layers"], "half_inspection": ["inspect"],
    "audit": ["check", "review-reading"], "guard": ["review", "check", "balance", "ink", "calibrate"],
    "layer_map": ["read-layers", "review-boundaries", "review-semantics", "review-occlusion", "read-scene"],
}
JOBS["previous"] = JOBS["layer_map"]
PICTURES = {"source", "character", "input", "generated", "before", "repaint", "shot", "style", "reference", "batch_images"}
MASKS = {"edit_lock", "detail_mask", "mask", "protect"}
OUTPUT_INPUTS = {"verify-inspection": "inspection", "verify-folds": "folds"}
FILE_OUTPUTS = {"semantic-vote": "answers.json", "scene-profile": "profile.json", "transport": "observations.json",
                "colors": "colours.csv"}
ILLUSTRATION = {"inspect", "protect", "check", "read-style", "transfer", "paint-stability", "review-reading",
                "review-occlusion", "recheck", "cycle-streak", "read-scene", "repair"}
MODEL_FILES = ["depth", "anime_pose", "anime_parts", "face", "eye_landmarks"]
MAX_IMAGE_BYTES = 20 * 1024 * 1024
JOB_ID = re.compile(r"[0-9a-f]{32}")


def redraw_parser():
    parser = argparse.ArgumentParser()
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--preset", choices=["artist", "light", "cel"], default="artist")
    parser.add_argument("--passes", type=int, choices=[1, 2], default=1,
                        help="日常精修默认一遍。选择两遍时，从第一遍的成图继续，并分别保留两份结果。")
    parser.add_argument("--strength", type=float, default=0.65)
    parser.add_argument("--highlight", choices=["artist", "keep"])
    parser.add_argument("--blush", choices=["attenuate", "keep"])
    parser.add_argument("--inner-line-strength", dest="inner_line", type=float)
    parser.add_argument("--protect-eyes", action=argparse.BooleanOptionalAction, default=True)
    parser.add_argument("--mask", type=Path)
    parser.add_argument("--detail-mask", type=Path)
    parser.add_argument("--detail-protect", choices=["auto", "off"], default="auto")
    parser.add_argument("--denoise", choices=["off", "esrgan60_l0", "l0_0.001", "l0_0.0005"], default="off")
    parser.add_argument("--denoise-amount", type=float, default=0.30)
    parser.add_argument("--denoise-device", choices=["auto", "cpu", "mps", "cuda"], default="auto")
    for name in ("auto-skin-ridges", "protect-repeated-print", "protect-metal-links"):
        parser.add_argument("--" + name, choices=["auto", "on", "off"], default="auto")
    return parser


def parsers():
    main = character.parser()
    commands = next(action for action in main._actions if isinstance(action, argparse._SubParsersAction))
    available = dict(commands.choices)
    available["calibrate"].add_argument("--batch-images", type=Path, action="append",
                                       help="与源图共用同一色盘，逐张保存校准与限色结果。")
    for op in ("locate", "confirm-location", "recheck", "cycle-streak", "mask"):
        available[op].add_argument("--protect-job", type=Path,
                                   help="可替代单张保护蒙版，选择已确认的复核记录。")
    labels = {entry.dest: entry.help for entry in commands._choices_actions}
    available["redraw"] = redraw_parser()
    labels["redraw"] = "分解平涂、阴影、高光与描线，调整过度渲染，输出细节保护图和独立图层。"
    available["studio"] = argparse.ArgumentParser()
    run_daily.arguments(available["studio"])
    labels["studio"] = "用本机模型识别深度和部位，可选择自动笔触、异色修复、眼部定位和 ORA 导出。"
    return available, labels


def field_spec(operation, action):
    name = action.dest
    if name in {"help", "models", "vision_port"} or operation == "studio" and name in ("studio", "passes"):
        return None
    if name == "output":
        if operation not in OUTPUT_INPUTS:
            return None
        name = OUTPUT_INPUTS[operation]
    spec = {"name": name, "label": LABELS.get(name, name), "required": action.required}
    if action.help and not action.help.startswith("directory prepared"):
        spec["help"] = action.help
    if isinstance(action, argparse._AppendAction):
        spec["multiple"] = True
    if action.type is Path:
        if name == "clothing_models":
            kind = "bool"
        elif name == "cards":
            kind = "job"
            spec["accepts"] = ["colour-cards" if operation == "judge-colour" else "semantic-cards"]
        elif name in JOBS:
            kind = "job"
            spec["accepts"] = JOBS[name]
        elif name in MASKS:
            kind = "mask"
        elif name in PICTURES and not (name == "reference" and operation == "studio"):
            kind = "image"
        else:
            kind = "json"
    elif isinstance(action, (argparse._StoreTrueAction, argparse.BooleanOptionalAction)):
        kind = "bool"
    elif action.choices is not None:
        kind = "choice"
        spec["choices"] = list(action.choices)
    elif action.nargs == "+":
        kind = "list"
    elif isinstance(action.nargs, int):
        kind = "tuple"
        spec["count"] = action.nargs
        if action.metavar:
            spec["help"] = "、".join(action.metavar) + "。" + spec.get("help", "")
    elif action.type in (int, float):
        kind = action.type.__name__
    else:
        kind = "text"
    spec["type"] = kind
    if action.default is not None and not isinstance(action.default, (list, Path)):
        spec["default"] = action.default
    if name == "offline":
        spec["default"] = True
    if name == "package" and operation in ("restyle", "refit"):
        spec["accepts"] = ["transfer"]
    if operation == "transfer" and name == "profile":
        spec["label"] = "迁移幅度"
    if operation == "studio" and name == "reference":
        spec["label"] = "画法统计 JSON"
    if operation == "inspect" and name == "layers":
        spec["label"] = "导出明暗图层"
    return spec


def local_vision_models():
    client = HTTPConnection("127.0.0.1", 11434, timeout=2)
    try:
        client.request("GET", "/api/tags")
        response = client.getresponse()
        if response.status != 200:
            return []
        listing = json.loads(response.read(1024 * 1024))
        names = []
        deadline = monotonic() + 6
        for entry in listing.get("models", []):
            if monotonic() >= deadline:
                break
            name = entry.get("name")
            if not isinstance(name, str) or not re.fullmatch(r"[a-zA-Z0-9_.-]+(?::[a-zA-Z0-9_.-]+)?", name):
                continue
            if entry.get("remote_model") or entry.get("remote_host") or "cloud" in name.lower():
                continue
            probe = HTTPConnection("127.0.0.1", 11434, timeout=2)
            try:
                probe.request("POST", "/api/show", body=json.dumps({"model": name}),
                              headers={"Content-Type": "application/json"})
                data = json.loads(probe.getresponse().read(2 * 1024 * 1024))
                if "vision" in data.get("capabilities", []) and not data.get("remote_model") and not data.get("remote_host"):
                    names.append(name)
            except (OSError, HTTPException, ValueError, AttributeError):
                continue
            finally:
                probe.close()
        return names
    except (OSError, HTTPException, ValueError, AttributeError, TypeError):
        return []
    finally:
        client.close()


def catalog():
    parsers_by_name, descriptions = parsers()
    operations = []
    vision = local_vision_models()
    for group, commands in GROUPS.items():
        for op, label in commands.items():
            parser = parsers_by_name[op]
            specs = [field for action in parser._actions if (field := field_spec(op, action))]
            for spec in specs:
                if spec["name"] == "protect" and op != "studio":
                    spec["help"] = "上传与原图同尺寸的黑白保护区。"
                if spec["name"] in ("local_vision", "verifier"):
                    if vision:
                        spec.update(type="choice", choices=vision)
                    else:
                        spec["help"] = "本机尚未检测到可用的 Ollama 视觉模型。"
            choices = [{"fields": [a.dest for a in pool._group_actions], "required": pool.required}
                       for pool in parser._mutually_exclusive_groups]
            if any(spec["name"] == "protect_job" for spec in specs):
                choices.append({"fields": ["protect", "protect_job"], "required": False})
            needs = MODEL_FILES if op in ILLUSTRATION else ["depth", "parts"] if op == "studio" else []
            missing = [name + ".onnx" for name in needs if not (MODELS / (name + ".onnx")).is_file()]
            reason = "缺少本机权重 " + "、".join(missing) if missing else ""
            if op in ("semantic-vote", "scene-profile") and not vision:
                reason = "需要已启动的本机 Ollama 服务和一个已安装的视觉模型。"
            operations.append({"id": op, "label": label, "group": group, "description": descriptions[op],
                               "ready": not reason, "reason": reason,
                               "fields": specs, "exclusive": choices})
    return {"version": "codex-v26", "ready": True, "reason": "", "operations": operations}


def previous_artifact(jobs, value, field):
    if not isinstance(value, dict) or not isinstance(value.get("jobId"), str) or not JOB_ID.fullmatch(value["jobId"]):
        raise ValueError("请选择上一步的任务。")
    base = jobs / value["jobId"]
    if not (base / "manifest.json").is_file() or base.is_symlink() or (base / "manifest.json").is_symlink():
        raise ValueError("前序任务不存在，请重新选择。")
    manifest = json.loads((base / "manifest.json").read_bytes())
    if field.get("accepts") and manifest["operation"] not in field["accepts"]:
        raise ValueError("前序任务的类型与当前操作不匹配。")
    root = base / "output"
    if field["type"] == "job":
        name = value.get("folder") or ""
        if name not in ["", *manifest["folders"]]:
            raise ValueError("请选择前序任务提供的目录。")
    else:
        name = value.get("file")
        if name not in {item["name"] for item in manifest["files"] if item["name"].endswith(".json")}:
            raise ValueError("请选择前序任务提供的 JSON 文件。")
    path = root / name
    if not path.resolve().is_relative_to(root.resolve()) or not path.exists() or root.is_symlink():
        raise ValueError("前序任务的资料已失效。")
    return path


def materialize_image(value, path, mask):
    url = value.get("dataUrl") if isinstance(value, dict) else None
    if not isinstance(url, str):
        raise ValueError("请选择内嵌位图。")
    head, _, payload = url.partition(",")
    match = re.fullmatch("data:image/(png|jpeg|webp);base64", head, re.IGNORECASE)
    if not match or not payload or len(payload) > (MAX_IMAGE_BYTES + 2) // 3 * 4:
        raise ValueError("源图必须为 20 MiB 内的 PNG、JPEG 或 WebP。")
    raw = base64.b64decode(payload, validate=True)
    if len(raw) > MAX_IMAGE_BYTES:
        raise ValueError("单张源图超过 20 MiB。")
    path = path.with_suffix("." + match[1].lower())
    path.write_bytes(raw)
    with Image.open(path, formats=[match[1].upper()]) as im:
        if im.width * im.height > 16_000_000 or max(im.size) > 4096 or getattr(im, "n_frames", 1) != 1:
            raise ValueError("请使用单边最多 4096 像素、总像素不超过 1600 万的静态图。")
        if mask and (im.format != "PNG" or im.mode not in ("L", "1")):
            raise ValueError("蒙版应为原尺寸灰度 PNG。")
        im.verify()
    return path


def checked_json(item):
    if isinstance(item, dict):
        for k, v in item.items():
            checked_json(k)
            checked_json(v)
    elif isinstance(item, list):
        for value in item:
            checked_json(value)
    elif isinstance(item, str):
        if ("\0" in item or "\\" in item or item.startswith(("/", "~")) or ".." in item.split("/")
                or re.match(r"^[A-Za-z]:", item)):
            raise ValueError("观察 JSON 中不能包含本机文件路径。")
    elif isinstance(item, float) and not math.isfinite(item):
        raise ValueError("观察 JSON 包含无效数字。")


def scalar(action, item):
    if action.type in (int, float):
        if type(item) not in (str, int, float) or len(str(item)) > 32:
            raise ValueError("数值参数不正确。")
        if action.type is int and type(item) is float and not item.is_integer():
            raise ValueError("请输入整数。")
        number = action.type(item)
        if not math.isfinite(number) or abs(number) > 1_000_000:
            raise ValueError("数值参数超出范围。")
        if action.dest in ("count", "colors") and not 2 <= number <= 256:
            raise ValueError("限色色数请使用 2 到 256 之间的整数。")
        if action.dest == "radius" and not 1 <= number <= 64:
            raise ValueError("滤镜半径请使用 1 到 64 之间的整数。")
        if action.dest in ("amount", "inner_line", "denoise_amount", "tone_strength", "detail"):
            if not 0 <= number <= 1:
                raise ValueError("强度和幅度请使用 0 到 1 之间的数字。")
        return number
    if not isinstance(item, str) or len(item) > 4096 or "\0" in item:
        raise ValueError("无效的文字参数。")
    return item


def decode(item, field, action, tmp, jobs, sequence):
    kind, name = field["type"], field["name"]
    path = tmp / f"{name}-{sequence}"
    if kind in ("image", "mask"):
        return materialize_image(item, path, kind == "mask")
    if kind == "job":
        return previous_artifact(jobs, item, field)
    if kind == "json":
        if isinstance(item, dict) and "json" in item:
            if not isinstance(item["json"], (dict, list)):
                raise ValueError("请选择 JSON 对象或数组。")
            checked_json(item["json"])
            raw = json.dumps(item["json"], ensure_ascii=False, allow_nan=False).encode()
            if len(raw) > 8 * 1024 * 1024:
                raise ValueError("单份 JSON 不能超过 8 MiB。")
            target = path.with_suffix(".json")
            target.write_bytes(raw)
            return target
        return previous_artifact(jobs, item, field)
    if kind == "bool":
        if type(item) is not bool:
            raise ValueError("复选项需要布尔值。")
        if name == "clothing_models":
            return MODELS if item else None
        return item
    if kind in ("tuple", "list"):
        if not isinstance(item, list) or not 1 <= len(item) <= 16 or len(item) != field.get("count", len(item)):
            raise ValueError("请核对坐标或数值列表的长度。")
        return [scalar(action, value) for value in item]
    parsed = scalar(action, item)
    if kind == "choice" and parsed not in field["choices"]:
        raise ValueError("参数不在可选范围内。")
    return parsed


def arguments(op, values, tmp, job):
    commands, _ = parsers()
    if op not in commands or not isinstance(values, dict):
        raise ValueError("无效的操作或参数。")
    parser = commands[op]
    options = {}
    known = set()
    for action in parser._actions:
        spec = field_spec(op, action)
        name = action.dest
        if not spec:
            if name == "output":
                options[name] = job / "output"
                if op in FILE_OUTPUTS:
                    options[name].mkdir()
                    options[name] /= FILE_OUTPUTS[op]
            elif name == "models":
                options[name] = MODELS
            elif name == "studio":
                options[name] = True
            elif name != "help":
                options[name] = action.default
            continue
        key = spec["name"]
        known.add(key)
        value = values.get(key)
        if value is None or value == "" or value == []:
            if spec["required"]:
                raise ValueError("请提供" + spec["label"] + "。")
            options[name] = action.default
            continue
        if spec.get("multiple"):
            if not isinstance(value, list) or len(value) > 32:
                raise ValueError("请核对重复参数，最多 32 项。")
            options[name] = [decode(v, spec, action, tmp, job.parent, i) for i, v in enumerate(value)]
        else:
            options[name] = decode(value, spec, action, tmp, job.parent, 0)
    if values.keys() - known:
        raise ValueError("任务包含未知参数。")
    if options.get("protect_job") is not None:
        if options.get("protect") is not None:
            raise ValueError("请选择保护蒙版或上一轮保护记录中的一项。")
        options["protect"] = options["protect_job"]
    if options.get("batch_images"):
        batch = tmp / "batch"
        batch.mkdir()
        for index, picture in enumerate([options["source"], *options["batch_images"]], 1):
            picture.rename(batch / f"image-{index:03d}{picture.suffix}")
        options["source"] = batch
    if options.get("strength") is not None:
        limit = 1.18 if op in ("transfer", "refit") else 1
        if not 0 <= options["strength"] <= limit:
            raise ValueError(f"强度请使用 0 到 {limit} 之间的数字。")
    for pool in parser._mutually_exclusive_groups:
        chosen = [a for a in pool._group_actions if options[a.dest] is not False and options[a.dest] not in (None, "", [])]
        if len(chosen) > 1 or pool.required and not chosen:
            raise ValueError("请在以下选项中选择一项：" + "、".join(LABELS.get(a.dest, a.dest) for a in pool._group_actions))
    return argparse.Namespace(command=op, **options)


def execute(op, args):
    if op == "redraw":
        import redraw

        params = vars(args).copy()
        params["inner_line_strength"] = params.pop("inner_line")
        for key in ("command", "input", "output", "passes"):
            del params[key]
        for key in ("auto_skin_ridges", "protect_repeated_print", "protect_metal_links"):
            params[key] = {"auto": None, "on": True, "off": False}[params[key]]
        if args.denoise != "off":
            denoise_python = HERE / ".upscale-venv" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
            if denoise_python.is_file():
                params["denoise_python"] = str(denoise_python)
            params["denoise_models"] = str(MODELS.parent)
        source = args.input
        for index in range(1, args.passes + 1):
            target = args.output / f"pass-{index}" if args.passes > 1 else args.output
            redraw.run(str(source), str(target), **params)
            source = target / "result.png"
        return None
    if op == "studio":
        run_daily.run_args(args)
        return None
    if op == "repair":
        cli = argparse.ArgumentParser()
        run_daily.arguments(cli)
        command = [str(args.character), str(args.output), "--studio", "--colour-only", "--models", str(MODELS)]
        if args.study_only:
            command.append("--study-only")
        if args.ora:
            command.append("--ora")
        run_daily.run_args(cli.parse_args(command))
        return None
    return character.run(args)


def main():
    if sys.argv[1:] == ["--catalog"]:
        print(json.dumps(catalog(), ensure_ascii=False))
        return
    request, job = map(Path, sys.argv[1:])
    body = json.loads(request.read_bytes())
    if not isinstance(body, dict) or not isinstance(body.get("operation"), str):
        raise ValueError("请选择精修操作。")
    op = body["operation"]
    if not any(op in group for group in GROUPS.values()):
        raise ValueError("不支持该精修操作。")
    args = arguments(op, body.get("inputs"), request.parent, job)
    with contextlib.redirect_stdout(sys.stderr):
        result = execute(op, args)
    output = job / "output"
    if not output.is_dir():
        output.mkdir()
        (output / "verification.json").write_text(
            json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    if not any(output.iterdir()):
        raise RuntimeError("操作没有生成可用的文件。")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, KeyError, OSError, RuntimeError, OverflowError, RecursionError) as exc:
        print(str(exc)[:600], file=sys.stderr)
        raise SystemExit(2)
