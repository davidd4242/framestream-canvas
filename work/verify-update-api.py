"""Exercise the preview update API against a local HTTP server with no network dependencies."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, suppress
import hashlib
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from threading import Event, Thread
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "outputs" / "preview-canvas.py"
REPO = "davidd4242/framestream-canvas"
RELEASE_PATH = f"/repos/{REPO}/releases/latest"
HTML_NAME = "infinite-canvas.html"
HTML_PATH = "/assets/" + HTML_NAME
SUMS_PATH = "/assets/SHA256SUMS"
HTML_OLD = b"<!doctype html><title>Old canvas</title>"
HTML_NEW = b"<!doctype html><title>New canvas</title>"
CHECK_PATH = "/api/update/check"
RELEASE_URL = f"https://github.com/{REPO}/releases/tag/v0.2.0"
SHA256 = hashlib.sha256(HTML_NEW).hexdigest()


class FakeGitHub(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        self.server.requests.append((self.path, dict(self.headers.items())))
        route = self.server.routes.get(self.path, (404, {}, b""))
        status, headers, content = route() if callable(route) else route
        with suppress(BrokenPipeError, ConnectionResetError):
            self.send_response(status)
            for name, value in headers.items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(content)


class UpdateAPITests(unittest.TestCase):
    @classmethod
    def start_server(cls, handler):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        cls.addClassCleanup(server.server_close)
        Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        cls.addClassCleanup(server.shutdown)
        return server

    @classmethod
    def setUpClass(cls):
        cls.github = cls.start_server(FakeGitHub)
        cls.github_base = f"http://127.0.0.1:{cls.github.server_port}"
        with patch.dict(os.environ, {"FRAMESTREAM_UPDATE_API_BASE": cls.github_base,
                                     "FRAMESTREAM_UPDATE_REPO": REPO}):
            preview = runpy.run_path(str(SCRIPT))["Preview"]
        cls.config = preview.do_POST.__globals__
        cls.preview = cls.start_server(preview)
        cls.origin = f"http://127.0.0.1:{cls.preview.server_port}"

    def setUp(self):
        self.contexts = ExitStack()
        self.addCleanup(self.contexts.close)
        self.directory = Path(self.contexts.enter_context(TemporaryDirectory()))
        self.html = self.directory / HTML_NAME
        self.version = self.directory / "VERSION"
        self.backups = self.directory / "backups"
        self.html.write_bytes(HTML_OLD)
        self.version.write_text("0.1.0\n", encoding="utf-8")
        self.update_check = self.config["UpdateCheck"]()
        self.contexts.enter_context(patch.dict(self.config, {
            "HERE": self.directory, "HTML": self.html, "UPDATE_CHECK": self.update_check,
        }))
        self.github.routes = {HTML_PATH: (200, {}, HTML_NEW),
                              SUMS_PATH: (200, {}, f"{SHA256}  {HTML_NAME}\n".encode())}
        self.github.requests = []
        self.release()

    def release(self, tag="v0.2.0", **fields):
        html = self.asset(HTML_NAME, HTML_PATH, len(HTML_NEW))
        checksum = self.asset("SHA256SUMS", SUMS_PATH)
        payload = {"tag_name": tag, "draft": False, "prerelease": False,
                   "html_url": RELEASE_URL, "body": "更新说明" * 1200,
                   "assets": [html, checksum], **fields}
        self.github.routes[RELEASE_PATH] = (200, {"Content-Type": "application/json"},
                                            json.dumps(payload).encode())

    def asset(self, name, path, size=100):
        return {"name": name, "size": size, "browser_download_url": self.github_base + path}

    def request(self, path, method="GET", *, origin=None, host=None, body=b"{}"):
        connection = HTTPConnection("127.0.0.1", self.preview.server_port, timeout=5)
        try:
            headers = {}
            if host is not None:
                headers["Host"] = host
            if method == "POST":
                headers.update({"Origin": self.origin if origin is None else origin,
                                "Content-Type": "application/json"})
            connection.request(method, path, body if method == "POST" else None, headers)
            with connection.getresponse() as response:
                data = response.read()
                if response.headers.get_content_type() == "application/json":
                    data = json.loads(data)
                return response.status, data
        finally:
            connection.close()

    def check(self, *, force=False):
        status, data = self.request(CHECK_PATH + ("?force=1" if force else ""))
        self.assertEqual(status, 200)
        return data

    def apply(self, **kwargs):
        return self.request("/api/update/apply", "POST", **kwargs)

    def assert_original(self):
        self.assertEqual(self.html.read_bytes(), HTML_OLD)
        self.assertEqual(self.version.read_bytes(), b"0.1.0\n")
        self.assertFalse(list(self.directory.glob(".canvas-update-*")))
        self.assertFalse(list(self.backups.glob("*.html")))

    def assert_apply_error(self, status, pattern):
        actual_status, body = self.apply()
        self.assertEqual(actual_status, status)
        self.assertRegex(body["error"], pattern)
        self.assert_original()

    def test_check_returns_public_release_info_with_generic_headers(self):
        result = self.check()
        self.assertEqual(result, {
            "status": "ok", "current": "0.1.0", "latest": "0.2.0", "available": True,
            "notes": ("更新说明" * 1200)[:4000], "url": RELEASE_URL,
            "asset": {"name": HTML_NAME, "size": len(HTML_NEW)},
        })
        path, headers = self.github.requests[0]
        self.assertEqual(path, RELEASE_PATH)
        self.assertEqual(headers["Accept"], "application/vnd.github+json")
        self.assertEqual(headers["User-Agent"], "framestream-canvas")
        self.assertFalse({"authorization", "cookie", "origin", "referer"} & {name.lower() for name in headers})

    def test_current_and_numeric_versions(self):
        self.version.write_text("0.9.0\n", encoding="utf-8")
        self.release("v0.10.0", assets=[])
        self.assertTrue(self.check()["available"])
        self.assertIsNone(self.check()["asset"])
        self.version.write_text("0.10.0\n", encoding="utf-8")
        self.assertFalse(self.check()["available"])
        self.version.write_text("0.10.0-rc.1\n", encoding="utf-8")
        self.assertTrue(self.check()["available"])
        self.assertEqual(len(self.github.requests), 1)

    def test_prerelease_and_draft_are_ignored(self):
        for tag, fields in [("v9.0.0", {"draft": True}), ("v9.0.0", {"prerelease": True}),
                            ("v9.0.0-rc.1", {})]:
            with self.subTest(tag=tag, fields=fields):
                self.release(tag, **fields)
                self.update_check.request_at -= 11
                data = self.check(force=True)
                self.assertEqual((data["status"], data["available"]), ("ok", False))
                self.assertIsNone(data["asset"])
                self.assert_apply_error(400, "先检查更新")

    def test_version_fallback_and_disabled_update(self):
        self.assertEqual(self.request("/api/version"), (200, {"version": "0.1.0", "repo": REPO}))
        self.version.unlink()
        self.assertEqual(self.request("/api/version"), (200, {"version": "0.0.0", "repo": REPO}))
        with patch.dict(self.config, {"UPDATE_REPO": ""}):
            self.assertEqual(self.check(force=True), {"status": "disabled"})
            self.assertEqual(self.request("/api/version"), (200, {"version": "0.0.0", "repo": None}))
            self.assertEqual(self.apply()[0], 400)
        self.assertEqual(self.github.requests, [])

    def test_check_unavailable_responses(self):
        for upstream, reason in [
            ((404, {}, b""), "not_found"),
            ((200, {}, b"<html>"), "error"),
            ((200, {}, b'{"tag_name": "invalid"}'), "error"),
            ((429, {}, b""), "rate_limited"),
            ((403, {"X-RateLimit-Remaining": "0"}, b""), "rate_limited"),
            ((403, {}, b'{"message":"You have exceeded a secondary rate limit."}'), "rate_limited"),
        ]:
            with self.subTest(upstream=upstream):
                self.github.routes[RELEASE_PATH] = upstream
                self.update_check.request_at -= 11
                self.assertEqual(self.check(force=True), {
                    "status": "unavailable", "reason": reason, "current": "0.1.0",
                })

    def test_check_timeout_does_not_block_other_routes(self):
        entered, release = Event(), Event()

        def delayed():
            entered.set()
            release.wait(5)
            return 200, {}, b"{}"

        self.github.routes[RELEASE_PATH] = delayed
        with patch.dict(self.config, {"UPDATE_CHECK_TIMEOUT": 0.15}), ThreadPoolExecutor(1) as pool:
            future = pool.submit(self.check)
            try:
                self.assertTrue(entered.wait(2))
                self.assertEqual(self.request("/"), (200, HTML_OLD))
                self.assertEqual(self.check(force=True)["status"], "unavailable")
                self.assertEqual(future.result(timeout=3), {
                    "status": "unavailable", "reason": "offline", "current": "0.1.0",
                })
                self.assertEqual(len(self.github.requests), 1)
            finally:
                release.set()

    def test_cache_ttls_and_force_rate_limit(self):
        self.assertTrue(self.check()["available"])
        self.github.routes[RELEASE_PATH] = (404, {}, b"")
        self.assertTrue(self.check(force=True)["available"])
        self.update_check.request_at -= 11
        self.update_check.checked_at -= 590
        self.assertTrue(self.check()["available"])
        self.assertEqual(len(self.github.requests), 1)
        self.assertEqual(self.check(force=True)["reason"], "not_found")
        self.release()
        self.update_check.checked_at -= 110
        self.assertEqual(self.check()["reason"], "not_found")
        self.assertEqual(len(self.github.requests), 2)
        self.update_check.request_at -= 11
        self.update_check.checked_at -= 11
        self.assertTrue(self.check()["available"])
        self.update_check.request_at -= 601
        self.update_check.checked_at -= 601
        self.assertTrue(self.check()["available"])
        self.assertEqual(len(self.github.requests), 4)

    def test_apply_replaces_disk_files_and_refreshes_both_html_routes(self):
        self.assertEqual(self.request("/"), (200, HTML_OLD))
        self.assertTrue(self.check()["available"])
        status, applied = self.apply()
        self.assertEqual(status, 200)
        self.assertEqual(applied, {"ok": True, "version": "0.2.0", "backup": applied["backup"]})
        self.assertRegex(applied["backup"], r"^backups/infinite-canvas-0\.1\.0-.*\.html$")
        self.assertEqual((self.directory / applied["backup"]).read_bytes(), HTML_OLD)
        self.assertEqual(self.version.read_text(encoding="utf-8"), "0.2.0\n")
        self.assertEqual(self.request("/api/version"), (200, {"version": "0.2.0", "repo": REPO}))
        self.assertEqual(self.request("/"), (200, HTML_NEW))
        self.assertEqual(self.request("/infinite-canvas.html"), (200, HTML_NEW))
        self.assertFalse(self.check()["available"])
        self.assertEqual(self.apply()[0], 400)

    def test_sidecar_checksum_allowed_redirect_and_backup_retention(self):
        sidecar = HTML_NAME + ".sha256"
        sidecar_path = "/assets/" + sidecar
        self.release(assets=[self.asset(HTML_NAME, HTML_PATH), self.asset(sidecar, sidecar_path)])
        self.github.routes[sidecar_path] = (200, {}, (SHA256 + "\n").encode())
        self.github.routes[HTML_PATH] = (302, {"Location": "/assets/redirected"}, b"")
        self.github.routes["/assets/redirected"] = (200, {}, HTML_NEW)
        self.backups.mkdir()
        for index in range(6):
            backup = self.backups / f"infinite-canvas-0.0.{index}-{index}.html"
            backup.write_bytes(bytes([index]))
            os.utime(backup, (index, index))
        self.assertTrue(self.check()["available"])
        status, applied = self.apply()
        self.assertEqual(status, 200)
        self.assertEqual(len(list(self.backups.glob("*.html"))), 5)
        self.assertFalse((self.backups / "infinite-canvas-0.0.1-1.html").exists())
        self.assertTrue((self.backups / "infinite-canvas-0.0.2-2.html").exists())
        self.assertEqual((self.directory / applied["backup"]).read_bytes(), HTML_OLD)

    def test_apply_rejects_absent_expired_or_failed_checks(self):
        self.assert_apply_error(400, "先检查更新")
        self.assertTrue(self.check()["available"])
        self.update_check.checked_at -= 601
        self.assert_apply_error(400, "先检查更新")
        self.github.routes[RELEASE_PATH] = 404, {}, b""
        self.update_check.request_at -= 11
        self.assertEqual(self.check(force=True)["reason"], "not_found")
        self.assert_apply_error(400, "先检查更新")

    def test_apply_requires_an_offer_for_the_current_disk_version(self):
        self.version.write_text("0.2.0\n", encoding="utf-8")
        self.assertFalse(self.check()["available"])
        self.version.write_text("0.1.0\n", encoding="utf-8")
        self.assert_apply_error(400, "先检查更新")
        self.assertTrue(self.check()["available"])
        self.assertEqual(self.apply()[0], 200)

    def test_mismatched_checksum(self):
        self.github.routes[SUMS_PATH] = (200, {}, f"{'0' * 64} *{HTML_NAME}\n".encode())
        self.assertTrue(self.check()["available"])
        self.assert_apply_error(400, "校验值不匹配")

    def test_checksum_must_name_the_html_when_using_manifest(self):
        self.github.routes[SUMS_PATH] = (200, {}, f"{SHA256} *another.html\n".encode())
        self.assertTrue(self.check()["available"])
        self.assert_apply_error(400, "缺少唯一有效")

    def test_missing_checksum_asset(self):
        self.release(assets=[self.asset(HTML_NAME, HTML_PATH)])
        self.assertTrue(self.check()["available"])
        self.assert_apply_error(400, "缺少 SHA-256 校验文件")

    def test_oversized_assets_in_metadata_header_and_stream(self):
        self.release(assets=[self.asset(HTML_NAME, HTML_PATH, 50 * 1024 * 1024 + 1),
                            self.asset("SHA256SUMS", SUMS_PATH)])
        self.assertTrue(self.check()["available"])
        self.assert_apply_error(413, "50 MiB")
        self.release()
        self.update_check.request_at -= 11
        self.assertTrue(self.check(force=True)["available"])
        self.github.routes[HTML_PATH] = (200, {"Content-Length": str(50 * 1024 * 1024 + 1)}, b"")
        self.assert_apply_error(413, "大小限制")
        self.github.routes[HTML_PATH] = (200, {}, b"x" * 513)
        with patch.dict(self.config, {"UPDATE_MAX_BYTES": 512}):
            self.assert_apply_error(413, "大小限制")

    def test_truncated_asset_preserves_local_files(self):
        self.github.routes[HTML_PATH] = (200, {"Content-Length": str(len(HTML_NEW) + 4)}, HTML_NEW)
        self.assertTrue(self.check()["available"])
        self.assert_apply_error(502, "下载不完整")

    def test_asset_timeout_preserves_local_files(self):
        release = Event()

        def delayed():
            release.wait(5)
            return 200, {}, HTML_NEW

        self.github.routes[HTML_PATH] = delayed
        self.assertTrue(self.check()["available"])
        try:
            with patch.dict(self.config, {"UPDATE_APPLY_TIMEOUT": 0.15}):
                self.assert_apply_error(504, "下载更新超时")
        finally:
            release.set()

    def test_disallowed_asset_host_and_redirect_after_allowed_hop(self):
        bad_url = f"https://127.0.0.2:{self.github.server_port}/{HTML_NAME}"
        html = self.asset(HTML_NAME, HTML_PATH)
        html["browser_download_url"] = bad_url
        self.release(assets=[html, self.asset("SHA256SUMS", SUMS_PATH)])
        self.assertTrue(self.check()["available"])
        self.assert_apply_error(400, "地址不在允许")
        self.assertEqual(len(self.github.requests), 1)
        self.release()
        self.update_check.request_at -= 11
        self.assertTrue(self.check(force=True)["available"])
        self.github.routes[HTML_PATH] = (307, {"Location": "/assets/another-hop"}, b"")
        self.github.routes["/assets/another-hop"] = (302, {"Location": bad_url}, b"")
        self.assert_apply_error(400, "地址不在允许")
        self.assertEqual(self.github.requests[-1][0], "/assets/another-hop")

    def test_strict_production_url_policy(self):
        validate = self.config["validate_update_url"]
        with patch.dict(self.config, {"UPDATE_TEST_API_BASE": None}):
            for host in ("github.com", "api.github.com", "objects.githubusercontent.com",
                         "release-assets.githubusercontent.com"):
                with self.subTest(host=host):
                    self.assertEqual(validate(f"https://{host}/file")[0].hostname, host)
            for url in (self.github_base + HTML_PATH, "http://github.com/file",
                        "https://github.com.example.invalid/file", "https://token@github.com/file"):
                with self.subTest(url=url), self.assertRaises(self.config["MediaError"]):
                    validate(url)

    def test_second_apply_gets_409_while_first_downloads(self):
        entered, release = Event(), Event()

        def delayed():
            entered.set()
            release.wait(5)
            return 200, {}, HTML_NEW

        self.github.routes[HTML_PATH] = delayed
        self.assertTrue(self.check()["available"])
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(self.apply)
            try:
                self.assertTrue(entered.wait(2))
                self.assertEqual(self.apply()[0], 409)
                self.assertEqual(self.request("/"), (200, HTML_OLD))
            finally:
                release.set()
            self.assertEqual(future.result(timeout=3)[0], 200)

    def test_origin_host_and_json_validation(self):
        self.assertTrue(self.check()["available"])
        self.assertEqual(self.apply(origin="https://example.invalid")[0], 403)
        self.assertEqual(self.apply(host="example.invalid")[0], 403)
        self.assertEqual(self.apply(body=b"[]")[0], 400)
        self.assertEqual(self.apply(body=b"{")[0], 400)
        self.assertEqual(len(self.github.requests), 1)
        self.assert_original()

    def test_version_replacement_failure_rolls_back_html_and_backup_pruning(self):
        self.assertTrue(self.check()["available"])
        replace = os.replace
        self.backups.mkdir()
        for index in range(5):
            (self.backups / f"infinite-canvas-0.0.{index}-{index}.html").write_bytes(bytes([index]))
        before = {path.name: path.read_bytes() for path in self.backups.iterdir()}

        def fail_version_replace(source, destination):
            if destination == self.version:
                raise PermissionError("simulated version replacement failure")
            return replace(source, destination)

        with patch.object(os, "replace", side_effect=fail_version_replace):
            status, body = self.apply()
        self.assertEqual(status, 500)
        self.assertRegex(body["error"], "无法在本机保存更新")
        self.assertEqual(self.html.read_bytes(), HTML_OLD)
        self.assertEqual(self.version.read_bytes(), b"0.1.0\n")
        self.assertEqual({path.name: path.read_bytes() for path in self.backups.iterdir()}, before)
        self.assertFalse(list(self.directory.glob(".canvas-update-*")))


if __name__ == "__main__":
    unittest.main()
