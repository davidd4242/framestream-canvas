from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import json
import runpy
import struct
import subprocess
import zlib


WORK = Path(__file__).resolve().parent
PREVIEW = runpy.run_path(str(WORK.parent / 'outputs' / 'preview-canvas.py'))['Preview']
CONFIG = PREVIEW.do_POST.__globals__
WIDTH, HEIGHT = 96, 64


def fixture(directory, name, background, foreground):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    def pixel(x, y):
        return bytes(foreground if 20 <= x < 72 and 12 <= y < 56 else background)

    pixels = b''.join(b'\0' + b''.join(pixel(x, y) for x in range(WIDTH)) for y in range(HEIGHT))
    header = struct.pack('>IIBBBBB', WIDTH, HEIGHT, 8, 6, 0, 0, 0)
    path = directory / name
    path.write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b''))
    return path


def pixels(path):
    return subprocess.check_output([CONFIG['find_ffmpeg'](), '-v', 'error', '-i', str(path),
                                    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])


with TemporaryDirectory(dir=WORK) as temporary:
    directory = Path(temporary)
    native = fixture(directory, 'native.png', (0, 0, 0, 0), (245, 121, 48, 254))
    matte = fixture(directory, 'matte.png', (0, 255, 0, 255), (245, 121, 48, 255))
    opaque = fixture(directory, 'opaque.png', (242, 242, 242, 255), (245, 121, 48, 255))
    CONFIG['CACHE'] = directory
    calls = []
    scenario = 'native'

    def fake_image(output, prompt, width, height, references, background=None):
        calls.append(background)
        if background == 'transparent':
            assert 'Alpha 通道' in prompt and '#00FF00' not in prompt
            if scenario == 'unsupported':
                raise CONFIG['model_failure']('Transparent background is not supported.', 400)
            if scenario == 'denied':
                raise CONFIG['model_failure']('Rate limit reached.', 429)
            sample = opaque if scenario == 'opaque' else native
        else:
            assert background == 'opaque' and '#00FF00' in prompt
            assert not (output / 'generated.png').exists()
            sample = matte
        result = output / 'generated.png'
        result.write_bytes(sample.read_bytes())
        return result

    CONFIG['request_model_image'] = fake_image
    server = ThreadingHTTPServer(('127.0.0.1', 0), PREVIEW)
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    try:
        request = Request(origin + '/generate', json.dumps({
            'prompt':'橙色图标','output':{'width':WIDTH,'height':HEIGHT,'format':'png','background':'transparent'},
        }).encode(), {'Origin':origin, 'Content-Type':'application/json'})
        for scenario, expected_calls, expected_mode in [
            ('native',['transparent'],'native'),
            ('unsupported',['transparent','opaque'],'matte'),
            ('opaque',['transparent','opaque'],'matte'),
        ]:
            calls.clear()
            with urlopen(request,timeout=15) as response:
                assert response.headers.get('X-Canvas-Transparency') == expected_mode
                result = directory / 'received.png'
                result.write_bytes(response.read())
            assert calls==expected_calls, (scenario,calls)
            rgba = pixels(result)
            assert rgba[3]==0 and rgba[(32*WIDTH+45)*4+3]>=250
            if scenario == 'native':
                assert rgba == pixels(native)
        scenario = 'denied'
        calls.clear()
        try:
            urlopen(request,timeout=15)
        except HTTPError as error:
            assert error.code == 429 and calls == ['transparent']
        else:
            raise AssertionError('Expected provider quota failure')
    finally:
        server.shutdown()
        server.server_close()

print('Verified native Alpha, supported fallbacks, output provenance, cleanup, and no fallback on quota errors.')
