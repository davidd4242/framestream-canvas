"""Narrow Canvas adapter for the installed UPdream CLI."""

from contextlib import suppress
from http.client import HTTPSConnection, HTTPException
import ipaddress
import json
from math import isfinite
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
from tempfile import TemporaryFile
from threading import BoundedSemaphore, Lock
from time import monotonic
from urllib.parse import urlencode, urljoin, urlsplit
from uuid import uuid4


CLI_SCHEMA = "updream.cli/v1"
CLI_MAX_BYTES = 8 * 1024 * 1024
API_URL = "https://www.updream.cn/api"
TICKET_LIFETIME = 300
CLI_SLOTS = BoundedSemaphore(3)
DOWNLOAD_SLOTS = BoundedSemaphore(2)
TICKETS = {}
TICKET_LOCK = Lock()
MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}")
PROJECT_ID = re.compile(r"[0-9]{1,24}")
TASK_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}")
MODEL_NAMES = {}
with suppress(OSError, ValueError):
    MODEL_NAMES = json.loads(Path(__file__).with_name("updream-model-names.json").read_text(encoding="utf-8"))
MODEL_FIELDS = {
    "value", "label", "default_ratio", "ratios", "default_resolution", "resolutions",
    "default_quality", "qualities", "max_ref_images", "max_prompt_length",
    "default_aspect_ratio", "aspect_ratios", "default_duration", "durations",
    "default_audio", "supports_audio", "supports_sound", "generate_types",
    "default_mode", "modes", "operations", "operation_constraints",
}
CLI_ERRORS = {
    "AUTH_INVALID": (401, "UPdream CLI 登录失效，请在本机终端重新登录。"),
    "INVALID_ARGUMENT": (400, "UPdream 拒绝了参数，请核对项目和模型设置。"),
    "INSUFFICIENT_CREDIT": (402, "UPdream 积分或模型额度不足。"),
    "PERMISSION_DENIED": (403, "当前 UPdream 账号无权执行此操作。"),
    "NOT_FOUND": (404, "UPdream 项目、任务或模型不存在，或当前账号无法访问。"),
    "CONFLICT": (409, "UPdream 提交状态冲突，请检查已有任务。"),
    "WORKSPACE_MISMATCH": (403, "该项目属于其他 UPdream 空间，请核对团队 ID。"),
    "NETWORK_ERROR": (502, "本机无法连接 UPdream，请稍后重试。"),
    "UPSTREAM_ERROR": (502, "UPdream 服务暂时无法完成请求。"),
    "TASK_TIMEOUT": (504, "UPdream 任务仍在处理，请稍后查询。"),
    "INTERRUPTED": (502, "UPdream CLI 请求中断。"),
    "UPGRADE_REQUIRED": (503, "当前 UPdream CLI 版本不可用，请升级 CLI。"),
}


class BridgeError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def executable():
    configured = os.environ.get("CANVAS_UPDREAM_BIN")
    if configured:
        return shutil.which(str(Path(configured).expanduser()))
    return shutil.which("updream") or shutil.which(str(Path.home() / ".local" / "bin" / "updream"))


def cli(*args):
    binary = executable()
    if not binary:
        raise BridgeError(503, "未找到本机 UPdream CLI。")
    if not CLI_SLOTS.acquire(blocking=False):
        raise BridgeError(429, "UPdream CLI 正在处理其他请求。")
    try:
        with TemporaryFile() as output:
            command = [binary, *args, "--timeout-http=20s"]
            try:
                result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=output,
                                        stderr=subprocess.DEVNULL, timeout=28)
            except subprocess.TimeoutExpired:
                raise BridgeError(504, "UPdream CLI 响应超时。") from None
            except OSError:
                raise BridgeError(503, "无法启动本机 UPdream CLI。") from None
            output.seek(0)
            raw = output.read(CLI_MAX_BYTES + 1)
    finally:
        CLI_SLOTS.release()
    if len(raw) <= CLI_MAX_BYTES:
        with suppress(ValueError, RecursionError):
            envelope = json.loads(raw)
            if isinstance(envelope, dict) and envelope.get("schema") == CLI_SCHEMA:
                data = envelope.get("data")
                if result.returncode == 0 and envelope.get("ok") is True and isinstance(data, dict):
                    return data
                error = envelope.get("error")
                if isinstance(error, dict) and isinstance(error.get("code"), str):
                    known = CLI_ERRORS.get(error["code"])
                    if known:
                        raise BridgeError(*known)
    raise BridgeError(502, "UPdream CLI 返回了无法确认的结果。")


def positive_integer(value, name, limit):
    if not isinstance(value, (int, str)) or isinstance(value, bool) or not re.fullmatch(r"[0-9]{1,8}", str(value)):
        raise BridgeError(400, f"{name}必须为正整数。")
    number = int(value)
    if not 1 <= number <= limit:
        raise BridgeError(400, f"{name}超出允许范围。")
    return number


def identifier(value, pattern, name):
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise BridgeError(400, f"{name}无效。")
    return value


def team_arguments(team):
    return ("--team=" + identifier(team, PROJECT_ID, "团队 ID"),) if team not in (None, "", "0") else ()


def public_address(address):
    if isinstance(address, ipaddress.IPv6Address):
        address = address.ipv4_mapped or address
    return address.is_global and not address.is_multicast and not address.is_reserved


def safe_url(value):
    if not isinstance(value, str) or len(value) > 4096 or re.search(r"[\s\\\x00-\x1f\x7f]", value):
        return None
    try:
        url = urlsplit(value)
        host = url.hostname
        if url.scheme != "https" or not host or url.username is not None or url.password is not None:
            return None
        if url.port not in (None, 443):
            return None
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            if "." not in host or host.lower().rstrip(".").endswith((".localhost", ".local", ".internal")):
                return None
        else:
            if not public_address(address):
                return None
        return value
    except ValueError:
        return None


def status():
    installed = bool(executable())
    if not installed:
        return {"installed": False, "authenticated": False}
    try:
        data = cli("auth", "status")
    except BridgeError as error:
        if error.status != 401:
            raise
        return {"installed": True, "authenticated": False}
    return {"installed": True, "authenticated": data.get("authenticated") is True}


def projects(query):
    page = positive_integer(query.get("page", "1"), "页码", 10000)
    size = positive_integer(query.get("size", "20"), "每页数量", 100)
    team = query.get("team")
    data = cli("project", "list", f"--page={page}", f"--size={size}", *team_arguments(team))
    if isinstance(data.get("data"), dict) and not isinstance(data.get("projects"), list):
        data = data["data"]
    rows = data.get("projects")
    if not isinstance(rows, list):
        raise BridgeError(502, "UPdream 没有返回项目清单。")
    public = []
    for item in rows:
        if not isinstance(item, dict):
            continue
        project_id = str(item.get("project_id"))
        if not PROJECT_ID.fullmatch(project_id):
            continue
        project = {key: item[key] for key in ("name", "permission") if isinstance(item.get(key), str)}
        project["project_id"] = project_id
        team_id = str(item.get("team_id", team))
        if PROJECT_ID.fullmatch(team_id):
            project["team_id"] = "" if team_id == "0" else team_id
        public.append(project)
    total = data.get("total")
    return {"projects": public, "page": page, "size": size,
            "total": total if type(total) is int and total >= 0 else len(public)}


def model_type(value):
    if value not in ("image", "video"):
        raise BridgeError(400, "请选择图片或视频类型。")
    return value


def models(query):
    kind = model_type(query.get("type", "image"))
    data = cli("model", "list", f"--type={kind}")
    rows = data.get("models")
    if not isinstance(rows, list):
        raise BridgeError(502, "UPdream 没有返回模型目录。")
    public = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("value"), str):
            continue
        model = {key: value for key, value in row.items() if key in MODEL_FIELDS}
        name = MODEL_NAMES.get(kind, {}).get(model["value"])
        if name:
            label = model.get("label")
            if isinstance(label, str) and label and label != name:
                model["platform_label"] = label
            model["label"] = name
        if kind == "image":
            maximum = row.get("max_reference_images", row.get("max_ref_images"))
            if type(maximum) is int and maximum >= 0:
                model["max_ref_images"] = maximum
        public.append(model)
    return {"type": kind, "models": public}


def choice(data, model, name, alternatives, default_name=None):
    value = data.get(name)
    choices = model.get(alternatives)
    if not isinstance(choices, list):
        choices = None
    if value is None:
        value = model.get(default_name) if default_name else None
        if choices and (value is None or value == "" or value not in choices):
            value = choices[0]
        if value is None or value == "":
            return None
    if (not isinstance(value, str) or not MODEL_ID.fullmatch(value)
            or choices is not None and value not in choices):
        raise BridgeError(400, f"此 UPdream 模型不支持所选的 {name}。")
    return value


def generation_request(body):
    kind = model_type(body.get("type"))
    project = identifier(body.get("projectId"), PROJECT_ID, "项目 ID")
    team = body.get("teamId")
    if team == "0":
        team = ""
    if team is not None and team != "":
        identifier(team, PROJECT_ID, "团队 ID")
    model_id = identifier(body.get("model"), MODEL_ID, "模型 ID")
    prompt = body.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip() or "\0" in prompt or len(prompt) > 12000:
        raise BridgeError(400, "请提供 1 到 12000 字的提示词。")
    detail = cli("model", "get", model_id, "--type=" + kind).get("model")
    if not isinstance(detail, dict) or detail.get("value") != model_id:
        raise BridgeError(404, "找不到指定的 UPdream 模型，请重新选择。")
    prompt = prompt.strip()
    limit = detail.get("max_prompt_length")
    if type(limit) is int and limit > 0 and len(prompt) > limit:
        raise BridgeError(400, f"该 UPdream 模型的提示词上限为 {limit} 字。")
    references = body.get("referenceUrls", [])
    if not isinstance(references, list) or len(references) > 16 or not all(safe_url(url) for url in references):
        raise BridgeError(400, "参考图必须是有效的公网 HTTPS 地址，最多 16 张。")
    if kind == "image":
        maximum = detail.get("max_reference_images", detail.get("max_ref_images"))
        if type(maximum) is int and maximum >= 0 and len(references) > maximum:
            raise BridgeError(400, f"该 UPdream 模型最多支持 {maximum} 张参考图。")
        params = {
            "num_images": 1,
            "ratio": choice(body, detail, "ratio", "ratios", "default_ratio"),
            "image_resolution": choice(body, detail, "resolution", "resolutions", "default_resolution"),
            "image_quality": choice(body, detail, "quality", "qualities", "default_quality"),
        }
        if references:
            params["reference_images"] = references
    else:
        if len(references) > 1:
            raise BridgeError(400, "视频支持纯文本或单张首帧图。")
        generate_type = "i2v" if references else "t2v"
        supported = detail.get("generate_types")
        if isinstance(supported, list) and supported and generate_type not in supported:
            raise BridgeError(400, "该 UPdream 视频模型不支持所选的参考方式。")
        durations = detail.get("durations")
        if not isinstance(durations, list):
            durations = []
        default_duration = detail.get("default_duration")
        if type(default_duration) is not int or default_duration <= 0 or durations and default_duration not in durations:
            default_duration = next((item for item in durations or [] if type(item) is int and item > 0), 5)
        duration = positive_integer(body.get("duration", default_duration), "视频时长", 60)
        if durations and duration not in durations:
            raise BridgeError(400, "该 UPdream 模型不支持所选视频时长。")
        audio = body.get("audio", detail.get("default_audio") is True)
        if type(audio) is not bool:
            raise BridgeError(400, "视频声音选项无效。")
        supports_audio = detail.get("supports_audio") is True
        supports_sound = detail.get("supports_sound") is True
        if audio and not (supports_audio or supports_sound):
            raise BridgeError(400, "该 UPdream 视频模型不支持生成声音。")
        params = {
            "duration": duration,
            "resolution": choice(body, detail, "resolution", "resolutions", "default_resolution"),
            "aspect_ratio": choice(body, detail, "ratio", "aspect_ratios", "default_aspect_ratio"),
            "mode": choice(body, detail, "mode", "modes", "default_mode"),
            "generate_type": generate_type,
        }
        if supports_audio:
            params["audio"] = audio
        if supports_sound:
            params["sound"] = audio
        if references:
            params["image"] = references[0]
    return {"type": kind, "projectId": project, "teamId": team or "",
            "model": model_id, "prompt": prompt,
            "params": {key: value for key, value in params.items() if value is not None}}


def estimate(request):
    # The official CLI has no estimate command. Keep authentication inside this server.
    config_path = Path.home() / ".updream" / "cli.json"
    config = {}
    with suppress(OSError, ValueError, RecursionError):
        with config_path.open("rb") as stream:
            config = json.loads(stream.read(65537))
    if not isinstance(config, dict):
        config = {}
    key = os.environ.get("UPDREAM_API_KEY") or config.get("api_key")
    base = os.environ.get("UPDREAM_BASE_URL") or config.get("base_url") or API_URL
    if not isinstance(key, str) or not re.fullmatch(r"sk-[A-Za-z0-9_-]+", key):
        raise BridgeError(401, "UPdream CLI 未登录，无法预估视频积分。")
    if not isinstance(base, str) or base.rstrip("/") != API_URL:
        raise BridgeError(503, "当前 UPdream 环境无法预估视频积分。")
    params = request["params"]
    query = {
        "service_type": "VIDEO", "model_name": request["model"], "quantity": params["duration"],
        "quality": params.get("resolution", "720p"), "generate_type": params["generate_type"],
        "num_ref_images": int("image" in params),
        "has_sound": int(bool(params.get("audio") or params.get("sound"))),
        "has_ref_video": 0, "ref_video_seconds": 0,
    }
    if "mode" in params:
        query["mode"] = params["mode"]
    workspace = "team:" + request["teamId"] if request["teamId"] else "personal"
    connection = HTTPSConnection("www.updream.cn", timeout=12)
    try:
        connection.request("GET", "/api/credit/estimate?" + urlencode(query), headers={
            "Authorization": "Bearer " + key, "X-Workspace": workspace, "X-Client-Type": "updream-cli",
            "Accept-Language": "zh-CN", "Accept": "application/json",
        })
        response = connection.getresponse()
        if response.status == 401:
            raise BridgeError(*CLI_ERRORS["AUTH_INVALID"])
        if response.status == 403:
            raise BridgeError(*CLI_ERRORS["PERMISSION_DENIED"])
        if response.status == 429:
            raise BridgeError(429, "UPdream 视频报价请求过多，请稍后重试。")
        if response.status != 200:
            raise BridgeError(502, "UPdream 未返回视频积分报价。")
        raw = response.read(65537)
        result = json.loads(raw) if len(raw) <= 65536 else None
    except TimeoutError:
        raise BridgeError(504, "UPdream 视频积分预估超时。") from None
    except (OSError, HTTPException, ValueError, RecursionError):
        raise BridgeError(502, "UPdream 视频积分预估失败。") from None
    finally:
        connection.close()
    data = result.get("data", result) if isinstance(result, dict) and result.get("ok") is not False else None
    credits = data.get("estimated_credits") if isinstance(data, dict) else None
    if type(credits) not in (int, float) or not 0 <= credits <= 10**9 or not isfinite(credits):
        raise BridgeError(502, "UPdream 未返回有效的视频积分报价。")
    return credits


def prepare(body):
    request = generation_request(body)
    credits = estimate(request) if request["type"] == "video" else None
    ticket = str(uuid4())
    now = monotonic()
    with TICKET_LOCK:
        for old in [key for key, value in TICKETS.items() if value[0] <= now]:
            del TICKETS[old]
        if len(TICKETS) >= 128:
            raise BridgeError(429, "待确认的 UPdream 任务过多，请稍后再试。")
        TICKETS[ticket] = (now + TICKET_LIFETIME, request, credits)
    return {"ticket": ticket, "expiresIn": TICKET_LIFETIME, "estimatedCredits": credits, "request": request}


def submit(body):
    if body.get("confirmed") is not True:
        raise BridgeError(400, "请先确认本次 UPdream 生成和积分消耗。")
    ticket = identifier(body.get("ticket"), TASK_ID, "确认凭证")
    with TICKET_LOCK:
        prepared = TICKETS.pop(ticket, None)
    if prepared is None or prepared[0] <= monotonic():
        raise BridgeError(409, "此 UPdream 确认凭证已使用或已过期。")
    _, request, quoted = prepared
    if quoted is not None:
        try:
            updated = estimate(request)
        except BridgeError as error:
            if error.status >= 500:
                raise BridgeError(409, "未能复核 UPdream 视频报价，请重新预估并确认。") from None
            raise
        if updated > quoted:
            raise BridgeError(409, "UPdream 视频报价已增加，请重新预估并确认。")
    args = ["generate", request["type"], "--project=" + request["projectId"],
            "--prompt=" + request["prompt"], "--model=" + request["model"],
            "--idempotency-key=" + ticket, *team_arguments(request["teamId"])]
    for name, value in request["params"].items():
        args.extend(("--param", name + "=" + json.dumps(value, ensure_ascii=False)))
    try:
        data = cli(*args)
    except BridgeError as error:
        if error.status in (502, 504):
            raise BridgeError(error.status, f"UPdream 提交状态未确认，请先到项目核对。请求标识 {ticket}。") from None
        raise
    task = data.get("task_id")
    if not isinstance(task, str) or not TASK_ID.fullmatch(task):
        raise BridgeError(502, f"UPdream 未返回任务 ID，请先到项目核对。请求标识 {ticket}。")
    return {"taskId": task, "projectId": request["projectId"], "teamId": request["teamId"],
            "type": request["type"], "idempotencyKey": ticket}


def task_data(query):
    task_id = identifier(query.get("id"), TASK_ID, "任务 ID")
    project = identifier(query.get("project"), PROJECT_ID, "项目 ID")
    data = cli("task", "get", task_id, "--project=" + project, *team_arguments(query.get("team")))
    if isinstance(data.get("data"), dict) and "status" not in data:
        data = data["data"]
    nested_task = data.get("task")
    current = nested_task if isinstance(nested_task, dict) else data
    returned_task = current.get("task_id", data.get("task_id"))
    returned_project = current.get("project_id", data.get("project_id"))
    if (returned_task is not None and str(returned_task).lower() != task_id.lower()
            or returned_project is not None and str(returned_project) != project):
        raise BridgeError(502, "UPdream 返回的任务与当前请求不匹配。")
    if not isinstance(current.get("status"), str):
        raise BridgeError(502, "UPdream 未返回任务状态。")
    urls = current.get("result_urls", [])
    return task_id, current, [url for url in urls if safe_url(url)] if isinstance(urls, list) else []


def task(query):
    task_id, data, urls = task_data(query)
    return {"taskId": task_id, "status": data.get("status"), "resultUrls": urls}


def public_https(host, timeout):
    addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    if not addresses or any(not public_address(ipaddress.ip_address(address[4][0])) for address in addresses):
        raise BridgeError(502, "UPdream 结果链接没有指向公网地址。")

    def connect_pinned(_host_port, timeout, source_address=None):
        for family, socktype, proto, _, address in addresses:
            connection = socket.socket(family, socktype, proto)
            try:
                connection.settimeout(timeout)
                connection.connect(address)
                return connection
            except OSError:
                connection.close()
        raise OSError("No public address accepted the connection")

    client = HTTPSConnection(host, port=443, timeout=timeout)
    client._create_connection = connect_pinned
    return client


def media_type(header):
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if header.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if header[:4] == b"RIFF" and header[8:12] == b"WEBP":
        return "image/webp"
    if header[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if header[4:8] == b"ftyp":
        if header[8:12] == b"qt  ":
            return "video/quicktime"
        return "video/mp4"
    if header.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    return None


def download_media(url, target, limit):
    deadline = monotonic() + 60
    for _ in range(4):
        if not safe_url(url):
            raise BridgeError(502, "UPdream 结果链接无效。")
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise BridgeError(504, "下载 UPdream 结果超时。")
        parts = urlsplit(url)
        client = public_https(parts.hostname, timeout=min(12, remaining))
        try:
            path = parts.path or "/"
            if parts.query:
                path += "?" + parts.query
            client.request("GET", path, headers={"Accept": "image/*, video/*"})
            response = client.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                location = response.getheader("Location")
                if not location:
                    raise BridgeError(502, "UPdream 结果链接无法重定向。")
                url = urljoin(url, location)
                continue
            if response.status != 200:
                raise BridgeError(502, "UPdream 结果下载失败，链接可能已经过期。")
            expected = response.getheader("Content-Length")
            if expected and (not re.fullmatch(r"[0-9]{1,12}", expected) or int(expected) > limit):
                raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
            header = response.read(min(32, limit + 1))
            if len(header) > limit:
                raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
            kind = media_type(header)
            if kind is None:
                raise BridgeError(415, "UPdream 结果不是受支持的图片或视频。")
            size = len(header)
            with target.open("xb") as stream:
                stream.write(header)
                while True:
                    if monotonic() > deadline:
                        raise BridgeError(504, "下载 UPdream 结果超时。")
                    chunk = response.read(min(256 * 1024, limit + 1 - size))
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > limit:
                        raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
                    stream.write(chunk)
            if expected and size != int(expected):
                raise BridgeError(502, "UPdream 结果未完整下载。")
            return kind
        finally:
            client.close()
    raise BridgeError(502, "UPdream 结果链接重定向次数过多。")


def download_result(query, target, limit):
    index = query.get("index", "0")
    if not isinstance(index, str) or not re.fullmatch(r"[0-9]{1,3}", index):
        raise BridgeError(400, "UPdream 结果序号无效。")
    if not DOWNLOAD_SLOTS.acquire(blocking=False):
        raise BridgeError(429, "本机正在下载其他 UPdream 结果。")
    try:
        _, _, urls = task_data(query)
        if int(index) >= len(urls):
            raise BridgeError(404, "UPdream 任务尚未返回该结果。")
        return download_media(urls[int(index)], target, limit)
    except TimeoutError:
        raise BridgeError(504, "下载 UPdream 结果超时。") from None
    except (OSError, HTTPException, ValueError):
        raise BridgeError(502, "无法下载 UPdream 结果。") from None
    finally:
        DOWNLOAD_SLOTS.release()


GET_ROUTES = {"status": lambda query: status(), "projects": projects, "models": models, "task": task}
POST_ROUTES = {"prepare": prepare, "submit": submit}
