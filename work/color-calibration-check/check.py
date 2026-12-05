import base64
import importlib.util
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory
from unittest.mock import patch
import zlib

source = Path(__file__).resolve().parents[2] / "outputs" / "preview-canvas.py"
spec = importlib.util.spec_from_file_location("preview_canvas_colors", source)
canvas = importlib.util.module_from_spec(spec)
spec.loader.exec_module(canvas)
ffmpeg = canvas.find_ffmpeg()


def png(width, height, pixel_at, depth=8):
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    rows = []
    for y in range(height):
        channels = [channel for x in range(width) for channel in pixel_at(x, y)]
        data = bytes(channels) if depth == 8 else struct.pack(f">{len(channels)}H", *channels)
        rows.append(b"\0" + data)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, depth, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b""))


def reference(role, data, name="sample.png"):
    return {"name": name, "role": role, "dataUrl": "data:image/png;base64," + base64.b64encode(data).decode()}


def run(directory, references, processing=..., background="transparent", prompt="画一个角色"):
    payload = {
        "prompt": prompt, "output": {"width": 96, "height": 96, "format": "png", "background": background},
        "references": references,
    }
    if processing is not ...:
        payload["processing"] = processing
    return canvas.generation_input(payload, directory)


def decode(path, depth=8):
    fmt = "rgba" if depth == 8 else "rgba64be"
    process = subprocess.run(
        [ffmpeg, "-v", "error", "-i", str(path), "-vf", f"format={fmt}", "-frames:v", "1",
         "-c:v", "rawvideo", "-threads", "1", "-f", "rawvideo", "pipe:1"],
        check=True, capture_output=True,
    )
    channels = list(process.stdout) if depth == 8 else struct.unpack(f">{len(process.stdout) // 2}H", process.stdout)
    return list(zip(*[iter(channels)] * 4))


def split_rgba(x, y):
    if x < 12 or x >= 84 or y < 12 or y >= 84:
        return 255, 0, 0, 0
    if x < 36:
        return 0, 255, 0, 255
    if x < 60:
        return 255, 0, 255, 255
    return 40, 180, 50, 143


colored = png(96, 96, split_rgba)
motion = png(96, 96, lambda x, y: (38, 70, 222, 255))
white_background = png(
    96, 96,
    lambda x, y: ((249, 249, 249, 255) if x < 20 or x >= 76 or y < 20 or y >= 76
                  else ((90, 52, 18, 255) if x < 47 else (189, 144, 81, 255))),
)
dark = png(96, 96, lambda x, y: (24 + x, 16 + x, 12 + x, 128 + x))
references = [reference("角色参考", colored), reference("动作参考", motion), reference("画风参考", white_background)]
settings = {"colorCorrection": True, "saturation": 0, "brightness": 0, "contrast": 0}

with TemporaryDirectory() as temp:
    root = Path(temp)
    for processing in (..., None, {"colorCorrection": False, "saturation": -100}):
        generation = run(root, references, processing)
        assert len(generation) == 6 and "参考色板" not in generation[0]
        assert type(generation[0]) is str
        assert [Path(path).read_bytes() for path in generation[3]] == [colored, motion, white_background]
    prompt, width, height, paths, kind, background = run(root, references, settings)
    assert (width, height, kind, background) == (96, 96, "png", "transparent")
    assert all(value in prompt for value in ("#00FF00", "#FF00FF", "参考图 1（角色参考）", "参考图 3（画风参考）"))
    assert "#FF0000" not in prompt and "#F9F9F9" not in prompt
    assert "#2646DE" not in prompt and Path(paths[1]).read_bytes() == motion
    assert Path(root / "reference-1.png").read_bytes() == colored
    model_prompt, key = canvas.transparent_background_prompt(prompt)
    assert key not in ("00ff00", "ff00ff") and "#" + key.upper() in model_prompt
    matte = tuple(bytes.fromhex(key))
    generated = root / "synthetic.png"
    generated.write_bytes(png(96, 96, lambda x, y: (*matte, 255) if split_rgba(x, y)[3] == 0 else (*split_rgba(x, y)[:3], 255)))
    result, mime = canvas.format_generated_image(generated, 96, 96, "png", "transparent", key)
    result_pixels = decode(result)
    assert mime == "image/png" and result_pixels[0][3] == 0
    assert result_pixels[25 * 96 + 24] == (0, 255, 0, 255)
    assert result_pixels[25 * 96 + 45] == (255, 0, 255, 255)
    for slider, direction in (("saturation", -100), ("brightness", 40), ("contrast", -75)):
        adjusted = run(root, [references[0]], {**settings, slider: direction})
        adjusted_path = Path(adjusted[3][0])
        assert adjusted_path.name.endswith("-colors.png"), (slider, adjusted_path)
        old_pixels = decode(root / "reference-1.png")
        new_pixels = decode(adjusted_path)
        assert [pixel[3] for pixel in old_pixels] == [pixel[3] for pixel in new_pixels], slider
        old_sample = old_pixels[20 * 96 + 65]
        sample = new_pixels[20 * 96 + 65]
        if slider == "saturation":
            assert len(set(sample[:3])) == 1, sample
        elif slider == "brightness":
            assert all(n > o for o, n in zip(old_sample[:3], sample[:3])), sample
        else:
            assert max(sample[:3]) - min(sample[:3]) < max(old_sample[:3]) - min(old_sample[:3]), sample
    auto = run(root, [reference("角色参考", dark)], settings)
    auto_path = Path(auto[3][0])
    assert auto_path.name.endswith("-colors.png")
    assert sum(decode(auto_path)[64][:3]) > sum(decode(root / "reference-1.png")[64][:3])
    alpha16 = png(96, 96, lambda x, y: (11234, 38901, 4567, 8009 + x * 387), depth=16)
    high_depth = run(root, [reference("角色参考", alpha16)], {**settings, "saturation": 35, "brightness": 25})
    high_path = Path(high_depth[3][0])
    assert high_path.name.endswith("-colors.png")
    assert high_path.read_bytes()[24] == 16
    assert [pixel[3] for pixel in decode(high_path, 16)] == [pixel[3] for pixel in decode(root / "reference-1.png", 16)]
    fallback = run(root, [references[1], reference("构图参考", white_background)], settings)
    assert "参考图 1（主参考）" in fallback[0] and "参考图 2（主参考）" not in fallback[0]
    standalone = run(root, [], {**settings, "brightness": -45})
    assert "亮度 -45" in standalone[0] and standalone[3] == []
    with patch.object(canvas, "find_ffmpeg", return_value=None):
        failed = run(root, [references[0]], {**settings, "brightness": 25})
        assert Path(failed[3][0]).read_bytes() == colored and "亮度 +25" in failed[0]
    with patch.object(canvas, "reference_color_pixels", side_effect=canvas.MediaError(504, "test")):
        timeout = run(root, [references[0]], settings)
        assert Path(timeout[3][0]).read_bytes() == colored and "参考色板" not in timeout[0]
    assert canvas.transparent_background_prompt("green fox")[1] == "ff00ff"
    assert canvas.transparent_background_prompt("red fox")[1] == "00ff00"
print("color calibration, alpha, reference roles, fallback, and chroma key checks passed")
