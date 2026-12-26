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
from tempfile import NamedTemporaryFile, TemporaryFile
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
UPLOAD_SLOTS = BoundedSemaphore(2)
TICKETS = {}
TICKET_LOCK = Lock()
MODEL_TYPES = ("image", "video", "text", "audio", "music")
MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}")
PROJECT_ID = re.compile(r"[0-9]{1,24}")
TASK_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}")
CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")
MODEL_NAMES = {}
with suppress(OSError, ValueError):
    MODEL_NAMES = json.loads(Path(__file__).with_name("updream-model-names.json").read_text(encoding="utf-8"))
MODEL_FIELDS = {
    "value", "label", "default_ratio", "ratios", "default_resolution", "resolutions",
    "default_quality", "qualities", "max_ref_images", "max_prompt_length",
    "supports_transparency", "output_formats", "default_output_format",
    "default_aspect_ratio", "aspect_ratios", "default_duration", "durations",
    "default_audio", "supports_audio", "supports_sound", "generate_types",
    "default_mode", "modes", "operations", "operation_constraints",
    "max_ref_audios", "supports_audio_url", "i2v_supports_ratio", "max_total_references",
    "audio_formats", "default_format", "emotions", "speed_range", "pitch_range", "vol_range",
    "max_duration", "min_duration", "max_reference_audios", "max_reference_images",
    "supports_voice", "supports_emotion", "supports_reference_audio", "supports_reference_image",
    "supports_instrumental", "supports_lyrics", "styles", "description", "supports_image",
    "max_lyrics_length",
}
VIDEO_OPERATIONS = {
    "t2v": ("text_to_video", 0, 0),
    "i2v": ("image_to_video", 1, 1),
    "firstlast": ("first_last_frame", 2, 2),
    "multiframe": ("multi_frame", 3, 10),
    "ref2v": ("reference_to_video", 1, 9),
}
MUREKA_PURPOSES = {
    "lyrics": {"reference", "vocal", "melody"},
    "prompt": {"reference", "vocal"},
    "instrumental": {"instrumental"},
}
UPLOAD_TYPES = {
    "image/png": ("image", "png", 20 * 1024 * 1024),
    "image/jpeg": ("image", "jpg", 20 * 1024 * 1024),
    "image/webp": ("image", "webp", 20 * 1024 * 1024),
    "audio/mpeg": ("audio", "mp3", 50 * 1024 * 1024),
    "audio/wav": ("audio", "wav", 50 * 1024 * 1024),
    "audio/mp4": ("audio", "m4a", 50 * 1024 * 1024),
    "audio/midi": ("audio", "mid", 50 * 1024 * 1024),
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
DETAIL_ERROR_CODES = frozenset({
    "INVALID_ARGUMENT", "PERMISSION_DENIED", "INSUFFICIENT_CREDIT", "CONFLICT", "NOT_FOUND",
})
SECRET_KEY = re.compile(r"sk-[A-Za-z0-9_.*-]+")
HTTP_URL = re.compile(r"https?://[^\s\"'<>，。；！？（）【】]+", re.IGNORECASE)
BACKEND_CODE = re.compile(r"[A-Za-z0-9_.-]{1,80}")


def sanitize_error_text(value):
    if not isinstance(value, str):
        return ""
    text = re.sub(r"\s+", " ", CONTROL_CHARS.sub(" ", value)).strip()
    if not text:
        return ""
    text = HTTP_URL.sub("[地址]", text)
    homes = []
    with suppress(RuntimeError):
        home = Path.home()
        for candidate in (str(home), str(home.resolve())):
            cleaned = candidate.rstrip("/\\")
            if cleaned and cleaned not in ("/", "\\") and cleaned not in homes:
                homes.append(cleaned)
    for home in sorted(homes, key=len, reverse=True):
        text = re.sub(re.escape(home) + r"(?![A-Za-z0-9_.-])", "~", text)
    text = SECRET_KEY.sub("sk-***", text)
    return text[:300].strip()


def cli_error_message(code, base, error):
    if code not in DETAIL_ERROR_CODES:
        return base
    message = sanitize_error_text(error.get("message"))
    details = error.get("details")
    raw_code = details.get("backend_code") if isinstance(details, dict) else None
    cleaned_code = sanitize_error_text(raw_code)
    backend_code = cleaned_code if BACKEND_CODE.fullmatch(cleaned_code) else ""
    if message and backend_code:
        return f"{base}原因：{message}（{backend_code}）"
    if message:
        return f"{base}原因：{message}"
    if backend_code:
        return f"{base}原因：{backend_code}"
    return base


class BridgeError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def executable():
    configured = os.environ.get("CANVAS_UPDREAM_BIN")
    if configured:
        return shutil.which(str(Path(configured).expanduser()))
    return shutil.which("updream") or shutil.which(str(Path.home() / ".local" / "bin" / "updream"))


def cli(*args, timeout=28):
    binary = executable()
    if not binary:
        raise BridgeError(503, "未找到本机 UPdream CLI。")
    if not CLI_SLOTS.acquire(blocking=False):
        raise BridgeError(429, "UPdream CLI 正在处理其他请求。")
    http_timeout = max(1, timeout - 8)
    try:
        with TemporaryFile() as output:
            command = [binary, *args, f"--timeout-http={http_timeout}s"]
            try:
                result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=output,
                                        stderr=subprocess.DEVNULL, timeout=timeout)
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
                    code = error["code"]
                    known = CLI_ERRORS.get(code)
                    if known:
                        raise BridgeError(known[0], cli_error_message(code, known[1], error))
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
    if value not in MODEL_TYPES:
        raise BridgeError(400, "请选择受支持的 UPdream 生成类型。")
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
        if kind in ("image", "text", "audio"):
            maximum = row.get("max_reference_images", row.get("max_ref_images"))
            if type(maximum) is int and maximum >= 0:
                model["max_ref_images"] = maximum
        public.append(model)
    result = {"type": kind, "models": public}
    if kind == "audio":
        voices = []
        raw_voices = data.get("system_voices")
        if isinstance(raw_voices, list):
            for item in raw_voices:
                if not isinstance(item, dict) or not isinstance(item.get("voice_id"), str) or not item["voice_id"]:
                    continue
                voice = {key: item[key] for key in ("label", "lang", "voice_id") if isinstance(item.get(key), str)}
                preview = safe_url(item.get("preview_url"))
                if preview:
                    voice["previewUrl"] = preview
                voices.append(voice)
        result["voices"] = voices
    return result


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


class PreparedRequest(dict):
    """Hold internal estimate metadata outside the serialized request mapping."""

    def __init__(self, data, *, estimate_quantity=None):
        super().__init__(data)
        self.estimate_quantity = estimate_quantity


def number_range(detail, key):
    spec = detail.get(key)
    if isinstance(spec, list) and len(spec) == 2:
        low, high = spec
    elif isinstance(spec, dict):
        low, high = spec.get("min"), spec.get("max")
    else:
        return None
    if (type(low) in (int, float) and type(high) in (int, float)
            and isfinite(low) and isfinite(high) and low <= high):
        return low, high
    return None


def checked_number(body, detail, name, range_key, default, label, *, integer=False):
    value = body.get(name)
    if value is None:
        return None
    if integer:
        if type(value) is not int:
            raise BridgeError(400, f"{label}必须为整数。")
    elif type(value) not in (int, float) or not isfinite(value):
        raise BridgeError(400, f"{label}必须为有效数字。")
    bounds = number_range(detail, range_key)
    if bounds is not None and not bounds[0] <= value <= bounds[1]:
        raise BridgeError(400, f"{label}超出该模型允许范围（{bounds[0]} 至 {bounds[1]}）。")
    return None if value == default else value


def check_prompt_length(prompt, detail):
    limit = detail.get("max_prompt_length")
    if type(limit) is int and limit > 0 and len(prompt) > limit:
        raise BridgeError(400, f"该 UPdream 模型的提示词上限为 {limit} 字。")
    return prompt


def base_prompt(body, max_length=12000):
    prompt = body.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip() or "\0" in prompt or len(prompt) > max_length:
        raise BridgeError(400, f"请提供 1 到 {max_length} 字的提示词。")
    return prompt.strip()


def video_params(body, detail, references, audios):
    raw_type = body.get("generateType")
    if raw_type is None or raw_type == "":
        if len(references) > 1:
            raise BridgeError(400, "视频支持纯文本或单张首帧图。")
        generate_type = "i2v" if references else "t2v"
    else:
        if not isinstance(raw_type, str) or raw_type not in VIDEO_OPERATIONS:
            raise BridgeError(400, "不支持的 UPdream 视频生成模式。")
        generate_type = raw_type
    supported = detail.get("generate_types")
    if isinstance(supported, list) and supported and generate_type not in supported:
        raise BridgeError(400, "该 UPdream 视频模型不支持所选的参考方式。")

    op_name, default_img_min, default_img_max = VIDEO_OPERATIONS[generate_type]
    constraints = detail.get("operation_constraints")
    op_constraint = constraints.get(op_name) if isinstance(constraints, dict) else None
    if not isinstance(op_constraint, dict):
        op_constraint = {}
    combined = op_constraint.get("combined_min") if isinstance(op_constraint.get("combined_min"), dict) else None
    combined_types = combined.get("media_types") if combined and isinstance(combined.get("media_types"), list) else []
    combined_min = combined.get("min") if combined and type(combined.get("min")) is int and combined.get("min") > 0 else 0

    img_spec = op_constraint.get("images") if isinstance(op_constraint.get("images"), dict) else {}
    img_min = img_spec.get("min")
    if type(img_min) is not int or img_min < 0:
        img_min = 0 if (combined_min > 0 and "images" in combined_types) else default_img_min
    img_max = img_spec.get("max")
    if type(img_max) is not int or img_max < 0:
        img_max = default_img_max

    aud_spec = op_constraint.get("audios") if isinstance(op_constraint.get("audios"), dict) else {}
    aud_min = aud_spec.get("min")
    if type(aud_min) is not int or aud_min < 0:
        aud_min = 0
    aud_max = aud_spec.get("max")
    if type(aud_max) is not int or aud_max < 0:
        aud_max = 0

    if generate_type == "firstlast" and len(references) != 2:
        raise BridgeError(400, "首尾帧视频必须提供正好 2 张参考图。")
    if img_max == 0 and references:
        raise BridgeError(400, "该视频模式不支持参考图。")
    if len(references) < img_min:
        raise BridgeError(400, f"该视频模式至少需要 {img_min} 张参考图。")
    if len(references) > img_max:
        raise BridgeError(400, f"该视频模式最多支持 {img_max} 张参考图。")
    if aud_max == 0 and audios:
        raise BridgeError(400, "该视频模式不支持参考音频。")
    if len(audios) < aud_min:
        raise BridgeError(400, f"该视频模式至少需要 {aud_min} 个参考音频。")
    if len(audios) > aud_max:
        raise BridgeError(400, f"该视频模式最多支持 {aud_max} 个参考音频。")
    if combined_min > 0:
        counts = {"images": len(references), "audios": len(audios)}
        total_combined = sum(counts.get(item, 0) for item in set(combined_types) if isinstance(item, str))
        if total_combined < combined_min:
            raise BridgeError(400, f"该视频模式至少需要 {combined_min} 个参考素材。")
    max_total = detail.get("max_total_references")
    if type(max_total) is int and max_total > 0 and len(references) + len(audios) > max_total:
        raise BridgeError(400, f"该视频模型参考素材总数最多为 {max_total} 个。")
    if generate_type == "ref2v" and len(references) + len(audios) < 1:
        raise BridgeError(400, "参考生视频至少需要 1 个参考素材。")

    durations = detail.get("durations")
    if not isinstance(durations, list):
        durations = []
    valid_durations = [item for item in durations if type(item) is int]
    default_duration = detail.get("default_duration")
    if (type(default_duration) is not int
            or (default_duration <= 0 and default_duration != -1)
            or (default_duration == -1 and -1 not in valid_durations)
            or (durations and default_duration not in valid_durations)):
        default_duration = next((item for item in valid_durations if item > 0), 5)
    raw_duration = body.get("duration", default_duration)
    if (type(raw_duration) is int and raw_duration == -1) or raw_duration == "-1":
        if -1 not in valid_durations:
            raise BridgeError(400, "该 UPdream 模型不支持所选视频时长。")
        duration = -1
    else:
        duration = positive_integer(raw_duration, "视频时长", 60)
        if durations and duration not in valid_durations:
            raise BridgeError(400, "该 UPdream 模型不支持所选视频时长。")

    estimate_quantity = duration
    if duration == -1:
        positive_durations = [item for item in valid_durations if item > 0]
        if not positive_durations:
            raise BridgeError(400, "该 UPdream 视频模型缺少可用于报价的正数时长。")
        estimate_quantity = max(positive_durations)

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
    if generate_type == "i2v" and references:
        params["image"] = references[0]
    elif generate_type == "firstlast":
        params["image"] = references[0]
        params["last_image"] = references[1]
    elif generate_type == "multiframe":
        params["image"] = references[0]
        if len(references) > 1:
            params["reference_images"] = references[1:]
    elif generate_type == "ref2v":
        if references:
            params["reference_images"] = references
        if audios:
            params["audio_urls"] = audios
    return params, estimate_quantity


def text_params(detail, references, audios):
    if audios:
        raise BridgeError(400, "文本生成不支持参考音频。")
    params = {}
    if references:
        if detail.get("supports_image") is not True:
            raise BridgeError(400, "该 UPdream 文本模型不支持参考图。")
        maximum = detail.get("max_reference_images", detail.get("max_ref_images"))
        if type(maximum) is int and maximum >= 0 and len(references) > maximum:
            raise BridgeError(400, f"该 UPdream 模型最多支持 {maximum} 张参考图。")
        params["reference_images"] = references
    return params


def audio_params(body, detail, references, audios):
    audio_format = choice(body, detail, "format", "audio_formats", "default_format")
    if detail.get("supports_voice") is True:
        if references:
            raise BridgeError(400, "语音合成模型不支持参考图。")
        if audios:
            raise BridgeError(400, "语音合成模型不支持参考音频。")
        voice_id = body.get("voiceId")
        if (not isinstance(voice_id, str) or not 1 <= len(voice_id) <= 200
                or not voice_id.strip() or CONTROL_CHARS.search(voice_id)):
            raise BridgeError(400, "请提供有效的音色 ID（1 到 200 个非控制字符）。")
        params = {
            "voice_id": voice_id,
            "speed": checked_number(body, detail, "speed", "speed_range", 1, "语速"),
            "vol": checked_number(body, detail, "vol", "vol_range", 1, "音量"),
            "pitch": checked_number(body, detail, "pitch", "pitch_range", 0, "音调", integer=True),
            "audio_format": audio_format,
        }
        emotion = body.get("emotion")
        if emotion is not None and emotion != "":
            emotions = detail.get("emotions")
            if not isinstance(emotion, str) or not isinstance(emotions, list) or emotion not in emotions:
                raise BridgeError(400, "该语音模型不支持所选的情绪。")
            params["emotion"] = emotion
        return params

    if references and audios:
        raise BridgeError(400, "该音频模型不能同时提供参考图和参考音频。")
    params = {"operation": "generate", "audio_format": audio_format}
    if audios:
        if detail.get("supports_reference_audio") is not True:
            raise BridgeError(400, "该音频模型不支持参考音频。")
        max_aud = detail.get("max_reference_audios", detail.get("max_ref_audios"))
        if type(max_aud) is int and max_aud >= 0 and len(audios) > max_aud:
            raise BridgeError(400, f"该音频模型最多支持 {max_aud} 个参考音频。")
        params["reference_audios"] = audios
    if references:
        if detail.get("supports_reference_image") is not True:
            raise BridgeError(400, "该音频模型不支持参考图。")
        max_img = detail.get("max_reference_images", detail.get("max_ref_images"))
        img_limit = min(1, max_img) if type(max_img) is int and max_img >= 0 else 1
        if len(references) > img_limit:
            raise BridgeError(400, "该音频模型最多支持 1 张参考图。" if img_limit == 1 else "该音频模型不支持参考图。")
        params["reference_image"] = references[0]
    return params


def music_request(body, detail, model_id, references, audios):
    if references:
        raise BridgeError(400, "音乐模型不支持参考图。")
    if audios:
        raise BridgeError(400, "音乐模型请使用 audioRefs 提供参考音频。")
    raw_prompt = body.get("prompt", "")
    if raw_prompt is None:
        raw_prompt = ""
    if not isinstance(raw_prompt, str) or "\0" in raw_prompt:
        raise BridgeError(400, "音乐提示词无效。")
    prompt = raw_prompt.strip()

    instrumental = body.get("instrumental", False)
    if type(instrumental) is not bool:
        raise BridgeError(400, "纯音乐选项必须为布尔值。")
    if instrumental and detail.get("supports_instrumental") is not True:
        raise BridgeError(400, "该音乐模型不支持纯音乐模式。")

    raw_lyrics = body.get("lyrics", "")
    if raw_lyrics is None:
        raw_lyrics = ""
    if not isinstance(raw_lyrics, str) or "\0" in raw_lyrics:
        raise BridgeError(400, "歌词无效。")
    lyrics = "" if instrumental else raw_lyrics.strip()

    audio_refs = body.get("audioRefs", [])
    if not isinstance(audio_refs, list):
        raise BridgeError(400, "音乐参考音频列表格式无效。")

    if model_id in ("music-2.6", "music-2.6-free"):
        if audio_refs:
            raise BridgeError(400, "该音乐模型不支持参考音频。")
        if not prompt or len(prompt) > 2000:
            raise BridgeError(400, "请提供 1 到 2000 字的音乐提示词。")
        if not instrumental:
            if not lyrics or len(lyrics) > 3500:
                raise BridgeError(400, "非纯音乐模式下请提供 1 到 3500 字的歌词。")
        params = {}
        if lyrics:
            params["lyrics"] = lyrics
        if instrumental:
            params["is_instrumental"] = True
        return prompt, params

    if model_id == "happyshrimp-2.0":
        prompt_limit = detail.get("max_prompt_length")
        if type(prompt_limit) is not int or prompt_limit <= 0:
            prompt_limit = 5000
        if not prompt or len(prompt) > prompt_limit:
            raise BridgeError(400, f"请提供 1 到 {prompt_limit} 字的音乐提示词。")
        lyrics_limit = detail.get("max_lyrics_length")
        if type(lyrics_limit) is not int or lyrics_limit <= 0:
            lyrics_limit = 5000
        if len(lyrics) > lyrics_limit:
            raise BridgeError(400, f"歌词最多 {lyrics_limit} 字。")
        raw_title = body.get("title", "")
        if raw_title is None:
            raw_title = ""
        if not isinstance(raw_title, str) or CONTROL_CHARS.search(raw_title):
            raise BridgeError(400, "歌曲标题无效。")
        title = raw_title.strip()
        if len(title) > 50:
            raise BridgeError(400, "歌曲标题最多 50 字。")
        max_aud = detail.get("max_reference_audios", detail.get("max_ref_audios"))
        if type(max_aud) is int and max_aud >= 0 and len(audio_refs) > max_aud:
            raise BridgeError(400, f"该音乐模型最多支持 {max_aud} 个参考音频。")
        if len(audio_refs) > 10:
            raise BridgeError(400, "音乐参考音频最多 10 个。")
        ref_audios = []
        for item in audio_refs:
            url = safe_url(item.get("url")) if isinstance(item, dict) else None
            if not url:
                raise BridgeError(400, "音乐参考音频必须是有效的公网 HTTPS 地址。")
            ref_audios.append({"url": url, "tags": []})
        params = {"ref_audios": ref_audios}
        if lyrics:
            params["lyrics"] = lyrics
        if title:
            params["title"] = title
        return prompt, params

    if model_id == "mureka-9.6":
        mode = "instrumental" if instrumental else ("lyrics" if lyrics else "prompt")
        prompt_limit = 2000 if mode == "prompt" else 1024
        if len(prompt) > prompt_limit:
            raise BridgeError(400, f"当前模式下音乐提示词最多 {prompt_limit} 字。")
        if len(lyrics) > 5000:
            raise BridgeError(400, "歌词最多 5000 字。")

        max_aud = detail.get("max_reference_audios", detail.get("max_ref_audios"))
        aud_limit = min(2, max_aud) if type(max_aud) is int and max_aud >= 0 else 2
        if len(audio_refs) > aud_limit:
            raise BridgeError(400, f"该音乐模型最多支持 {aud_limit} 个参考音频。")

        allowed_purposes = MUREKA_PURPOSES[mode]
        seen_purposes = set()
        ref_audios = []
        for item in audio_refs:
            if not isinstance(item, dict):
                raise BridgeError(400, "音乐参考音频格式无效。")
            url = safe_url(item.get("url"))
            purpose = item.get("purpose")
            if not url:
                raise BridgeError(400, "音乐参考音频必须是有效的公网 HTTPS 地址。")
            if not isinstance(purpose, str) or purpose not in allowed_purposes:
                raise BridgeError(400, "当前音乐模式不支持所选的参考音频用途。")
            if purpose in seen_purposes:
                raise BridgeError(400, "参考音频用途不能重复。")
            seen_purposes.add(purpose)
            ref_audios.append({"url": url, "purpose": purpose})

        if "melody" in seen_purposes:
            if prompt:
                raise BridgeError(400, "旋律参考不能与提示词同时使用。")
            if len(ref_audios) > 1:
                raise BridgeError(400, "旋律参考不能与其他参考音频同时使用。")
        if prompt:
            if mode == "instrumental" and "instrumental" in seen_purposes:
                raise BridgeError(400, "纯音乐模式下有提示词时不能带参考音频。")
            if mode == "lyrics" and "reference" in seen_purposes:
                raise BridgeError(400, "歌词模式下有提示词时不能带风格参考音频。")
        if not prompt and not lyrics and not (seen_purposes & {"reference", "instrumental"}):
            raise BridgeError(400, "请填写提示词、歌词，或提供参考音频。")

        raw_duration = body.get("duration")
        duration = None
        if raw_duration is not None:
            if ref_audios:
                raise BridgeError(400, "使用参考音频时不能指定音乐时长。")
            if type(raw_duration) is not int:
                raise BridgeError(400, "音乐时长必须为整数。")
            min_dur = detail.get("min_duration")
            max_dur = detail.get("max_duration")
            if type(min_dur) is not int or min_dur <= 0:
                min_dur = 120
            if type(max_dur) is not int or max_dur < min_dur:
                max_dur = 300
            if not min_dur <= raw_duration <= max_dur:
                raise BridgeError(400, f"音乐时长须在 {min_dur} 到 {max_dur} 秒之间。")
            duration = raw_duration

        raw_gender = body.get("gender")
        gender = None
        if raw_gender is not None and raw_gender != "":
            if mode != "lyrics":
                raise BridgeError(400, "仅歌词模式支持指定人声性别。")
            if raw_gender not in ("male", "female"):
                raise BridgeError(400, "人声性别仅支持 male 或 female。")
            gender = raw_gender

        raw_styles = body.get("styles")
        styles = []
        if raw_styles is not None:
            if not isinstance(raw_styles, list):
                raise BridgeError(400, "音乐风格必须为列表。")
            if raw_styles:
                if mode != "prompt":
                    raise BridgeError(400, "仅提示词模式支持指定音乐风格。")
                allowed_styles = detail.get("styles")
                if (not isinstance(allowed_styles, list)
                        or not all(isinstance(style, str) and style in allowed_styles for style in raw_styles)):
                    raise BridgeError(400, "所选音乐风格不受该模型支持。")
                styles = raw_styles

        params = {}
        if lyrics:
            params["lyrics"] = lyrics
        if instrumental:
            params["is_instrumental"] = True
        if ref_audios:
            params["ref_audios"] = ref_audios
        if duration is not None:
            params["duration"] = duration
        if gender:
            params["gender"] = gender
        if styles:
            params["styles"] = styles
        return prompt, params

    if audio_refs:
        raise BridgeError(400, "该音乐模型不支持参考音频。")
    if not prompt or len(prompt) > 2000:
        raise BridgeError(400, "请提供 1 到 2000 字的音乐提示词。")
    if len(lyrics) > 3500:
        raise BridgeError(400, "歌词最多 3500 字。")
    params = {}
    if lyrics:
        params["lyrics"] = lyrics
    if instrumental:
        params["is_instrumental"] = True
    return prompt, params


def generation_request(body):
    kind = model_type(body.get("type"))
    project = identifier(body.get("projectId"), PROJECT_ID, "项目 ID")
    team = body.get("teamId")
    if team == "0":
        team = ""
    if team is not None and team != "":
        identifier(team, PROJECT_ID, "团队 ID")
    model_id = identifier(body.get("model"), MODEL_ID, "模型 ID")
    if kind == "music" and model_id in ("music-cover", "music-cover-free"):
        raise BridgeError(400, "此翻唱模型需要的参考音频参数尚未确认，暂不支持。")
    prompt = None if kind == "music" else base_prompt(body, 10000 if kind == "text" else 12000)
    references = body.get("referenceUrls", [])
    if not isinstance(references, list) or len(references) > 50 or not all(safe_url(url) for url in references):
        raise BridgeError(400, "参考图必须是有效的公网 HTTPS 地址，最多 50 张。")
    if len(set(references)) != len(references):
        raise BridgeError(400, "参考图地址不能重复。")
    audios = body.get("audioUrls", [])
    if not isinstance(audios, list) or len(audios) > 10 or not all(safe_url(url) for url in audios):
        raise BridgeError(400, "参考音频必须是有效的公网 HTTPS 地址，最多 10 个。")
    if len(set(audios)) != len(audios):
        raise BridgeError(400, "参考音频地址不能重复。")
    raw_output_format = body.get("outputFormat")
    if raw_output_format is None or raw_output_format == "":
        output_format = ""
    elif kind != "image":
        raise BridgeError(400, "仅图片生成支持指定输出格式。")
    elif not isinstance(raw_output_format, str) or raw_output_format not in ("transparent", "svg"):
        raise BridgeError(400, "不支持的 UPdream 输出格式。")
    else:
        output_format = raw_output_format
    detail = cli("model", "get", model_id, "--type=" + kind).get("model")
    if not isinstance(detail, dict) or detail.get("value") != model_id:
        raise BridgeError(404, "找不到指定的 UPdream 模型，请重新选择。")
    estimate_quantity = None
    if kind == "image":
        if audios:
            raise BridgeError(400, "图片生成不支持参考音频。")
        if len(references) > 16:
            raise BridgeError(400, "图片生成最多支持 16 张参考图。")
        prompt = check_prompt_length(prompt, detail)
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
        formats = detail.get("output_formats")
        if output_format == "transparent":
            if detail.get("supports_transparency") is not True:
                raise BridgeError(400, "此 UPdream 模型不支持透明背景。")
            params["transparent_background"] = True
            if isinstance(formats, list) and "png" in formats:
                params["output_format"] = "png"
        elif output_format == "svg":
            if not isinstance(formats, list) or "svg" not in formats:
                raise BridgeError(400, "此 UPdream 模型不支持 SVG 输出。")
            params["output_format"] = "svg"
    elif kind == "video":
        prompt = check_prompt_length(prompt, detail)
        params, estimate_quantity = video_params(body, detail, references, audios)
    elif kind == "text":
        prompt = check_prompt_length(prompt, detail)
        params = text_params(detail, references, audios)
    elif kind == "audio":
        prompt = check_prompt_length(prompt, detail)
        params = audio_params(body, detail, references, audios)
    else:
        prompt, params = music_request(body, detail, model_id, references, audios)
    return PreparedRequest(
        {"type": kind, "projectId": project, "teamId": team or "",
         "model": model_id, "prompt": prompt,
         "params": {key: value for key, value in params.items() if value is not None}},
        estimate_quantity=estimate_quantity,
    )


def estimate(request):
    # The official CLI has no estimate command. Keep authentication inside this server.
    kind = request["type"]
    if kind == "image" and request["model"] == "midjourney":
        return None
    if kind not in ("image", "video"):
        return None
    subject = "图片" if kind == "image" else "视频"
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
        raise BridgeError(401, f"UPdream CLI 未登录，无法预估{subject}积分。")
    if not isinstance(base, str) or base.rstrip("/") != API_URL:
        raise BridgeError(503, f"当前 UPdream 环境无法预估{subject}积分。")
    params = request["params"]
    if kind == "image":
        raw_quantity = params.get("num_images")
        quantity = raw_quantity if type(raw_quantity) is int and raw_quantity > 0 else 1
        resolution = params.get("image_resolution")
        image_quality = params.get("image_quality")
        if resolution and image_quality:
            quality = f"{resolution}/{image_quality}"
        else:
            quality = resolution or image_quality or "720p"
        num_ref_images = len(params["reference_images"]) if isinstance(params.get("reference_images"), list) else 0
        query = {
            "service_type": "IMAGE", "model_name": request["model"], "quantity": quantity,
            "quality": quality, "num_ref_images": num_ref_images,
            "has_sound": 0, "has_ref_video": 0,
        }
    else:
        quantity = params["duration"]
        if quantity == -1:
            quantity = getattr(request, "estimate_quantity", None)
            if type(quantity) is not int or quantity <= 0:
                raise BridgeError(400, "该 UPdream 视频模型缺少可用于报价的正数时长。")
        num_ref_images = (
            int("image" in params)
            + int("last_image" in params)
            + (len(params["reference_images"]) if isinstance(params.get("reference_images"), list) else 0)
        )
        query = {
            "service_type": "VIDEO", "model_name": request["model"], "quantity": quantity,
            "quality": params.get("resolution", "720p"), "generate_type": params["generate_type"],
            "num_ref_images": num_ref_images,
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
            raise BridgeError(429, f"UPdream {subject}报价请求过多，请稍后重试。")
        if response.status != 200:
            raise BridgeError(502, f"UPdream 未返回{subject}积分报价。")
        raw = response.read(65537)
        result = json.loads(raw) if len(raw) <= 65536 else None
    except TimeoutError:
        raise BridgeError(504, f"UPdream {subject}积分预估超时。") from None
    except (OSError, HTTPException, ValueError, RecursionError):
        raise BridgeError(502, f"UPdream {subject}积分预估失败。") from None
    finally:
        connection.close()
    data = result.get("data", result) if isinstance(result, dict) and result.get("ok") is not False else None
    credits = data.get("estimated_credits") if isinstance(data, dict) else None
    if type(credits) not in (int, float) or not 0 <= credits <= 10**9 or not isfinite(credits):
        raise BridgeError(502, f"UPdream 未返回有效的{subject}积分报价。")
    return credits


def prepare(body):
    request = generation_request(body)
    if request["type"] == "video":
        credits = estimate(request)
    elif request["type"] == "image":
        try:
            credits = estimate(request)
        except BridgeError as error:
            if error.status == 401:
                raise
            credits = None
    else:
        credits = None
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
        subject = "图片报价" if request["type"] == "image" else "视频报价"
        try:
            updated = estimate(request)
        except BridgeError as error:
            if error.status >= 500:
                raise BridgeError(409, f"未能复核 UPdream {subject}，请重新预估并确认。") from None
            raise
        if updated is None:
            raise BridgeError(409, f"未能复核 UPdream {subject}，请重新预估并确认。")
        if updated > quoted:
            raise BridgeError(409, f"UPdream {subject}已增加，请重新预估并确认。")
    args = ["generate", request["type"], "--project=" + request["projectId"]]
    if request["prompt"]:
        args.append("--prompt=" + request["prompt"])
    args.extend(["--model=" + request["model"],
                 "--idempotency-key=" + ticket, *team_arguments(request["teamId"])])
    params_path = None
    try:
        if request["params"]:
            try:
                # 通过临时 JSON 文件传参，避免官方 CLI 给 --param 字符串多套一层引号。
                with NamedTemporaryFile(
                    mode="w", encoding="utf-8", prefix="updream-params-", suffix=".json", delete=False,
                ) as temp:
                    params_path = os.path.abspath(temp.name)
                    json.dump(request["params"], temp, ensure_ascii=False)
            except (OSError, TypeError, ValueError):
                raise BridgeError(503, "无法写入 UPdream 参数临时文件。") from None
            args.append("--params-json=" + params_path)
        try:
            data = cli(*args)
        except BridgeError as error:
            if error.status in (502, 504):
                raise BridgeError(error.status, f"UPdream 提交状态未确认，请先到项目核对。请求标识 {ticket}。") from None
            raise
    finally:
        if params_path is not None:
            with suppress(OSError):
                os.unlink(params_path)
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
    text = data.get("result_text")
    result_text = text[:200000] if isinstance(text, str) else ""
    return {"taskId": task_id, "status": data.get("status"), "resultUrls": urls, "resultText": result_text}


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
        if header[8:12].startswith(b"M4A"):
            return "audio/mp4"
        return "video/mp4"
    if header.startswith(b"\x1a\x45\xdf\xa3"):
        return "video/webm"
    if header[:4] == b"RIFF" and header[8:12] == b"WAVE":
        return "audio/wav"
    if header.startswith(b"OggS"):
        return "audio/ogg"
    if header.startswith(b"fLaC"):
        return "audio/flac"
    if header.startswith(b"MThd"):
        return "audio/midi"
    if header.startswith(b"ID3") or (len(header) >= 2 and header[0] == 0xFF and (header[1] & 0xE0) == 0xE0):
        return "audio/mpeg"
    return None


def upload_asset(query, source_path, size):
    project = identifier(query.get("project"), PROJECT_ID, "项目 ID")
    team_args = team_arguments(query.get("team"))
    source = Path(source_path)
    with source.open("rb") as stream:
        header = stream.read(32)
    detected = media_type(header)
    spec = UPLOAD_TYPES.get(detected)
    if spec is None:
        raise BridgeError(415, "仅支持上传 PNG、JPEG、WebP 图片或 MP3、WAV、M4A、MIDI 音频。")
    asset_type, ext, max_bytes = spec
    if type(size) is not int or size <= 0:
        raise BridgeError(400, "上传文件不能为空。")
    if size > max_bytes:
        raise BridgeError(413, f"上传文件超过 {max_bytes // (1024 * 1024)} MiB 上限。")

    raw_name = query.get("name", "")
    base = re.split(r"[/\\]", raw_name)[-1] if isinstance(raw_name, str) else ""
    base = CONTROL_CHARS.sub("", base).strip()
    if "." in base:
        base = base.rsplit(".", 1)[0]
    stem = base.strip(" .")[:40].strip() or "画布素材"
    asset_name = f"{stem}-{uuid4().hex[:8]}.{ext}"

    if not UPLOAD_SLOTS.acquire(blocking=False):
        raise BridgeError(429, "本机正在上传其他 UPdream 素材，请稍后重试。")
    try:
        typed_path = source.with_name(f"asset.{ext}")
        if source != typed_path:
            source.replace(typed_path)
        try:
            data = cli("asset", "upload", str(typed_path), f"--type={asset_type}",
                       "--name=" + asset_name, "--project=" + project, *team_args, timeout=180)
        except BridgeError as error:
            if error.status in (502, 504):
                raise BridgeError(error.status, "上传状态未确认，请重新上传。") from None
            raise
    finally:
        UPLOAD_SLOTS.release()

    if isinstance(data.get("data"), dict) and not isinstance(data.get("asset"), dict):
        data = data["data"]
    asset = data.get("asset")
    if not isinstance(asset, dict):
        raise BridgeError(502, "UPdream 未返回上传素材信息。")
    url = safe_url(asset.get("url"))
    if not url:
        raise BridgeError(502, "UPdream 返回的素材链接无效。")
    raw_id = asset.get("asset_id", asset.get("id"))
    asset_id = str(raw_id) if isinstance(raw_id, (str, int)) and not isinstance(raw_id, bool) else ""
    return {"url": url, "assetId": asset_id, "type": asset_type, "name": asset_name}


SVG_MAX_BYTES = 4 * 1024 * 1024
SVG_SNIFF_BYTES = 4096


def _skip_svg_doctype(data, pos):
    n = len(data)
    i = pos + 9
    while i < n and data[i] in b" \t\r\n":
        i += 1
    if not (data[i:i + 3] == b"svg" and i + 3 < n and data[i + 3] in b" \t\r\n[>"):
        return -1
    i += 3
    quote = 0
    in_subset = False
    while i < n:
        ch = data[i]
        if quote:
            if ch == quote:
                quote = 0
            i += 1
        elif in_subset:
            if data.startswith(b"<!--", i):
                end = data.find(b"-->", i + 4)
                if end < 0:
                    return -1
                i = end + 3
            elif ch in (34, 39):
                quote = ch
                i += 1
            elif ch == 93:
                in_subset = False
                i += 1
            else:
                i += 1
        else:
            if ch in (34, 39):
                quote = ch
                i += 1
            elif ch == 91:
                in_subset = True
                i += 1
            elif ch == 62:
                return i + 1
            elif ch == 60:
                return -1
            else:
                i += 1
    return -1


def is_svg(data):
    if not data:
        return False
    pos = 3 if data.startswith(b"\xef\xbb\xbf") else 0
    n = len(data)
    saw_xml_decl = False
    saw_doctype = False
    while pos < n:
        while pos < n and data[pos] in b" \t\r\n":
            pos += 1
        if pos >= n:
            return False
        if not saw_xml_decl and not saw_doctype and data.startswith(b"<?xml", pos):
            if pos + 5 >= n or data[pos + 5] not in b" \t\r\n":
                return False
            end = data.find(b"?>", pos + 6)
            if end < 0:
                return False
            pos = end + 2
            saw_xml_decl = True
        elif data.startswith(b"<!--", pos):
            end = data.find(b"-->", pos + 4)
            if end < 0:
                return False
            pos = end + 3
        elif not saw_doctype and data.startswith(b"<!DOCTYPE", pos):
            if pos + 9 >= n or data[pos + 9] not in b" \t\r\n":
                return False
            end = _skip_svg_doctype(data, pos)
            if end < 0:
                return False
            pos = end
            saw_doctype = True
        else:
            break
    if not data.startswith(b"<svg", pos):
        return False
    next_pos = pos + 4
    return next_pos < n and data[next_pos] in b" \t\r\n>/"


def read_up_to(response, buffer, target_size, deadline):
    while len(buffer) < target_size:
        if monotonic() > deadline:
            raise BridgeError(504, "下载 UPdream 结果超时。")
        chunk = response.read(target_size - len(buffer))
        if not chunk:
            return True
        buffer.extend(chunk)
    return False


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
            client.request("GET", path, headers={"Accept": "image/*, video/*, audio/*"})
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
            expected_size = None
            if expected:
                if not re.fullmatch(r"[0-9]{1,12}", expected):
                    raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
                expected_size = int(expected)
                if expected_size > limit:
                    raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
            buffer = bytearray()
            eof = read_up_to(response, buffer, min(32, limit + 1), deadline)
            if len(buffer) > limit:
                raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
            kind = media_type(bytes(buffer))
            if kind is None:
                if not eof:
                    eof = read_up_to(response, buffer, min(SVG_SNIFF_BYTES, limit + 1), deadline)
                if len(buffer) > limit:
                    raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
                if is_svg(bytes(buffer)):
                    kind = "image/svg+xml"
            if kind is None:
                raise BridgeError(415, "UPdream 结果不是受支持的图片、视频或音频。")
            effective_limit = min(limit, SVG_MAX_BYTES) if kind == "image/svg+xml" else limit
            if (expected_size is not None and expected_size > effective_limit) or len(buffer) > effective_limit:
                raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
            size = len(buffer)
            with target.open("xb") as stream:
                stream.write(buffer)
                while not eof:
                    if monotonic() > deadline:
                        raise BridgeError(504, "下载 UPdream 结果超时。")
                    chunk = response.read(min(256 * 1024, effective_limit + 1 - size))
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > effective_limit:
                        raise BridgeError(413, "UPdream 单个结果超过本机导入大小上限。")
                    stream.write(chunk)
            if expected_size is not None and size != expected_size:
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
