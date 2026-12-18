"""Publish complete v26 jobs and expose only their registered artifacts."""

from datetime import datetime, timezone
import json
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from threading import Lock
from time import monotonic
from urllib.parse import parse_qs, quote
from uuid import uuid4
from zipfile import ZipFile, ZIP_DEFLATED
import subprocess


RUNNER = Path(__file__).resolve().with_name("art-coach-workbench.py")
MAX_INPUT = 96 * 1024 * 1024
FILE_TYPES = {
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
    ".svg": "image/svg+xml", ".json": "application/json", ".txt": "text/plain",
    ".csv": "text/csv", ".ora": "image/openraster", ".npz": "application/octet-stream",
}
PRIORITY = ["result.png", "pass-2/result.png", "pass-1/result.png", "calibrated.png", "colour-key.png", "map.png",
            "outline.png", "preview.png", "overview.png", "views/numbered.png", "directions.png",
            "character/source-fit.png", "character/plate.png", "character.png", "roles.png",
            "reassembled.png", "after.png", "input.png", "whole.png", "review.png", "overlay.png"]
CATALOG = {}
CATALOG_LOCK = Lock()
ROUTE = re.compile(r"jobs/([a-f0-9]{32})/(file|archive)")


def catalog(python, config):
    if python is None or not RUNNER.is_file():
        return {"version": "codex-v26", "operations": [], "ready": False, "reason": config["SPILL_REPAIR_UNAVAILABLE"]}
    with CATALOG_LOCK:
        cached = CATALOG.get(python)
        if cached and cached[0] > monotonic():
            return cached[1]
        process = subprocess.run(
            [str(python), "-B", str(RUNNER), "--catalog"], stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30,
            env=config["local_image_environment"](config["gettempdir"]()),
        )
        if process.returncode != 0:
            raise config["MediaError"](503, config["SPILL_REPAIR_UNAVAILABLE"])
        result = json.loads(process.stdout)
        CATALOG[python] = (monotonic() + 30, result)
        return result


def describe(job, operation):
    output = job / "output"
    files = []
    folders = set()
    for file in sorted(output.rglob("*")):
        if (file.is_symlink() or not file.is_file() or file.suffix.lower() not in FILE_TYPES
                or not file.resolve().is_relative_to(output.resolve())):
            continue
        name = file.relative_to(output).as_posix()
        files.append({"name": name, "type": FILE_TYPES[file.suffix.lower()], "size": file.stat().st_size})
        for parent in file.relative_to(output).parents:
            if parent.parts:
                folders.add(parent.as_posix())
    images = [item["name"] for item in files if item["type"] == "image/png"]
    primary = next((name for name in PRIORITY if name in images), images[0] if images else "")
    return {"jobId": job.name, "operation": operation["id"], "label": operation["label"],
            "created": datetime.now(timezone.utc).isoformat(), "files": files,
            "folders": sorted(folders), "primary": primary}


def read_job(job):
    manifest = job / "manifest.json"
    if (job.is_symlink() or manifest.is_symlink() or not manifest.is_file()
            or not re.fullmatch("[a-f0-9]{32}", job.name)):
        return None
    try:
        result = json.loads(manifest.read_bytes())
        if result["jobId"] == job.name and isinstance(result["files"], list):
            return result
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        pass
    return None


def job_files(job, metadata):
    output = job / "output"
    for entry in metadata["files"]:
        file = output / entry["name"]
        if (output.is_symlink() or file.is_symlink() or not file.is_file()
                or not file.resolve().is_relative_to(output.resolve()) or file.stat().st_size != entry["size"]):
            continue
        yield entry, file


def send_artifact(handler, config, job, action, query):
    error = config["MediaError"]
    metadata = read_job(job)
    if metadata is None:
        raise error(404, "精修任务不存在。")
    if action == "archive":
        with TemporaryDirectory(dir=config["CACHE"]) as temp:
            archive = Path(temp) / "art-coach.zip"
            with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=3) as package:
                for entry, path in job_files(job, metadata):
                    package.write(path, entry["name"])
            download = "attachment; filename=art-coach-" + job.name + ".zip"
            handler.send_media_file(archive, "application/zip", extra_headers={"Content-Disposition": download},
                                    max_bytes=2 * 1024**3)
        return
    names = parse_qs(query, max_num_fields=2).get("name", [])
    for entry, path in job_files(job, metadata):
        if names == [entry["name"]]:
            kind = entry["type"]
            disposition = "inline" if kind in ("image/png", "image/jpeg", "image/webp", "application/json", "text/plain") else "attachment"
            headers = {"Content-Disposition": disposition + "; filename*=UTF-8''" + quote(path.name),
                       "Content-Security-Policy": "default-src 'none'; sandbox"}
            handler.send_media_file(path, kind, extra_headers=headers, max_bytes=2 * 1024**3)
            return
    raise error(404, "精修产物不存在。")


def run(handler, config, jobs):
    error = config["MediaError"]
    length = handler.read_media_length(MAX_INPUT, "application/json")
    if not config["ART_COACH_SLOT"].acquire(blocking=False):
        raise error(429, "已有精修任务在运行，请稍后重试。")
    try:
        python = config["art_coach_python"](spill_repair=True)
        capabilities = catalog(python, config)
        if not capabilities["ready"]:
            raise error(503, capabilities["reason"])
        with TemporaryDirectory(dir=config["CACHE"], prefix="art-coach-input-") as temp:
            directory = Path(temp)
            request = directory / "request.json"
            handler.read_media_file(request, length)
            body = json.loads(request.read_bytes())
            operation = body.get("operation") if isinstance(body, dict) else None
            del body
            descriptor = next((item for item in capabilities["operations"] if item["id"] == operation), None)
            if descriptor is None:
                raise error(400, "请选择有效的精修操作。")
            if not descriptor["ready"]:
                raise error(503, descriptor["reason"])
            job = jobs / uuid4().hex
            job.mkdir(mode=0o700)
            published = False
            try:
                with (directory / "stderr.log").open("w+b") as log:
                    status = config["local_image_process"](
                        [str(python), "-B", str(RUNNER), str(request), str(job)], directory,
                        handler.connection, monotonic() + 580, log, cwd=RUNNER.parent,
                        timed_out="本次精修超过 580 秒，请缩小图片重试。", failure="无法启动精修进程。",
                    )
                    if status != 0:
                        reason = config["local_process_diagnostic"](log)
                        raise error(400 if status == 2 else 502, reason or "精修失败，请检查前序任务与输入。")
                metadata = describe(job, descriptor)
                pending = job / "manifest.tmp"
                pending.write_text(json.dumps(metadata, ensure_ascii=False), encoding="utf-8")
                pending.replace(job / "manifest.json")
                published = True
                return metadata
            finally:
                if not published:
                    shutil.rmtree(job, ignore_errors=True)
    finally:
        config["ART_COACH_SLOT"].release()


def handle(handler, config, route, query, *, post=False):
    error = config["MediaError"]
    jobs = config["CACHE"] / "v26-jobs"
    try:
        jobs.mkdir(mode=0o700, exist_ok=True)
        if post and route == "run" and not query:
            handler.send_json(run(handler, config, jobs))
        elif not post and route == "status":
            handler.send_json(catalog(config["art_coach_python"](spill_repair=True), config))
        elif not post and route == "jobs":
            current = [info for job in jobs.iterdir() if (info := read_job(job))]
            handler.send_json({"jobs": sorted(current, key=lambda job: job["created"], reverse=True)})
        elif not post and (match := ROUTE.fullmatch(route)):
            send_artifact(handler, config, jobs / match[1], match[2], query)
        else:
            handler.send_json({"error": "未知的精修工具接口。"}, 404)
    except error as failure:
        handler.send_json({"error": str(failure)}, failure.status)
    except ConnectionError:
        pass
    except (ValueError, RecursionError):
        handler.send_json({"error": "请核对精修工具的请求格式。"}, 400)
    except (OSError, subprocess.SubprocessError):
        handler.send_json({"error": "无法读取或保存本机精修任务。"}, 502)
