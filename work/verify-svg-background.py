"""Offline SVG generation contract tests with in-memory HTTP and a mocked Codex CLI."""

from contextlib import contextmanager
from http.client import HTTPResponse
from io import BytesIO
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch
from xml.etree import ElementTree


WORK = Path(__file__).resolve().parent
PREVIEW = runpy.run_path(str(WORK.parent / "outputs" / "preview-canvas.py"))["Preview"]
CONFIG = PREVIEW.do_POST.__globals__
VALIDATE = CONFIG["validated_vector_image"]
NAMESPACE = CONFIG["SVG_NAMESPACE"]
WIDTH, HEIGHT = 100, 80
SUBJECT = '<circle id="subject" cx="50" cy="40" r="10" fill="#123456"/>'
BACKDROP = '<rect id="backdrop" x="0" y="0" width="100" height="80" fill="#abcdef"/>'
WHITE_RECT = {"x": "0", "y": "0", "width": "100", "height": "80", "fill": "#ffffff"}


def svg(content, viewbox="0 0 100 80"):
    return f'<svg xmlns="{NAMESPACE}" viewBox="{viewbox}">{content}</svg>'


def parsed_result(body):
    assert VALIDATE(body.decode("utf-8"), WIDTH, HEIGHT) == body
    return ElementTree.fromstring(body)


def post(**output_options):
    body = json.dumps({
        "prompt": "Draw a circle", "processing": {"colorCorrection": True},
        "output": {"width": WIDTH, "height": HEIGHT, "format": "svg", **output_options},
    }).encode()
    request = (
        "POST /generate HTTP/1.1\r\nHost: 127.0.0.1:9\r\nOrigin: http://127.0.0.1:9\r\n"
        f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n"
    ).encode() + body
    connection = Mock()
    connection.makefile.return_value = BytesIO(request)
    received = bytearray()
    connection.sendall.side_effect = received.extend
    PREVIEW(connection, ("127.0.0.1", 12345), SimpleNamespace(server_port=9))
    reply = Mock()
    reply.makefile.return_value = BytesIO(received)
    with HTTPResponse(reply) as response:
        response.begin()
        return response.status, response.headers, response.read()


def check_route(directory):
    model_reply = ""
    prompts = []
    color_correction = Mock(wraps=CONFIG["apply_reference_colors"])

    @contextmanager
    def fake_codex(command, **_):
        assert command[0] == "/mock/codex" and command[-1] == "-"
        output = Path(command[command.index("--output-last-message") + 1])

        def communicate(*, input, timeout):
            prompts.append(input.decode("utf-8"))
            output.write_text(json.dumps({"svg": model_reply}), encoding="utf-8")

        yield SimpleNamespace(communicate=communicate, returncode=0)

    with (
        patch.dict(CONFIG, {"CACHE": directory, "apply_reference_colors": color_correction}),
        patch.object(CONFIG["shutil"], "which", return_value="/mock/codex"),
        patch.object(CONFIG["subprocess"], "Popen", fake_codex),
    ):
        model_reply = svg(f"<title>Demo</title>{BACKDROP}{SUBJECT}")
        status, headers, body = post(background="transparent")
        assert status == 200 and headers.get_content_type() == "image/svg+xml", (status, body)
        assert headers["X-Canvas-Transparency"] == "native"
        artwork = parsed_result(body)
        assert [child.get("id") for child in artwork] == [None, "subject"]
        assert "Use a transparent background" in prompts[-1]
        assert "Do not draw any full-canvas rect or path" in prompts[-1]
        assert color_correction.call_args.args[-1] is False

        model_reply = svg(SUBJECT)
        for options in ({"background": "opaque"}, {}):
            status, headers, body = post(**options)
            assert status == 200 and headers.get_content_type() == "image/svg+xml", (status, body)
            assert "X-Canvas-Transparency" not in headers
            artwork = parsed_result(body)
            assert artwork[0].tag == f"{{{NAMESPACE}}}rect" and artwork[0].attrib == WHITE_RECT
            assert artwork[1].get("id") == "subject"
            assert "first drawing element must be an opaque background rect" in prompts[-1]
            assert 'x="0", y="0", width="100", and height="80"' in prompts[-1]
            assert "pure white (#ffffff)" in prompts[-1]

        for invalid in ("foo", None):
            status, headers, body = post(background=invalid)
            assert status == 400 and json.loads(body) == {"error": "SVG 背景请选择透明或不透明。"}
            assert "X-Canvas-Transparency" not in headers
        assert len(prompts) == 3

        model_reply = svg(BACKDROP)
        status, headers, body = post(background="transparent")
        assert status == 502 and "X-Canvas-Transparency" not in headers, (status, body)
    print("Verified SVG prompts, transparent header, default and explicit opaque fallback, and invalid backgrounds.")


def check_background_detection():
    ns = {"svg": NAMESPACE}
    almost_full = '<rect id="backdrop" x="-1" width="99%" height="78.4px" fill="#abcdef"/>'
    grouped = svg(f'<defs/><g><desc>Layer</desc>{almost_full}{SUBJECT}</g>')
    artwork = parsed_result(VALIDATE(grouped, WIDTH, HEIGHT, "transparent"))
    assert artwork.find("svg:g/svg:rect", ns) is None
    assert artwork.find("svg:g/svg:circle", ns).get("id") == "subject"

    normalized = svg(BACKDROP.replace('width="100" height="80"', 'width="50" height="40"') + SUBJECT,
                     viewbox="0 0 50 40")
    artwork = parsed_result(VALIDATE(normalized, WIDTH, HEIGHT, "transparent"))
    assert artwork.find("svg:g/svg:rect", ns) is None

    for unchanged in (
        svg(BACKDROP.replace('width="100"', 'width="97"') + SUBJECT),
        svg(BACKDROP.replace('x="0"', 'x="-8"') + SUBJECT),
        svg(SUBJECT + BACKDROP),
        svg(f'<g transform="scale(0.5)">{BACKDROP}</g>{SUBJECT}'),
        *(svg(BACKDROP.replace("#abcdef", fill) + SUBJECT)
          for fill in ("none", "transparent", "#abcdef00", "rgba(1, 2, 3, 0)")),
        svg(f'<g opacity="0">{BACKDROP}</g>{SUBJECT}'),
    ):
        assert VALIDATE(unchanged, WIDTH, HEIGHT, "transparent") == VALIDATE(unchanged, WIDTH, HEIGHT)

    existing = svg(f'<defs/><g>{BACKDROP}{SUBJECT}</g>')
    assert VALIDATE(existing, WIDTH, HEIGHT, "opaque") == VALIDATE(existing, WIDTH, HEIGHT)
    translucent = svg(BACKDROP.replace("#abcdef", "#abcdef80") + SUBJECT)
    artwork = parsed_result(VALIDATE(translucent, WIDTH, HEIGHT, "opaque"))
    assert artwork[0].attrib == WHITE_RECT and artwork[1].get("id") == "backdrop"
    print("Verified first-layer and normalized viewBox cleanup, size thresholds, and preservation of other shapes.")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="svg-background-") as temporary:
        check_route(Path(temporary))
    check_background_detection()
