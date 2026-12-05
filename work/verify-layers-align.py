"""Offline pixel tests for the keyed layer path through /repaint."""

import base64
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch


PREVIEW = runpy.run_path(str(Path(__file__).resolve().parents[1] / "outputs" / "preview-canvas.py"))["Preview"]
BACKEND = PREVIEW.do_POST.__globals__
KEY = bytes((0, 255, 106, 255))
FILLED = bytes((109, 58, 84, 160))
ERROR = (500, "像素测试转换失败。")


class LayerRepaintTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.ffmpeg = BACKEND["find_ffmpeg"]()
        guard = patch.dict(BACKEND, {
            "request_model_image": self.unexpected_model,
            "converter_process": self.convert_fixture,
            "CACHE": self.root,
        })
        guard.start()
        self.addCleanup(guard.stop)

    def unexpected_model(self, *_args):
        self.fail("测试必须使用模拟的模型返回。")

    def convert_fixture(self, command, timeout, directory, capture=False):
        # Exercise only local metadata reads and file/pipe FFmpeg in the test runner's sandbox.
        self.assertIn(command[0], (self.ffmpeg, "/usr/bin/sips"))
        if command[0] == self.ffmpeg:
            self.assertIn("file,pipe", command)
        return subprocess.run(command, cwd=directory, timeout=timeout, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE if capture else subprocess.DEVNULL, check=False)

    def png(self, directory, name, width, height, pixels, pixel_format="rgba"):
        raw = directory / f"{name}.fixture"
        raw.write_bytes(pixels)
        target = directory / f"{name}.png"
        BACKEND["repaint_png"](self.ffmpeg, raw, target, width, height, pixel_format, ERROR)
        return target

    @staticmethod
    def data_url(path):
        return {"dataUrl": "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")}

    def decode(self, path):
        _, width, height, _ = BACKEND["generation_bitmap"](path)
        raw = path.with_suffix(".test-rgba")
        command = BACKEND["repaint_image_input"](self.ffmpeg, path, "png")
        BACKEND["repaint_raw_output"](command, raw, "rgba", width, height, 4, ERROR)
        return raw.read_bytes(), width, height

    def test_layer_repaint_preserves_raw_color_and_alpha_only_in_selection(self):
        self.assertTrue(self.ffmpeg, "像素测试需要本机 FFmpeg。")
        width, height = 8, 32  # Deliberately needs side padding for the model reference.
        foreground = bytes((81, 49, 68, 255))
        original = (KEY * 4 + foreground * 4) * height
        selected = bytearray(width * height)
        for y in range(12, 20):
            selected[y * width + 2:y * width + 4] = b"\xff\xff"
        source = self.png(self.root, "input", width, height, original)
        mask = self.png(self.root, "mask", width, height, selected, "gray")
        request = {"prompt": "补全后发并保留键色 #00ff6a", "source": self.data_url(source), "mask": self.data_url(mask)}
        model_calls = []

        def fake_model(directory, prompt, ref_width, ref_height, references, background=None):
            context, cutout, selection = map(Path, references)
            reference, _, _ = self.decode(context)
            hole, _, _ = self.decode(cutout)
            weights, _, _ = self.decode(selection)
            self.assertIn("补全后发", prompt)
            self.assertGreater(ref_width, width)
            keyed = len(model_calls) == 0
            self.assertEqual(background, "opaque" if keyed else None)
            self.assertEqual(reference[:4], KEY if keyed else b"\0\0\0\0")
            for pixel in range(ref_width * ref_height):
                offset = pixel * 4
                self.assertEqual(hole[offset:offset + 4], b"\0\0\0\0" if weights[offset] else reference[offset:offset + 4])
            model_calls.append((ref_width, ref_height))
            return self.png(directory, "mock-model", ref_width, ref_height, FILLED * (ref_width * ref_height))

        color_tables = BACKEND["repaint_color_tables"]
        with patch.dict(BACKEND, {"request_model_image": fake_model}):
            for layer_options in ({"layerRepaint": {"keyColor": "#00ff6a"}}, {}):
                with self.subTest(layer=bool(layer_options)), TemporaryDirectory(dir=self.root) as temp:
                    with patch.dict(BACKEND, {"repaint_color_tables": Mock(wraps=color_tables)}):
                        target = BACKEND["repaint_image"]({**request, **layer_options}, Path(temp))
                        self.assertEqual(BACKEND["repaint_color_tables"].call_count, 0 if layer_options else 1)
                    result, result_width, result_height = self.decode(target)
                    self.assertEqual((result_width, result_height), (width, height))
                    self.assertEqual(result, b"".join(
                        FILLED if value else original[index * 4:index * 4 + 4]
                        for index, value in enumerate(selected)
                    ))
        self.assertEqual(len(model_calls), 2)

    def test_full_resolution_mask_option_preserves_the_old_limit(self):
        source = self.png(self.root, "wide-mask", 2050, 2, bytes([255]) * 4100, "gray")
        with self.assertRaises(BACKEND["MediaError"]) as error:
            BACKEND["repaint_upload"](self.data_url(source), self.root, "mask")
        self.assertEqual(error.exception.status, 413)
        _, metadata = BACKEND["repaint_upload"](self.data_url(source), self.root, "mask", full_size_mask=True)
        self.assertEqual(metadata[1:3], (2050, 2))

    def test_invalid_key_is_rejected_before_the_model(self):
        for invalid in ({}, [], {"keyColor": "black"}, {"keyColor": "#00ff00,scale=1:1"}):
            with self.subTest(invalid=invalid):
                with self.assertRaises(BACKEND["MediaError"]) as error:
                    BACKEND["repaint_image"]({"prompt": "补全后发", "layerRepaint": invalid}, self.root)
                self.assertEqual(error.exception.status, 400)
                self.assertIn("键色", str(error.exception))


if __name__ == "__main__":
    unittest.main()
