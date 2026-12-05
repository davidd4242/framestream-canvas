import json
import runpy
import struct
import subprocess
import zlib
from pathlib import Path
from http.server import ThreadingHTTPServer
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen


WORK = Path(__file__).parent
CONFIG = runpy.run_path(str(WORK.parent / "outputs" / "preview-canvas.py"))
DENOISE = CONFIG["denoise_generated_image"]
FFMPEG = CONFIG["find_ffmpeg"]()


def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def png(path, width, height, pixel, channels=4, depth=8):
    pack_pixel = bytes if depth == 8 else lambda values: struct.pack(">" + "H" * channels, *values)
    rows = b"".join(b"\0" + b"".join(pack_pixel(pixel(x, y)) for x in range(width)) for y in range(height))
    header = struct.pack(">IIBBBBB", width, height, depth, 6 if channels == 4 else 2, 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header) + png_chunk(b"IDAT", zlib.compress(rows)) + png_chunk(b"IEND", b""))


def decode(path, pixel_format):
    return subprocess.check_output([FFMPEG, "-nostdin", "-loglevel", "error", "-i", str(path), "-frames:v", "1", "-pix_fmt", pixel_format, "-f", "rawvideo", "pipe:1"])


def fixture(x, y):
    noise = (0, 10, 0, -10)[(x + (y // 3) % 4) % 4] + (0, 5, 0, -5)[y % 4]
    level = 118 if x < 36 else 202
    if x < 9 or y < 9:
        alpha = 0 if x < 5 or y < 5 else (15, 96, 254, 128)[(x + y) % 4]
        return 0, 255, 40, alpha
    return level + noise, level + noise - 12, level + noise + 2, 255


def check_alpha(directory):
    width, height = 73, 59
    for depth, pixfmt, stride in ((8, "rgba", 4), (16, "rgba64be", 8)):
        src = directory / f"microtexture-{depth}.png"
        pixel = fixture if depth == 8 else lambda x, y: tuple(value * 257 - (x % 13 if 0 < value < 255 else 0) for value in fixture(x, y))
        png(src, width, height, pixel, depth=depth)
        output = DENOISE(src, width, height, "image/png")
        before = decode(src, pixfmt)
        after = decode(output, pixfmt)
        assert len(before) == len(after) == width * height * stride
        assert all(before[i + 3 * stride // 4:i + stride] == after[i + 3 * stride // 4:i + stride] for i in range(0, len(before), stride)), depth
        deviations = [[], []]
        for y in range(height):
            for x in range(width):
                i = (y * width + x) * stride
                if x < 11 or y < 11 or 34 <= x <= 37:
                    assert before[i:i + stride] == after[i:i + stride], (depth, x, y, before[i:i + stride], after[i:i + stride])
                elif 15 <= x <= 31 and 13 <= y <= 53:
                    for values, pixels in zip(deviations, (before, after)):
                        values.append(abs(pixels[i] - 118))
        energy_before, energy_after = (sum(values) / len(values) for values in deviations)
        assert energy_after < energy_before * 0.57, (depth, energy_before, energy_after)
        print(f"{depth}-bit texture mean absolute deviation {energy_before:.2f} → {energy_after:.2f}; edges, transparent RGB, and alpha exact")


def check_formats(directory):
    src = directory / "opaque.png"
    png(src, 73, 59, lambda x, y: fixture(x + 9, y + 9)[:3], channels=3)
    output = DENOISE(src, 73, 59, "image/png")
    assert output.read_bytes()[25] == 2
    for mime in ("jpeg", "webp"):
        raster = directory / f"input.{mime}"
        subprocess.run([FFMPEG, "-nostdin", "-loglevel", "error", "-i", str(src), "-frames:v", "1", "-update", "1", str(raster)], check=True)
        output = DENOISE(raster, 73, 59, "image/" + mime)
        assert output.suffix == f".{mime}"
        assert len(decode(output, "rgb24")) == 73 * 59 * 3
    same = DENOISE(src, 1, 1, "image/png")
    assert same == src
    same = DENOISE(src, 73, 59, "image/svg+xml")
    assert same == src
    palette = directory / "indexed.png"
    header = struct.pack(">IIBBBBB", 30, 30, 8, 3, 0, 0, 0)
    data = zlib.compress((b"\0" + b"\0\1\2" * 10) * 30)
    palette.write_bytes(b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header) + png_chunk(b"PLTE", bytes((255, 0, 1, 0, 255, 2, 1, 3, 255))) + png_chunk(b"tRNS", bytes((0, 252))) + png_chunk(b"IDAT", data) + png_chunk(b"IEND", b""))
    result = DENOISE(palette, 30, 30, "image/png")
    assert result.read_bytes()[25] == 6 and decode(result, "rgba") == decode(palette, "rgba")
    print("MIME, opaque RGB PNG, indexed transparency, minimum dimensions, and SVG bypass verified")


def check_route(directory):
    sample = directory / "route.png"
    png(sample, 73, 59, fixture)
    initial = sample.read_bytes()
    calls = []
    handler = CONFIG["Preview"]
    config = handler.do_POST.__globals__

    def fake_raster(output, *args):
        calls.append("raster")
        source = output / "generated.png"
        source.write_bytes(initial)
        return source

    def fake_vector(output, *args):
        calls.append("vector")
        source = output / "generated.svg"
        source.write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
        return source

    modified = {"CACHE": directory, "request_model_image": fake_raster, "request_vector_image": fake_vector}
    previous = {key: config[key] for key in modified}
    config.update(modified)
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"

    def post(body):
        request = Request(origin + "/generate", data=json.dumps(body).encode(), headers={"Origin": origin, "Content-Type": "application/json"})
        for i in range(10):
            try:
                with urlopen(request, timeout=10) as response:
                    return response.status, response.headers.get_content_type(), response.read()
            except HTTPError as error:
                if error.status != 429 or i == 9:
                    return error.status, error.headers.get_content_type(), error.read()
                sleep(0.02)

    try:
        base = {"prompt": "render image", "output": {"width": 73, "height": 59}}
        assert post(base) == (200, "image/png", initial)
        disabled = post(base | {"processing": {"denoise": False}})
        assert disabled == (200, "image/png", initial), (disabled[0], disabled[1], disabled[2][:200])
        status, content_type, body = post(base | {"processing": {"denoise": True}})
        assert status == 200 and content_type == "image/png" and body != initial, (status, body[:200])
        assert post(base | {"processing": {"denoise": "true"}})[0] == 400
        vector = base | {"output": base["output"] | {"format": "svg"}, "processing": {"denoise": True}}
        assert post(vector) == (200, "image/svg+xml", b'<svg xmlns="http://www.w3.org/2000/svg"/>')
        assert calls == ["raster", "raster", "raster", "vector"], calls
    finally:
        server.shutdown()
        server.server_close()
        config.update(previous)
    print("POST verifies missing, disabled, enabled, and invalid denoise plus SVG bypass")


def check_4k(directory):
    src = directory / "transparent-4k.png"
    subprocess.run([FFMPEG, "-nostdin", "-loglevel", "error", "-i", str(WORK / "qa-portrait.png"),
                    "-vf", "scale=4000:4000,format=rgba", "-frames:v", "1", "-threads", "2", "-update", "1", str(src)], check=True)
    start = monotonic()
    target = DENOISE(src, 4000, 4000, "image/png")
    elapsed = monotonic() - start
    assert len(decode(target, "rgba")) == 4000 * 4000 * 4
    print(f"4000×4000 RGBA processing took {elapsed:.2f}s")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="denoise-check-", dir=WORK) as tmp:
        temp = Path(tmp)
        check_alpha(temp)
        check_formats(temp)
        check_4k(temp)
        check_route(temp)
