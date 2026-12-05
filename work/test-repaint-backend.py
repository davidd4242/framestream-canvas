from contextlib import closing

import base64
import hashlib
from http.client import HTTPConnection
import importlib.util
import json
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('preview_canvas', Path('outputs/preview-canvas.py').resolve())
backend = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backend)
ffmpeg = backend.find_ffmpeg()
error = (500, 'fixture conversion failed')


def png(path, width, height, pixels, fmt='rgba'):
    raw = path.with_suffix('.fixture-raw')
    raw.write_bytes(pixels)
    backend.repaint_png(ffmpeg, raw, path, width, height, fmt, error)
    return path


def as_data(path, mime='image/png'):
    return {'dataUrl': f'data:{mime};base64,' + base64.b64encode(path.read_bytes()).decode('ascii')}


def decode(path, fmt='rgba', channels=4):
    mime, width, height, _ = backend.generation_bitmap(path)
    raw = path.with_suffix('.fixture-decoded')
    backend.repaint_raw_output(backend.repaint_image_input(ffmpeg, path, mime), raw, fmt, width, height, channels, error)
    return raw.read_bytes(), width, height


with TemporaryDirectory(prefix='verify-repaint-') as temp:
    path = Path(temp)
    backend.CACHE = path
    calls = []
    def mock(directory, prompt, width, height, references):
        context, cutout, mask = (Path(p) for p in references)
        original, _, _ = decode(context)
        hole, _, _ = decode(cutout)
        selection, _, _ = decode(mask, 'gray', 1)
        assert '重绘要求：测试' in prompt
        assert any(selection)
        for p, alpha in enumerate(selection):
            left, right = 4*p, 4*p+4
            assert hole[left:right] == (b'\0'*4 if alpha else original[left:right])
        calls.append((width, height))
        return png(directory/'generated.png', width, height, bytes((220, 40, 160, 67)) * width * height)
    backend.request_model_image = mock

    server = backend.ThreadingHTTPServer(('127.0.0.1', 0), backend.Preview)
    worker = Thread(target=server.serve_forever, daemon=True)
    worker.start()
    port = server.server_port
    origin = f'http://127.0.0.1:{port}'
    def http(data, request_origin=origin, endpoint='/repaint'):
        with closing(HTTPConnection('127.0.0.1', port, timeout=120)) as connection:
            connection.request('POST', endpoint, json.dumps(data).encode(), {'Content-Type': 'application/json', 'Origin': request_origin})
            response = connection.getresponse()
            return response.status, response.getheader('Content-Type'), response.read()

    width, height = 97, 121
    original = bytes((i * 37 + i//7) % 256 for i in range(width * height * 4))
    source_path = png(path/'source.png', width, height, original)
    source_hash = hashlib.sha256(source_path.read_bytes()).hexdigest()
    mask_width, mask_height = 29, 36
    weights = bytearray(mask_width * mask_height)
    weights[0], weights[4], weights[mask_width + 2] = 255, 127, 255
    weights[mask_width * 9 + 7] = 255
    mask_path = png(path/'mask.png', mask_width, mask_height, weights, 'gray')
    request = {'prompt': '测试', 'source': as_data(source_path), 'mask': as_data(mask_path)}

    status, mime, body = http(request)
    assert status == 200 and mime == 'image/png', (status, body[:120])
    assert hashlib.sha256(source_path.read_bytes()).hexdigest() == source_hash
    result = path/'result.png'
    result.write_bytes(body)
    output, w, h = decode(result)
    assert (width, height) == (w, h)
    assert calls[-1][0] < width and calls[-1][1] < height
    counts = [0, 0, 0]
    replacement = [220, 40, 160, 67]
    for y in range(height):
        for x in range(width):
            index = (y * width + x) * 4
            value = weights[((2*y+1)*mask_height//(2*height))*mask_width + (2*x+1)*mask_width//(2*width)]
            source_pixel = original[index:index+4]
            if value == 0:
                assert output[index:index+4] == source_pixel
                counts[0] += 1
            elif value == 255:
                assert output[index:index+4] == bytes(replacement)
                counts[1] += 1
            else:
                p, q = source_pixel[3]*(255-value), replacement[3]*value
                a = p+q
                expect = bytes([(old*p+new*q+a//2)//a for old, new in zip(source_pixel[:3], replacement[:3])] + [(a+127)//255])
                assert output[index:index+4] == expect
                counts[2] += 1
    assert all(counts)
    print('RGBA exact outside, solid replacement inside, fractional boundary:', counts, flush=True)

    assert http(request, 'https://example.invalid')[0] == 403
    assert http(request, endpoint='/repaint?invalid=1')[0] == 400
    assert http({**request, 'mask': as_data(png(path/'empty.png', 29, 36, bytes(29*36), 'gray'))})[0] == 400
    assert http({**request, 'mask': as_data(png(path/'wrong.png', 16, 12, bytes([255])*192, 'gray'))})[0] == 422
    assert http({**request, 'source': {'dataUrl': 'data:image/svg+xml;base64,AAAA'}})[0] == 415
    assert http({**request, 'source': {'dataUrl': 'data:image/png;base64,a?!b'}})[0] == 400
    assert len(calls) == 1
    assert backend.GENERATION_SLOT.acquire(blocking=False)
    try:
        assert http(request)[0] == 429
    finally:
        backend.GENERATION_SLOT.release()
    print('HTTP host/origin, format, malformed payload, empty mask, mismatch and slot passed', flush=True)

    def fails(*args):
        raise backend.MediaError(502, 'Mock model error')
    backend.request_model_image = fails
    code, mime, body = http(request)
    assert code == 502 and mime.startswith('application/json') and json.loads(body) == {'error': 'Mock model error'}
    print('Provider error stays an error, with no generated PNG', flush=True)
    backend.request_model_image = mock

    def noisy_mock(directory, prompt, width, height, references):
        noise = bytes(
            component for i in range(width * height)
            for component in (100 + i % 7, 105 + i % 7, 110 + i % 7, 255)
        )
        return png(directory/'generated.png', width, height, noise)
    backend.request_model_image = noisy_mock
    denoise_mask = bytearray(mask_width * mask_height)
    for j in range(3, 10):
        denoise_mask[j*mask_width+3:j*mask_width+10] = b'\xff' * 7
    mask_data = as_data(png(path/'denoise-mask.png', mask_width, mask_height, denoise_mask, 'gray'))
    denoise_request = {**request, 'mask': mask_data}
    assert http({**denoise_request, 'processing': {'denoise': 'yes'}})[0] == 400
    denoise_outputs = []
    for denoise in (False, True):
        status, mime, body = http({**denoise_request, 'processing': {'denoise': denoise}})
        assert status == 200, (status, body[:300])
        result = path/f'denoise-{denoise}.png'
        result.write_bytes(body)
        pixels, _, _ = decode(result)
        denoise_outputs.append(pixels)
        for y in range(height):
            for x in range(width):
                index = (y * width + x) * 4
                if not denoise_mask[((2*y+1)*mask_height//(2*height))*mask_width + (2*x+1)*mask_width//(2*width)]:
                    assert pixels[index:index+4] == original[index:index+4]
    assert denoise_outputs[0] != denoise_outputs[1]
    print('Denoise changes generated selection only, preserving exact original RGBA outside', flush=True)
    backend.request_model_image = mock

    for (width, height, fmt, channels) in ((1, 197, 'rgba', 4), (197, 1, 'rgba', 4), (9, 17, 'rgba64le', 8)):
        pixel = bytes([16, 67, 128, 0]) if fmt == 'rgba' else struct.pack('<4H', 1931, 60852, 5666, 61)
        original = pixel * width * height
        source = png(path/'extra-source.png', width, height, original, fmt)
        weights = bytearray(width * height)
        weights[-1] = 255
        mask = png(path/'extra-mask.png', width, height, weights, 'gray')
        status, mime, body = http({'prompt': '测试', 'source': as_data(source), 'mask': as_data(mask)})
        assert status == 200, (width, height, status, body[:120])
        result = path/'extra-result.png'
        result.write_bytes(body)
        output, w, h = decode(result, fmt, channels)
        assert (w, h) == (width, height)
        assert output[:-channels] == original[:-channels]
        assert output[-channels:] != original[-channels:]
    print('1px-wide, 1px-high, and RGBA16 images preserve unchanged pixels', flush=True)

    portrait = path/'portrait.jpeg'
    raster = path/'portrait.raw'
    raster.write_bytes(bytes([255, 0, 0, 255])*32*24)
    jpeg_input = backend.repaint_raw_input(ffmpeg, raster, 32, 24, 'rgba')
    backend.repaint_ffmpeg([*jpeg_input, '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2', '-update', '1', str(portrait)], path, portrait, error)
    original_jpeg = portrait.read_bytes()
    exif = (b'Exif\0\0II' + struct.pack('<HIH', 42, 8, 1) + struct.pack('<HHIHHI', 0x0112, 3, 1, 6, 0, 0))
    portrait.write_bytes(original_jpeg[:2] + b'\xff\xe1' + struct.pack('>H', len(exif)+2) + exif + original_jpeg[2:])
    assert backend.generation_bitmap(portrait)[:3] == ('jpeg', 32, 24)
    weights = bytearray(24*32)
    weights[-1] = 255
    mask = png(path/'portrait-mask.png', 24, 32, weights, 'gray')
    status, mime, body = http({'prompt': '测试', 'source': as_data(portrait, 'image/jpg'), 'mask': as_data(mask)})
    assert status == 200, (status, body[:120])
    result = path/'portrait-result.png'
    result.write_bytes(body)
    output, w, h = decode(result)
    assert (w, h) == (24, 32) and output[-4:] == bytes(replacement)
    print('Browser-aligned EXIF JPEG orientation passed', flush=True)

    if '--large' in sys.argv:
        start = monotonic()
        width, height = 4600, 7000
        pixel = b'\x34\x57\x1a\x9f'
        source = png(path/'large-source.png', width, height, pixel * width * height)
        mask_width, mask_height = 673, 1024
        weights = bytearray(mask_width * mask_height)
        weights[(mask_height - 2) * mask_width + mask_width - 2] = 255
        mask = png(path/'large-mask.png', mask_width, mask_height, weights, 'gray')
        status, mime, body = http({'prompt': '测试', 'source': as_data(source), 'mask': as_data(mask)})
        assert status == 200, (status, body[:150])
        result = path/'large-result.png'
        result.write_bytes(body)
        output, w, h = decode(result)
        assert (w,h) == (width,height)
        assert output[:4] == pixel and output[-4:] == pixel
        assert output.count(bytes(replacement)) > 0
        assert output.count(pixel) + output.count(bytes(replacement)) == width*height
        print('4600x7000 PSD-style flattened PNG exact outside and dimensionally intact:', round(monotonic()-start, 1), 'seconds', flush=True)

    server.shutdown()
    server.server_close()
