"""Validate Canvas inputs and run the upstream offline v26 spill operation."""

import json
from pathlib import Path
import sys

from PIL import Image


def main():
    source, output, *masks = map(Path, sys.argv[1:])
    vendor = Path(__file__).resolve().parent / "vendor" / "anime-art-coach-v26"
    sys.path.insert(0, str(vendor / "scripts"))
    from character_kit import spill_job

    mask = masks[0] if masks else None
    try:
        with Image.open(source) as image:
            if image.format == "PNG":
                with source.open("rb") as stream:
                    if stream.read(25)[24] == 16:
                        return 2
            if getattr(image, "n_frames", 1) != 1:
                return 2
            size = image.size
            if image.getexif().get(274, 1) in (5, 6, 7, 8):
                size = size[::-1]
        if mask is not None:
            with Image.open(mask, formats=["PNG"]) as image:
                if (image.size != size or image.mode not in ("1", "L")
                        or getattr(image, "n_frames", 1) != 1):
                    return 3
                image.load()
    except (OSError, ValueError, SyntaxError, IndexError, Image.DecompressionBombError):
        return 3 if mask is not None else 2
    try:
        summary = spill_job.fix(source, output, edit_lock=mask)
    except (OSError, ValueError, RuntimeError):
        return 4
    (output / "summary.json").write_text(
        json.dumps({name: summary[name] for name in ("applied", "changed", "conflicts", "deferred")}),
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
