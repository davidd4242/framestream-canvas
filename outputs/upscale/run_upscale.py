#!/usr/bin/env python3
"""Run the vendored Real-ESRGAN model in the isolated upscale interpreter."""

import argparse
import errno
import os
from pathlib import Path
import sys
from unittest.mock import patch


VENDOR = Path(__file__).resolve().parents[1] / "vendor/anime-art-coach/scripts/vendor/gpt_anime_denoise"
SOURCE_MAX_SIDE = 8192
SOURCE_MAX_PIXELS = 32_000_000


class SourceError(Exception):
    def __init__(self, exit_code):
        self.exit_code = exit_code


def validate_source_size(source_size, target_size=None):
    width, height = source_size
    if max(source_size) > SOURCE_MAX_SIDE or width * height > SOURCE_MAX_PIXELS:
        raise SourceError(3)
    if target_size is None:
        return
    if any(target < source for target, source in zip(target_size, source_size)):
        raise SourceError(4)
    if max(target_size) > 8 * max(source_size):
        raise SourceError(5)


def read_source(denoise, path, image_format, target_size):
    from PIL import Image

    try:
        with Image.open(path, formats=[image_format]) as image:
            validate_source_size(image.size)
            image.verify()
        # The decoder returns an alpha plane only if it contains a non-opaque pixel.
        rgb, alpha, icc = denoise.open_image(path)
        validate_source_size(rgb.size, target_size)
    except Image.DecompressionBombError:
        raise SourceError(3) from None
    except (OSError, ValueError, SyntaxError, EOFError, OverflowError, TypeError):
        raise SourceError(2) from None
    return rgb, alpha, icc


def crop_to_ratio(rgb, alpha, target):
    width, height = rgb.size
    crop_width = min(width, max(1, int(height * target[0] / target[1] + 0.5)))
    crop_height = min(height, max(1, int(width * target[1] / target[0] + 0.5)))
    if (crop_width, crop_height) == rgb.size:
        return rgb, alpha
    x, y = (width - crop_width) // 2, (height - crop_height) // 2
    box = (x, y, x + crop_width, y + crop_height)
    return rgb.crop(box), alpha.crop(box) if alpha is not None else None


def super_resolve(denoise, model, rgb, device, report):
    bands = denoise._bands
    free_bytes = denoise._free_bytes

    def tracked_bands(rows, step, halo):
        start, end = (0.05, 0.5) if halo == denoise.HEAD_HALO else (0.5, 0.93)
        for band in bands(rows, step, halo):
            yield band
            # Resumed after the vendor completes this band. Its OOM retries can revisit rows.
            report(start + (end - start) * band[1] / rows)

    def available_memory(backend):
        available = free_bytes(backend)
        # CPU convolution scratch can exceed the vendor's per-row estimates for GPU workspaces.
        return min(available, 5 * 1024 ** 3) if backend == "cpu" else available

    with patch.object(denoise, "_bands", tracked_bands), patch.object(denoise, "_free_bytes", available_memory):
        return denoise.upscale(model, rgb, device)


def apply_alpha(rgb, alpha, zero_mask):
    from PIL import Image

    if alpha is not None:
        plane = alpha.resize(rgb.size, Image.Resampling.LANCZOS)
        # Preserve source pixels with zero coverage, including holes and transparent margins.
        plane.paste(0, mask=zero_mask.resize(rgb.size, Image.Resampling.NEAREST))
        rgb.putalpha(plane)


def render(denoise, args, report):
    from PIL import Image

    target = (args.width, args.height)
    rgb, alpha, icc = read_source(denoise, args.source, args.image_format, target)
    rgb, alpha = crop_to_ratio(rgb, alpha, target)
    report(0.02)
    if not (args.models / denoise.MODELS["esrgan"][0]).is_file():
        raise RuntimeError("找不到本机超分权重。")
    # A model removed between validation and loading must never trigger a download.
    with patch.object(denoise.urllib.request, "urlopen", side_effect=OSError("仅使用本机权重。")):
        model = denoise.load_model("esrgan", args.models, args.device)
    if args.device == "cpu":
        # PyTorch's channels-last convolutions reduce CPU inference time on Apple Silicon.
        denoise.torch.set_num_threads(min(6, os.cpu_count() or 1))
        model.to(memory_format=denoise.torch.channels_last)
    report(0.05)
    result = super_resolve(denoise, model, rgb, args.device, report)
    del model, rgb
    if result.size != target:
        # Above 4×, interpolate the 4× pass to cap inference memory and runtime.
        result = result.resize(target, Image.Resampling.LANCZOS)
    limit = min(1, args.preview_side / max(target))
    preview_size = tuple(max(1, round(side * limit)) for side in target)
    preview = (result.resize(preview_size, Image.Resampling.LANCZOS)
               if preview_size != target else None)
    zero_mask = alpha.point([255] + [0] * 255) if alpha is not None else None
    apply_alpha(result, alpha, zero_mask)
    # Pillow encodes scanlines to a file buffer, avoiding an additional whole-image byte string.
    result.save(args.original, "PNG", compress_level=3, icc_profile=icc)
    report(0.98)
    if preview is None:
        # The original already fits the preview budget, so encodes need not be repeated.
        args.preview.hardlink_to(args.original)
    else:
        del result
        apply_alpha(preview, alpha, zero_mask)
        preview.save(args.preview, "PNG", compress_level=3, icc_profile=icc)
    report(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--probe", action="store_true")
    parser.add_argument("source", type=Path, nargs="?")
    parser.add_argument("image_format", choices=("PNG", "JPEG", "WEBP"), nargs="?")
    parser.add_argument("width", type=int, nargs="?")
    parser.add_argument("height", type=int, nargs="?")
    parser.add_argument("preview_side", type=int, nargs="?")
    parser.add_argument("device", choices=("mps", "cuda", "cpu"), nargs="?")
    for name in ("models", "original", "preview", "progress"):
        parser.add_argument(name, type=Path, nargs="?")
    args = parser.parse_args()
    sys.path.insert(0, str(VENDOR))
    import denoise

    if args.probe:
        import spandrel  # noqa: F401

        print(denoise.default_device())  # also imports Torch and PIL
        return 0

    try:
        with args.progress.open("w", encoding="ascii", buffering=1) as stream:
            current = 0

            def report(progress):
                nonlocal current
                if progress > current:
                    stream.write(f"{progress:.6f}\n")
                    current = progress

            render(denoise, args, report)
    except SourceError as error:
        return error.exit_code
    except OSError as error:
        if error.errno == errno.ENOSPC:
            return 6
        raise
    return 0


if __name__ == "__main__":
    sys.exit(main())
