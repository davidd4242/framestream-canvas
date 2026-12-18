"""Exercise v26 via the actual preview handler and a private offline fixture."""
from io import BytesIO
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.parse import quote
from zipfile import ZipFile

WORK = Path(__file__).resolve().parent
TEST = runpy.run_path(str(WORK / "verify-canvas-v26-updream.py"))
CONFIG = TEST["CONFIG"]
request = TEST["request"]
ROOT = "/art-coach/v26/"


class Workbench(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = TemporaryDirectory()
        cls.cache = Path(cls.temporary.name)
        cls.override = patch.dict(CONFIG, {"CACHE": cls.cache})
        cls.override.start()
        cls.source = TEST["data_url"](TEST["png"](208, 164, TEST["cloth"]))

    @classmethod
    def tearDownClass(cls):
        cls.override.stop()
        cls.temporary.cleanup()

    def get(self, route):
        status, headers, response = request(method="GET", path=ROOT + route, timeout=45)
        self.assertEqual(status, 200, str(response)[:200])
        return response

    def operate(self, operation, **inputs):
        status, _, data = request({"operation": operation, "inputs": inputs}, path=ROOT + "run", timeout=120)
        self.assertEqual(status, 200, (operation, str(data)[:200]))
        self.assertTrue(data["files"])
        self.assertIn(data["jobId"], [job["jobId"] for job in self.get("jobs")["jobs"]])
        return data

    def test_catalog(self):
        catalog = self.get("status")
        self.assertTrue(catalog["ready"], catalog["reason"])
        operations = {op["id"]: op for op in catalog["operations"]}
        self.assertEqual(len(operations), 54)
        self.assertEqual([f["name"] for f in operations["verify-inspection"]["fields"]], ["source", "inspection"])
        self.assertEqual(operations["verify-folds"]["fields"][-1]["type"], "job")
        for operation in operations.values():
            for field in operation["fields"]:
                self.assertNotIn(field["name"], ("output", "models", "vision_port", "denoise_python"))

    def test_archive_and_preview(self):
        job = self.operate("fix-spills", source=self.source)
        base = "jobs/" + job["jobId"] + "/"
        self.assertEqual(job["primary"], "result.png")
        self.assertTrue(self.get(base + "file?name=result.png").startswith(b"\x89PNG"))
        self.assertGreater(self.get(base + "file?name=spills.json")["changed"], 0)
        with ZipFile(BytesIO(self.get(base + "archive"))) as archive:
            self.assertIn("changed.png", archive.namelist())
            self.assertNotIn("request.json", archive.namelist())
        for name in ("../manifest.json", "/etc/hosts", "spills.json/../../request.json"):
            self.assertEqual(request(method="GET", path=ROOT + base + "file?name=" + quote(name))[0], 404)

    def test_calibration_uses_prior_key(self):
        job = self.operate("color-key", source=self.source)
        key = {"jobId": job["jobId"]}
        self.operate("color-prompt", key=key, change="调整眉毛的方向")
        corrected = self.operate("calibrate", source=self.source, key=key, colors=[8])
        self.assertIn("cel-8-detail.png", [file["name"] for file in corrected["files"]])
        self.assertEqual(self.operate("ink", source=self.source)["primary"], "result.png")

    def test_redraw_and_scan(self):
        self.assertEqual(self.operate("redraw", input=self.source)["primary"], "result.png")
        scan = self.operate("scan-colour", source=self.source)
        self.assertEqual(scan["primary"], "map.png")
        cards = self.operate("colour-cards", source=self.source)
        self.operate("judge-colour", source=self.source, cards={"jobId": cards["jobId"]}, offline=True)

    def test_reject_invalid_requests(self):
        route = ROOT + "run"
        for body in [
            {"operation": "unknown", "inputs": {}},
            {"operation": "redraw", "inputs": {"input": self.source, "out_dir": "/tmp/other"}},
            {"operation": "color-prompt", "inputs": {"key": {"jobId": "../../escape"}, "change": "x"}},
            {"operation": "layers", "inputs": {"source": self.source, "observations": {"json": {"target": "/etc/passwd"}}}},
            {"operation": "fix-colour", "inputs": {"source": self.source}},
        ]:
            status, _, error = request(body, path=route, timeout=45)
            self.assertEqual(status, 400, error)
        self.assertEqual(request({}, path=route, origin="https://example.com")[0], 403)
        self.assertFalse(list(self.cache.glob("art-coach-input-*")))
        self.assertTrue(all((job / "manifest.json").exists() for job in (self.cache / "v26-jobs").iterdir()))


if __name__ == "__main__":
    unittest.main(verbosity=2)
