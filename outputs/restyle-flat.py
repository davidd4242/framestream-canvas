#!/usr/bin/env python3
"""Make a flat design on a single, direction-normalized pixel grid."""
import base64
from io import BytesIO
import json
from math import isfinite
from pathlib import Path
import re
import struct
import sys

try:
    import cv2
    import numpy as np
    from PIL import Image
except (ImportError, OSError):
    if __name__ == "__main__":
        sys.exit(69)
    raise

SIDE_LIMIT = 4096
PIXEL_LIMIT = 8_294_400
SIGNATURE = b"\x89PNG\r\n\x1a\n"
IDENTIFIER = re.compile(r"[A-Za-z0-9_-]{1,64}")
COLOR = re.compile(r"#[0-9a-fA-F]{6}")
TEXTILES = {"sleeve", "sock", "cloth", "skirt", "torso", "arm", "leg", "shoe", "foot"}
COLORED = TEXTILES | {"accessory", "hair", "tail", "headwear"}
cv2.setNumThreads(1)


class FlatError(ValueError):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code


def invalid(message):
    return FlatError(400, "invalid-field", message)


def invalid_grid(message):
    return FlatError(422, "invalid-grid", message)


def size(width, height):
    if type(width) is not int or type(height) is not int or min(width, height) < 1:
        raise invalid("图像宽高必须为正整数。")
    if max(width, height) > SIDE_LIMIT or width * height > PIXEL_LIMIT:
        raise FlatError(413, "pixel-limit", "请先制作等比工作副本，长边最多 4096 像素，总计最多 829 万像素。")
    return width, height


def decode_png(value, dimensions, name, gray=False):
    if not isinstance(value, str) or not value.startswith("data:image/png;base64,"):
        raise invalid(name + "须为内嵌 PNG。")
    try:
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
    except ValueError:
        raise invalid(name + "的 Base64 无效。") from None
    if len(raw) < 33 or raw[:8] != SIGNATURE or raw[8:16] != b"\0\0\0\rIHDR":
        raise invalid_grid("无法读取" + name + "的 PNG 网格。")
    width, height, depth, kind = struct.unpack_from(">IIBB", raw, 16)
    if size(width, height) != dimensions or (gray and (depth != 8 or kind != 0)):
        raise invalid_grid(name + "须与源图同尺寸，标签须为 8 位灰度。")
    try:
        with Image.open(BytesIO(raw), formats=["PNG"]) as image:
            if image.is_animated or image.getexif().get(274, 1) != 1 or (gray and "transparency" in image.info):
                raise invalid_grid(name + "须为方向归一的单帧不透明标签或位图。")
            return np.asarray(image if gray else image.convert("RGB")).copy()
    except (OSError, SyntaxError, Image.DecompressionBombError):
        raise invalid_grid("无法解码" + name + "的 PNG 数据。") from None


def png_url(pixels):
    output = BytesIO()
    Image.fromarray(pixels).save(output, format="PNG", compress_level=4)
    return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii")


def table(values, name):
    if not isinstance(values, list) or len(values) > 254:
        raise invalid(name + "最多可声明 254 项。")
    entries, indices = {}, set()
    for item in values:
        if not isinstance(item, dict):
            raise invalid(name + "条目必须是对象。")
        key, index = item.get("id"), item.get("index")
        if (not isinstance(key, str) or not IDENTIFIER.fullmatch(key) or key in entries
                or type(index) is not int or not 1 <= index <= 254 or index in indices):
            raise invalid(name + "须使用唯一 ID 和 1–254 的唯一索引。")
        entries[key] = item
        indices.add(index)
    return entries


def normalize(data):
    if not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] != 1:
        raise invalid("请使用版本 1 的平涂任务。")
    source = data.get("source")
    if not isinstance(source, dict):
        raise invalid("请提供已应用比例的源图。")
    dimensions = size(source.get("width"), source.get("height"))
    parts = table(data.get("parts"), "部位表")
    for part in parts.values():
        if not isinstance(part.get("kind"), str) or not isinstance(part.get("name"), str) or not part["name"].strip():
            raise invalid("每个部位须指定类型和名称。")
    materials = table(data.get("materials", []), "材质表")
    for material in materials.values():
        color = material.get("color")
        part_id = material.get("partId")
        if (not isinstance(part_id, str) or part_id not in parts or type(material.get("locked", False)) is not bool
                or (color not in (None, "") and (not isinstance(color, str) or not COLOR.fullmatch(color)))):
            raise invalid("材质须指定已声明的部位，颜色须为六位十六进制。")
    options = data.get("options", {})
    if not isinstance(options, dict) or options.get("background", "white") != "white":
        raise invalid("平涂背景只支持白色。")
    stroke = options.get("strokePx", 2)
    if type(stroke) is not int or not 0 <= stroke <= 12:
        raise invalid("描边须在 0–12 像素之间。")
    gradients = data.get("gradients", [])
    if not isinstance(gradients, list) or len(gradients) > len(parts):
        raise invalid("每个部位最多指定一组三档色阶。")
    gradient_by_part = {}
    for gradient in gradients:
        part_id = gradient.get("partId") if isinstance(gradient, dict) else None
        if not isinstance(part_id, str) or part_id not in parts or part_id in gradient_by_part:
            raise invalid("色阶须属于同一个已声明部位。")
        ends = [gradient.get("from"), gradient.get("to")]
        ids = gradient.get("materialIds")
        if (any(not isinstance(point, list) or len(point) != 2 or any(
                type(v) not in (int, float) or not 0 <= v <= 1 or not isfinite(v) for v in point) for point in ends)
                or ends[0] == ends[1] or not isinstance(ids, list) or len(ids) != 3
                or any(not isinstance(key, str) or materials.get(key, {}).get("partId") != part_id for key in ids)
                or len(set(ids)) != 3):
            raise invalid("色阶须指定两个不同的归一化端点和同部位三个不同材质。")
        gradient_by_part[part_id] = ends, ids
    return source, dimensions, parts, materials, stroke, gradient_by_part


def representative(rgb):
    return "#" + "".join(f"{value:02x}" for value in np.rint(np.median(rgb, axis=0)).astype(np.uint8))


def clean_islands(categories, domain):
    """Replace tiny swatches only with neighboring swatches within the same part."""
    cleaned = categories.copy()
    for value in np.unique(categories[domain]):
        mask = np.uint8(domain & (categories == value))
        count, components, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
        if count <= 1:
            continue
        tiny = stats[:, cv2.CC_STAT_AREA] < max(3, min(16, int(domain.sum()) // 600))
        tiny[0] = False
        discard = tiny[components]
        keep = domain & ~discard
        if not discard.any() or not keep.any():
            continue
        _, nearest = cv2.distanceTransformWithLabels(np.uint8(~keep), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
        colors = np.zeros(int(nearest.max()) + 1, np.uint8)
        colors[nearest[keep]] = categories[keep]
        cleaned[discard] = colors[nearest[discard]]
    return cleaned


def categories_for(rgb, domain, kind):
    categories = np.zeros(domain.shape, dtype=np.uint8)
    if kind not in COLORED:
        return categories
    channels = rgb.astype(np.int16)
    low, high = channels.min(axis=2), channels.max(axis=2)
    chroma = high - low
    hue = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)[:, :, 0].astype(np.int16)
    # A hue class is promoted only when it is a coherent secondary color.
    hue_bins = (hue + 8) // 15 % 12
    saturated = domain & (chroma >= 52) & (high >= 80)
    count = np.bincount(hue_bins[saturated], minlength=12)
    dominant = int(count.argmax())
    hue_distance = np.minimum(abs(hue_bins-dominant), 12-abs(hue_bins-dominant))
    if saturated.sum() >= domain.sum() * 0.48:
        saturated &= hue_distance >= 2
    categories[saturated] = 2 + hue_bins[saturated]
    categories[domain & (low >= 218) & (chroma <= 30)] = 1
    return clean_islands(categories, domain)


def flatten(data):
    source, (width, height), parts, materials, stroke, gradients = normalize(data)
    rgb = decode_png(source["dataUrl"] if "dataUrl" in source else None, (width, height), "源图")
    part_labels = decode_png(data.get("partLabels"), (width, height), "部位标签", True)
    silhouette = decode_png(data.get("silhouette"), (width, height), "角色轮廓", True)
    foreground = silhouette != 0
    if ((silhouette != 0) & (silhouette != 255)).any() or (part_labels[~foreground] != 0).any():
        raise invalid_grid("轮廓只接受 0 和 255，轮廓外不能有部位标签。")
    if set(np.unique(part_labels)) - {0} - {part["index"] for part in parts.values()}:
        raise invalid_grid("部位标签包含未声明的索引。")
    output_labels = np.zeros(part_labels.shape, dtype=np.uint8)
    overrides = None
    if data.get("regionOverrides") is not None:
        overrides = decode_png(data["regionOverrides"], (width, height), "人工材质标签", True)
        declared = np.zeros(256, dtype=np.uint8)
        for material in materials.values():
            declared[material["index"]] = parts[material["partId"]]["index"]
        active = overrides > 0
        if (declared[overrides[active]] == 0).any() or (declared[overrides[active]] != part_labels[active]).any():
            raise invalid_grid("人工材质标签包含未声明的索引或越出所属部位。")
    palette = {key: {field: value[field] for field in ("id", "index", "partId")} |
               {"locked": value.get("locked", False), "color": (value.get("color") or "").lower()}
               for key, value in materials.items()}
    available = iter(sorted(set(range(1, 255)) - {entry["index"] for entry in palette.values()}))
    warnings = []
    unassigned = foreground & (part_labels == 0)
    if unassigned.any():
        warnings.append({"code": "unassigned-foreground", "partId": None, "pixels": int(unassigned.sum())})
    limited = False
    rendered = np.full_like(rgb, 255)
    rendered[unassigned] = rgb[unassigned]
    for part_id, part in parts.items():
        ys, xs = np.where(part_labels == part["index"])
        if not ys.size:
            continue
        region = np.s_[ys.min():ys.max()+1, xs.min():xs.max()+1]
        domain = part_labels[region] == part["index"]
        colors = rgb[region]
        local = output_labels[region]
        region_colors = rendered[region]
        kind = part["kind"]
        default_color = representative(colors[domain])
        region_colors[domain] = [int(default_color[i:i+2], 16) for i in (1, 3, 5)]
        if kind not in COLORED and kind not in {"face", "skin"}:
            warnings.append({"code": "part-needs-review", "partId": part_id, "pixels": int(ys.size)})
        if part_id in gradients:
            ((ax, ay), (bx, by)), keys = gradients[part_id]
            dx, dy = (bx-ax)*width, (by-ay)*height
            rows, cols = np.ogrid[region]
            projection = ((cols-ax*width)*dx+(rows-ay*height)*dy)/(dx*dx+dy*dy)
            classes = np.clip(np.floor(projection*3), 0, 2).astype(np.uint8)
            for index, key in enumerate(keys):
                local[domain & (classes == index)] = palette[key]["index"]
        else:
            classes = categories_for(colors, domain, kind)
            for index in np.unique(classes[domain]):
                suffix = "base" if index == 0 else "light" if index == 1 else f"accent-{index-2}"
                key = (part_id[:43] + "-" + suffix) if len(part_id) <= 43 else part_id[:34] + "-" + str(part["index"]) + "-" + suffix
                entry = palette.get(key)
                if entry is not None and entry["partId"] != part_id:
                    entry = None
                    key = "auto-" + str(part["index"]) + "-" + suffix
                    while key in palette:
                        key += "_"
                if entry is None:
                    slot = next(available, None)
                    if slot is None:
                        limited = True
                        continue
                    entry = palette[key] = {"id": key, "index": slot, "partId": part_id, "color": "", "locked": False}
                local[domain & (classes == index)] = entry["index"]
    if limited:
        warnings.append({"code": "material-limit", "partId": None, "pixels": int((foreground & (output_labels == 0)).sum())})
    if overrides is not None:
        apply = overrides > 0
        output_labels[apply] = overrides[apply]
    # Build the color map in one pass instead of rescanning the image once per material.
    selected = output_labels > 0
    all_colors = np.zeros((256, 3), dtype=np.uint8)
    locked = np.zeros(256, dtype=bool)
    coords = np.flatnonzero(selected)
    ordered = coords[np.argsort(output_labels.flat[coords], kind="stable")]
    counts = np.bincount(output_labels.flat[ordered], minlength=256)
    ends = np.cumsum(counts)
    for material in palette.values():
        index = material["index"]
        if not material["color"]:
            group = ordered[ends[index-1]:ends[index]]
            material["color"] = representative(rgb.reshape(-1, 3)[group]) if group.size else "#ffffff"
        all_colors[index] = [int(material["color"][i:i+2], 16) for i in (1, 3, 5)]
        locked[index] = material["locked"]
    rendered[selected] = all_colors[output_labels[selected]]
    if stroke and foreground.any():
        # A line follows actual visible coverage. Small locked details keep their full color.
        mask = np.uint8(foreground)
        inner = cv2.erode(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*stroke+1, 2*stroke+1)),
                          borderType=cv2.BORDER_CONSTANT, borderValue=0)
        edge = foreground & ~inner.astype(bool) & ~locked[output_labels]
        rendered[edge] = np.rint(rendered[edge]*0.75).astype(np.uint8)
    return {"version": 1, "image": {"dataUrl": png_url(rendered), "width": width, "height": height},
            "materialLabels": png_url(output_labels), "palette": list(palette.values()), "warnings": warnings}


def main(request, output):
    try:
        try:
            data = json.loads(request.read_bytes())
        except (ValueError, RecursionError):
            raise invalid("请从画布提交有效的平涂 JSON。") from None
        result, status = flatten(data), 200
    except FlatError as error:
        result, status = {"error": str(error), "code": error.code}, error.status
    output.write_text(json.dumps({"status": status, "result": result}, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
